import type { Db } from '../db.ts';
import { audit } from '../audit.ts';
import { notFound } from '../http/problem.ts';
import type { Actor } from '../policy.ts';
import type { ClosedReason } from '../../shared/friedhof/common.ts';

interface Common { happenedOn: string; burialId?: string | null; calculation?: unknown; reason?: string | null }
export type RightChange = Common & (
  | { kind: 'granted' | 'taken_over'; graveId: string; holderId: string | null; startsOn: string | null; endsOn: string | null; endsText?: string | null; importRunId?: string | null }
  | { kind: 'extended'; rightId: string; endsOn: string }
  | { kind: 'transferred'; rightId: string; holderId: string }
  | { kind: 'corrected'; rightId: string; reason: string; startsOn?: string | null; endsOn?: string | null; holderId?: string | null }
  | { kind: 'closed'; rightId: string; reason: string; closedReason: ClosedReason }
);

/**
 * The only way a right of use changes: the row and the line of its history together (the database refuses one without
 * the other), with the audit entry, in the caller's transaction. The caller checks permission, coverage and rules.
 */
export async function writeRight(tx: Db, actor: Actor, c: RightChange) {
  if ('holderId' in c && c.holderId) {
    const p = await tx.selectFrom('person').select('id').where('id', '=', c.holderId).where('organization_id', '=', actor.organizationId).where('anonymised_at', 'is', null).executeTakeFirst();
    if (!p) throw notFound('Person');
  }
  const rights = () => tx.selectFrom('usage_right').selectAll().where('organization_id', '=', actor.organizationId);
  const before = 'rightId' in c ? await rights().where('id', '=', c.rightId).where('closed_on', 'is', null).forUpdate().executeTakeFirst() : undefined;
  if ('rightId' in c && !before) throw notFound('Nutzungsrecht');

  const change = tx.updateTable('usage_right').where('id', '=', before?.id ?? '').returningAll();
  let right;
  switch (c.kind) {
    case 'granted':
    case 'taken_over':
      right = await tx.insertInto('usage_right').values({ organization_id: actor.organizationId, grave_id: c.graveId, holder_person_id: c.holderId, starts_on: c.startsOn, ends_on: c.endsOn, ends_text: c.endsText ?? null, import_run_id: c.importRunId ?? null }).returningAll().executeTakeFirstOrThrow();
      break;
    case 'extended':
      right = await change.set({ ends_on: c.endsOn, ends_text: null }).executeTakeFirstOrThrow();
      break;
    case 'transferred':
      // The named successor was meant for the holder before.
      right = await change.set({ holder_person_id: c.holderId, successor_person_id: null, successor_agreed_on: null }).executeTakeFirstOrThrow();
      break;
    case 'corrected':
      right = await change.set({ ...(c.startsOn !== undefined && { starts_on: c.startsOn }), ...(c.endsOn !== undefined && { ends_on: c.endsOn, ends_text: null }), ...(c.holderId !== undefined && { holder_person_id: c.holderId }), updated_at: new Date() }).executeTakeFirstOrThrow();
      break;
    case 'closed':
      right = await change.set({ closed_on: c.happenedOn, closed_reason: c.closedReason }).executeTakeFirstOrThrow();
  }
  // A restricted right that goes on is in use again, and with it the grave as it stands.
  if (before?.restricted_at && c.kind !== 'closed') {
    await tx.updateTable('usage_right').set({ restricted_at: null }).where('id', '=', right.id).execute();
    await tx.updateTable('burial').set({ restricted_at: null }).where('grave_id', '=', right.grave_id).where('status', '=', 'registered').where('removed_on', 'is', null).where('cleared_on', 'is', null).execute();
  }
  const event = await tx.insertInto('usage_right_event').values({
    organization_id: actor.organizationId, right_id: right.id, kind: c.kind, happened_on: c.happenedOn,
    old_ends_on: before?.ends_on ?? null, new_ends_on: right.ends_on, old_holder_id: before?.holder_person_id ?? null, new_holder_id: right.holder_person_id,
    burial_id: c.burialId ?? null, calculation: c.calculation === undefined ? null : JSON.stringify(c.calculation), reason: c.reason ?? null, created_by: actor.userId,
  }).returningAll().executeTakeFirstOrThrow();
  await audit(tx, actor.organizationId, actor, { action: `right.${c.kind}`, entityType: 'usage_right', entityId: right.id, personId: right.holder_person_id, diff: { endsOn: [before?.ends_on ?? null, right.ends_on], holderId: [before?.holder_person_id ?? null, right.holder_person_id] } });
  return { right, event };
}

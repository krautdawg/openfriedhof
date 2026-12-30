import { sql, type Selectable } from 'kysely';
import { chargedFor, lineAmount, proposeLines, tariffOn, type ProposedLine } from '../../shared/friedhof/fees.ts';
import { audit } from '../audit.ts';
import type { Db } from '../db.ts';
import { Problem } from '../http/problem.ts';
import type { Actor } from '../policy.ts';
import type { FeeLineTable } from './tables.ts';

type Line = Selectable<FeeLineTable>;
type Proposed = ProposedLine & { purpose: 'grant' | 'extension' | 'burial' };
const FALLBACK = { grant: 'Nutzungsrecht', extension: 'Verlängerung', burial: 'Beisetzung' } as const;

/** The version of the tariff that counts for a claim `l` at a grave `g`. */
export const TARIFF_IN_FORCE = sql<string | null>`(select t2.id from tariff t2 where t2.statute_id = g.statute_id and t2.valid_from <= l.arose_on order by t2.valid_from desc limit 1)`;

const priced = (l: ProposedLine) => ({ tariff_item_id: l.tariffItemId, places: l.places, months: l.months, unit_cents: l.unitCents, amount_cents: l.amountCents, steps: JSON.stringify(l.step ? [l.step] : []) });

/** The claims of a burial or a right. Where the tariff has no item, the claim waits without an amount, so that nobody forgets it. */
export async function storeClaims(tx: Db, actor: Actor, at: { graveId: string; burialId?: string; day: string; eventOf: (purpose: string) => string | null }, lines: ProposedLine[]) {
  for (const l of lines as Proposed[]) {
    const { id } = await tx.insertInto('fee_line').values({
      organization_id: actor.organizationId, grave_id: at.graveId, burial_id: at.burialId ?? null, right_event_id: at.eventOf(l.purpose), purpose: l.purpose, text: l.text ?? FALLBACK[l.purpose], arose_on: at.day, ...priced(l),
    }).returning('id').executeTakeFirstOrThrow();
    await audit(tx, actor.organizationId, actor, { action: 'fee_line.created', entityType: 'fee_line', entityId: id, diff: { amountCents: [null, l.amountCents] } });
  }
}

/**
 * Calculates an open claim again with the tariff in force on the day it arose: the item with the same code and unit, or for
 * a claim without an amount whatever fits. An amount a person set stays. False when that tariff has nothing for it.
 */
export async function recalculate(tx: Db, actor: Actor, l: Line): Promise<boolean> {
  const g = await tx.selectFrom('grave').select(['statute_id', 'grave_type_id', 'places', 'permanent_rest']).where('id', '=', l.grave_id).executeTakeFirstOrThrow();
  const tariff = tariffOn(await tx.selectFrom('tariff').select(['id', 'valid_from']).where('statute_id', '=', g.statute_id).execute(), l.arose_on);
  if (!tariff || g.permanent_rest) return false;
  const items = await tx.selectFrom('tariff_item').selectAll().where('tariff_id', '=', tariff.id).execute();
  if (!l.tariff_item_id) {
    const burial = l.burial_id ? await tx.selectFrom('burial').select('kind').where('id', '=', l.burial_id).executeTakeFirst() : undefined;
    const [first, ...more] = proposeLines({ graveTypeId: g.grave_type_id, places: l.places, burialKind: burial?.kind ?? null, needs: [{ purpose: l.purpose!, months: l.months }] }, { ...tariff, items });
    if (!first?.tariffItemId) return false;
    await tx.updateTable('fee_line').set({ ...priced(first), text: first.text! }).where('id', '=', l.id).execute();
    await audit(tx, actor.organizationId, actor, { action: 'fee_line.recalculated', entityType: 'fee_line', entityId: l.id, diff: { amountCents: [null, first.amountCents] } });
    await storeClaims(tx, actor, { graveId: l.grave_id, ...(l.burial_id && { burialId: l.burial_id }), day: l.arose_on, eventOf: () => l.right_event_id }, more);
    return true;
  }
  const old = await tx.selectFrom('tariff_item').select(['tariff_id', 'code', 'unit', 'purpose']).where('id', '=', l.tariff_item_id).executeTakeFirstOrThrow();
  if (old.tariff_id === tariff.id) return true;
  const item = items.find((i) => i.code === old.code && i.unit === old.unit && i.purpose === old.purpose && (i.grave_type_id ?? g.grave_type_id) === g.grave_type_id);
  if (!item) return false;
  const c = chargedFor(item.unit, l.places, l.months);
  const amount = lineAmount({ cents: item.cents, ...c });
  const amount_cents = l.override_reason ? l.amount_cents : amount;
  await tx.updateTable('fee_line').set({ tariff_item_id: item.id, text: item.name, unit_cents: item.cents, amount_cents, steps: JSON.stringify([{ cents: item.cents, unit: item.unit, ...c, amount }]) }).where('id', '=', l.id).execute();
  await audit(tx, actor.organizationId, actor, { action: 'fee_line.recalculated', entityType: 'fee_line', entityId: l.id, diff: { tariffItemId: [l.tariff_item_id, item.id], amountCents: [l.amount_cents, amount_cents] } });
  return true;
}

/** Open claims, also those on a draft, that the tariff `tariffId` should have priced. */
export const waitingFor = (db: Db, organizationId: string, tariffId: string) => db.selectFrom('fee_line as l').innerJoin('grave as g', 'g.id', 'l.grave_id').leftJoin('tariff_item as i', 'i.id', 'l.tariff_item_id').leftJoin('fee_notice as n', 'n.id', 'l.notice_id')
  .selectAll('l').where('l.organization_id', '=', organizationId).where('l.dropped_on', 'is', null).where('g.permanent_rest', 'is', null).where((eb) => eb.or([eb('n.id', 'is', null), eb('n.status', '=', 'draft')])).where(TARIFF_IN_FORCE, '=', tariffId)
  .where(sql<boolean>`i.tariff_id is distinct from ${tariffId}::uuid`).orderBy('l.id');

export const noItem = () => new Problem(422, 'tariff-item-missing', 'Der Tarif, der an diesem Tag galt, hat dafür keinen Posten.', 'Leg den Posten an oder lass den Anspruch fallen und trag ihn von Hand ein.');

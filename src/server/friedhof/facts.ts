import { sql, type Selectable } from 'kysely';
import type { Db } from '../db.ts';
import { statusOf, type GraveStatus } from '../../shared/friedhof/status.ts';
import { orgToday } from '../tenant.ts';
import type { GraveFactsView, StatuteTable } from './tables.ts';

export type StatuteRow = Selectable<StatuteTable>;
export interface GraveFacts extends Selectable<GraveFactsView> {
  clearing_months: number | null;
  notice_months: number | null;
  announce_by: StatuteRow['announce_by'];
  successor_months: number | null;
  restrict_months: number | null;
  frame: StatuteRow['frame'];
  /** The computed state for `today`. */
  status: GraveStatus;
}

/**
 * Facts and state of graves, the one source for list, grave page, deadlines, plan and overview. It holds ids of holder and
 * successor: whoever answers with their names checks persons:read (access.ts).
 */
export async function factsOf(db: Db, organizationId: string, filter: { graveIds?: string[]; cemeteryId?: string } = {}, today?: string): Promise<Map<string, GraveFacts>> {
  const day = today ?? (await orgToday(db, organizationId));
  if (filter.graveIds?.length === 0) return new Map();
  const rows = await db.selectFrom('grave_facts as f').innerJoin('statute as s', 's.id', 'f.statute_id').selectAll('f')
    .select(['s.clearing_months', 's.notice_months', 's.announce_by', 's.successor_months', 's.restrict_months', 's.frame'])
    .where('f.organization_id', '=', organizationId)
    // One array parameter: a list of twenty thousand graves would exceed what a statement takes as single ones.
    .$if(!!filter.graveIds, (q) => q.where(sql<boolean>`f.grave_id = any(${filter.graveIds}::uuid[])`))
    .$if(!!filter.cemeteryId, (q) => q.where('f.cemetery_id', '=', filter.cemeteryId!))
    .execute();
  return new Map(rows.map((r) => [r.grave_id, { ...r, status: statusOf(r, day, r) }]));
}

/** Graves a draft names, with the earliest planned day; null = no day yet. Such a grave is not on offer, whatever its state says. No names. */
export async function plannedBurials(db: Db, organizationId: string, graveIds: string[]): Promise<Map<string, string | null>> {
  const rows = !graveIds.length ? [] : await db.selectFrom('burial').select(['grave_id', sql<string | null>`min(buried_on)`.as('on')]).where('organization_id', '=', organizationId).where('status', '=', 'draft')
    .where(sql<boolean>`grave_id = any(${graveIds}::uuid[])`).groupBy('grave_id').execute();
  return new Map(rows.map((r) => [r.grave_id!, r.on]));
}

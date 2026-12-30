import { sql, type Selectable } from 'kysely';
import type { Db, Database } from '../db.ts';
import { notFound, Problem } from '../http/problem.ts';
import { can, isAdmin, requirePermission, restrictedFields, type Actor, type Module } from '../policy.ts';
import type { BurialPlan } from '../../shared/friedhof/plan.ts';
import type { PersonRef } from '../../shared/friedhof/common.ts';
import { CHECK_DEADLINES, DEADLINE_KINDS, FEE_DEADLINES, type DeadlineKind } from '../../shared/friedhof/deadlines.ts';
import { isAgent } from './agentGate.ts';

/** Nouns of the 404 answers; also the tables a route may open by id. */
const NOUN = {
  statute: 'Satzung', cemetery: 'Friedhof', section: 'Grabfeld', grave_type: 'Grabart', grave: 'Grab', burial: 'Beisetzung', usage_right: 'Nutzungsrecht',
  tariff: 'Tarif', tariff_item: 'Tarifposten', fee_line: 'Anspruch', fee_notice: 'Bescheid', import_run: 'Import', marker: 'Grabmal', marker_check: 'Prüfung', rest_rule: 'Ruhezeit', person: 'Person',
} as const satisfies Partial<Record<keyof Database, string>>;
type Openable = keyof typeof NOUN;

/**
 * The first line of every route with an id: module right, then the row of this organisation, 404 for a foreign one.
 * `lock` takes it `for update`: everything that computes and then writes locks the grave first, like the triggers do.
 */
export async function openRow<T extends Openable>(tx: Db, actor: Actor, table: T, id: string, module: Module, need: 'read' | 'write', opts: { lock?: boolean } = {}): Promise<Selectable<Database[T]>> {
  requirePermission(actor, module, need);
  // The tables of NOUN all have id and organization_id; Kysely cannot see that for a union of tables.
  const q = (tx as unknown as Db).selectFrom(table as 'grave').selectAll().where('id', '=', id).where('organization_id', '=', actor.organizationId);
  const row = await (opts.lock ? q.forUpdate() : q).executeTakeFirst();
  if (!row) throw notFound(NOUN[table]);
  return row as unknown as Selectable<Database[T]>;
}

/** Routes only the Leitung may use. */
export function requireAdmin(actor: Actor) {
  if (!isAdmin(actor)) throw new Problem(403, 'forbidden', 'Nur die Leitung kann das ändern.');
}

/** Names and addresses of holders, successors, clients: only with persons:read, everywhere (design §2). */
export const seesPeople = (actor: Actor) => can(actor, 'persons', 'read');
/** Ended entries that were restricted show their names to the management only. */
export const seesRestricted = (actor: Actor) => isAdmin(actor) && !isAgent(actor);

/** The refusal for everyone else. */
export const restrictedEntry = () => new Problem(403, 'entry-restricted', 'Dieser Eintrag ist gesperrt.', 'Nur die Leitung sieht ihn vollständig und kann ihn ändern.');
/**
 * Per grave the last day whose steps and papers belong to restricted entries: up to it they are for the management only.
 * Empty for whoever may see them. An entry restricted while the grave stands (EKBO) is sealed up to the day of the restriction.
 */
export async function sealedUntil(db: Db, actor: Actor, graveIds: string[]): Promise<Map<string, string>> {
  if (!graveIds.length || seesRestricted(actor)) return new Map();
  const { rows } = await sql<{ grave_id: string; day: string }>`select grave_id, max(day)::text as day from (
      select grave_id, coalesce(cleared_on, removed_on, restricted_at::date) as day from burial where grave_id = any(${graveIds}::uuid[]) and restricted_at is not null
      union all select grave_id, coalesce((select min(c.done_on) from grave_step c where c.grave_id = r.grave_id and c.kind = 'cleared' and c.done_on >= r.closed_on), restricted_at::date) from usage_right r where grave_id = any(${graveIds}::uuid[]) and restricted_at is not null) x group by grave_id`.execute(db);
  return new Map(rows.map((r) => [r.grave_id, r.day]));
}

/** The kinds of deadlines this reader may see: those about money and stability checks belong to their own modules. */
export const visibleDeadlines = (actor: Actor): DeadlineKind[] => DEADLINE_KINDS.filter((k) => (!FEE_DEADLINES.includes(k) || can(actor, 'fees', 'read')) && (!CHECK_DEADLINES.includes(k) || can(actor, 'checks', 'read')));

/** Columns of a burial this reader never gets: what the role hides, and for agents always religion and the infection note. */
export const hiddenBurialFields = (actor: Actor): Set<string> => new Set([...restrictedFields(actor, 'graves'), ...(isAgent(actor) ? ['religion', 'infectious'] : [])]);

/** Names by id for people the reader may see; empty without persons:read, so callers print nothing instead of an id. */
export async function peopleByIds(db: Db, actor: Actor, ids: (string | null | undefined)[]): Promise<Map<string, PersonRef>> {
  const wanted = [...new Set(ids.filter((x): x is string => !!x))];
  if (!wanted.length || !seesPeople(actor)) return new Map();
  const rows = await db.selectFrom('person').select(['id', 'first_name', 'last_name', 'company_name']).where('organization_id', '=', actor.organizationId).where('id', 'in', wanted).execute();
  return new Map(rows.map((p) => [p.id, { id: p.id, name: p.company_name ?? [p.first_name, p.last_name].filter(Boolean).join(' ') }]));
}

const ABOUT_HOLDER = new Set(['holder', 'holder_consent', 'deceased_holder']);
/** The plan as this reader may see it: no hint about the holder without persons:read, no amounts without fees:read. */
export const visiblePlan = (actor: Actor, plan: BurialPlan): BurialPlan => ({
  ...plan,
  lines: can(actor, 'fees', 'read') ? plan.lines : null,
  ...(!seesPeople(actor) && { right: { ...plan.right, transferTo: null }, checks: plan.checks.filter((c) => !ABOUT_HOLDER.has(c.id)) }),
});

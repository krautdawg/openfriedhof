import { sql } from 'kysely';
import type { GraveState } from '../../shared/friedhof/status.ts';
import type { Db } from '../db.ts';
import { Problem } from '../http/problem.ts';
import type { Actor } from '../policy.ts';
import { seesPeople, seesRestricted } from './access.ts';
import { factsOf, plannedBurials, type GraveFacts } from './facts.ts';

export interface GraveFilter { q?: string; cemeteryId?: string; sectionId?: string; state?: GraveState; cursor?: string; limit: number }
type Key = [cemetery: string, number: string, id: string];

/** A/9 before A/10, whatever the zeros. */
const order = new Intl.Collator('de', { numeric: true });
const compare = (a: Key, b: Key) => order.compare(a[0], b[0]) || order.compare(a[1], b[1]) || (a[2] < b[2] ? -1 : Number(a[2] > b[2]));

function readCursor(cursor: string): Key {
  try {
    const key: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString());
    if (Array.isArray(key) && key.length === 3 && key.every((x) => typeof x === 'string')) return key as Key;
  } catch {
    // Falls through to the refusal.
  }
  throw new Problem(400, 'validation', 'Diese Seite der Liste gibt es nicht.');
}

/**
 * One page of the grave list. The words of `q` must all be in the number, in a former number, in one name of the deceased or, only with
 * persons:read, in the name of the holder: a role without it finds nothing and learns nothing.
 * shortcut: numbers sort in the app, so every request reads the keys of all matches; fine for tens of thousands of graves.
 */
export async function findGraves(db: Db, actor: Actor, f: GraveFilter): Promise<{ ids: string[]; facts: Map<string, GraveFacts>; nextCursor: string | null; total: number }> {
  let q = db.selectFrom('grave as g').innerJoin('cemetery as c', 'c.id', 'g.cemetery_id').where('g.organization_id', '=', actor.organizationId);
  if (f.cemeteryId) q = q.where('g.cemetery_id', '=', f.cemeteryId);
  if (f.sectionId) q = q.where('g.section_id', '=', f.sectionId);
  const words = (f.q ?? '').toLowerCase().split(/[\s,]+/).filter(Boolean).map((w) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  if (words.length) {
    const all = (column: ReturnType<typeof sql<string>>) => sql<boolean>`${column} like all(${words})`;
    q = q.where((eb) => eb.or([
      all(sql<string>`lower(g.number)`),
      sql<boolean>`exists (select from unnest(g.former_numbers) as f(number) where ${all(sql<string>`lower(f.number)`)})`,
      eb.exists(eb.selectFrom('burial as b').select('b.id').whereRef('b.grave_id', '=', 'g.id')
        .where(all(sql<string>`lower(coalesce(b.last_name, '') || ' ' || coalesce(b.first_names, '') || ' ' || coalesce(b.birth_name, ''))`))
        .$if(!seesRestricted(actor), (x) => x.where('b.restricted_at', 'is', null))),
      ...(seesPeople(actor) ? [eb.exists(eb.selectFrom('usage_right as r').innerJoin('person as p', 'p.id', 'r.holder_person_id').select('r.id').whereRef('r.grave_id', '=', 'g.id').where('r.closed_on', 'is', null).$if(!seesRestricted(actor), (x) => x.where('r.restricted_at', 'is', null))
        .where(all(sql<string>`lower(coalesce(p.last_name, '') || ' ' || coalesce(p.first_name, '') || ' ' || coalesce(p.company_name, ''))`)))] : []),
    ]));
  }
  let keys: Key[] = (await q.select(['c.name', 'g.number', 'g.id']).execute()).map((r) => [r.name, r.number, r.id]);
  let facts: Map<string, GraveFacts> | undefined;
  if (f.state) {
    facts = await factsOf(db, actor.organizationId, { graveIds: keys.map((k) => k[2]) });
    keys = keys.filter((k) => facts!.get(k[2])?.status.state === f.state);
    // A grave someone is about to be buried in is not on offer.
    if (f.state === 'free') {
      const planned = await plannedBurials(db, actor.organizationId, keys.map((k) => k[2]));
      keys = keys.filter((k) => !planned.has(k[2]));
    }
  }
  keys.sort(compare);
  const after = f.cursor && readCursor(f.cursor);
  const rest = after ? keys.filter((k) => compare(k, after) > 0) : keys;
  const page = rest.slice(0, f.limit);
  const ids = page.map((k) => k[2]);
  return { ids, facts: facts ?? (await factsOf(db, actor.organizationId, { graveIds: ids })), nextCursor: rest.length > page.length ? Buffer.from(JSON.stringify(page.at(-1))).toString('base64url') : null, total: keys.length };
}

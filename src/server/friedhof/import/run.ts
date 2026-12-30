import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import type { ImportLayout } from '../../../shared/friedhof/common.ts';
import { JOINED_FIELDS, type ImportMapping } from '../../../shared/friedhof/imports.ts';
import { audit } from '../../audit.ts';
import type { Db } from '../../db.ts';
import { sha256Of } from '../../files/store.ts';
import { notFound, Problem } from '../../http/problem.ts';
import { requirePermission, type Actor } from '../../policy.ts';
import { orgToday } from '../../tenant.ts';
import { seesPeople } from '../access.ts';
import { calculationChanged } from '../refusals.ts';
import { guessColumns, listOf, withoutBank } from './fields.ts';
import { hasError, mappingOf, planOf, type PlannedHolder, type RunMapping, type RunRow } from './plan.ts';
import { readList } from './read.ts';

/** Preview, mapping, commit and undo of a run (design §4). The caller has opened and locked the run and owns the transaction. */

const notOpen = () => new Problem(409, 'import-not-open', 'Diese Liste ist schon übernommen oder zurückgenommen.', 'Lies die Datei noch einmal ein, wenn Du etwas ändern willst.');
export const assertOpen = (run: RunRow) => { if (run.status !== 'preview') throw notOpen(); };
const headerHash = (layout: ImportLayout, header: string[]) => createHash('sha256').update(JSON.stringify([layout, header])).digest('hex');

/** Rows as one JSON parameter: twenty thousand of them would exceed what a statement takes as single ones. */
const rowsOf = (list: unknown[], columns: string) => sql`jsonb_to_recordset(${JSON.stringify(list)}::jsonb) as x(${sql.raw(columns)})`;

/** Reads a file into a preview. The bytes are gone afterwards; what is a bank account never reaches the database. */
export async function preview(tx: Db, actor: Actor, cemetery: { id: string; statute_id: string }, input: { bytes: Buffer; fileName: string; layout: ImportLayout; sheet?: string }): Promise<RunRow> {
  const file = readList(input.bytes, input.sheet);
  const list = listOf(file.rows, input.layout);
  const org = actor.organizationId;
  const types = await tx.selectFrom('grave_type').select(['id', 'name']).where('statute_id', '=', cemetery.statute_id).where('archived_at', 'is', null).execute();
  const known = await tx.selectFrom('import_mapping').select('mapping').where('organization_id', '=', org).where('header_hash', '=', headerHash(input.layout, list.header)).executeTakeFirst();
  const remembered = known?.mapping as ImportMapping | undefined;
  const isType = (id: string | null | undefined) => types.some((t) => t.id === id);
  const columns = remembered?.columns ?? guessColumns(list.header, input.layout);
  // The words of the file that are names of a grave type; everything else waits for a person.
  const typeColumn = Object.keys(columns).find((h) => columns[h] === 'type');
  const words = new Set(typeColumn ? list.rows.map((r) => r.raw[typeColumn] ?? '') : []);
  const byName = new Map(types.map((t) => [t.name.toLowerCase(), t.id]));
  const typeMap = Object.fromEntries([...words].flatMap((w) => { const id = byName.get(w.toLowerCase()); return id ? [[w, id]] : []; }));
  for (const [word, id] of Object.entries(remembered?.typeMap ?? {})) if (isType(id) && words.has(word)) typeMap[word] = id;
  const mapping: RunMapping = { columns, typeMap, graveTypeDefault: isType(remembered?.graveTypeDefault) ? remembered!.graveTypeDefault : null, header: list.header, dropped: list.dropped, sheets: file.sheets, sheet: file.sheet };

  const sha256 = sha256Of(input.bytes);
  // Read again, for example with another sheet: a preview nobody worked on makes room.
  await tx.deleteFrom('import_run').where('cemetery_id', '=', cemetery.id).where('sha256', '=', sha256).where('status', '=', 'preview').whereRef('updated_at', '=', 'created_at').execute();
  const run = await tx.insertInto('import_run').values({ organization_id: org, cemetery_id: cemetery.id, layout: input.layout, file_name: input.fileName, sha256, mapping: JSON.stringify(mapping), created_by: actor.userId }).returningAll().executeTakeFirstOrThrow();
  await sql`insert into import_row (organization_id, run_id, row_no, raw) select ${org}, ${run.id}, "rowNo", raw from ${rowsOf(list.rows, '"rowNo" int, raw jsonb')}`.execute(tx);
  await audit(tx, org, actor, { action: 'import.previewed', entityType: 'import_run', entityId: run.id, diff: { rows: [null, list.rows.length] } });
  return run;
}

/** Stores the choice of the person, for this run and for the next file with the same header. */
export async function remap(tx: Db, actor: Actor, run: RunRow, choice: ImportMapping): Promise<RunRow> {
  assertOpen(run);
  const old = mappingOf(run);
  const errors: { field: string; message: string }[] = [];
  const taken = new Set<string>();
  for (const [h, field] of Object.entries(choice.columns)) {
    if (!old.header.includes(h)) errors.push({ field: 'columns', message: 'Diese Spalte gibt es in der Datei nicht.' });
    if (taken.has(field) && !JOINED_FIELDS[field]) errors.push({ field: `columns.${h}`, message: 'Diese Angabe ist schon einer anderen Spalte zugeordnet.' });
    taken.add(field);
  }
  const wanted = [...new Set([...Object.values(choice.typeMap), ...(choice.graveTypeDefault ? [choice.graveTypeDefault] : [])])];
  if (wanted.length) {
    const found = await tx.selectFrom('grave_type as t').innerJoin('cemetery as c', 'c.statute_id', 't.statute_id').select('t.id').where('c.id', '=', run.cemetery_id).where('t.id', 'in', wanted).execute();
    if (found.length < wanted.length) errors.push({ field: 'typeMap', message: 'Diese Grabart gibt es in der Satzung des Friedhofs nicht.' });
  }
  if (errors.length) throw new Problem(422, 'validation', 'Die Eingaben sind nicht gültig.', undefined, { errors });
  const remembered = JSON.stringify(choice);
  await tx.insertInto('import_mapping').values({ organization_id: run.organization_id, header_hash: headerHash(run.layout, old.header), mapping: remembered }).onConflict((oc) => oc.columns(['organization_id', 'header_hash']).doUpdateSet({ mapping: remembered })).execute();
  await audit(tx, run.organization_id, actor, { action: 'import.mapped', entityType: 'import_run', entityId: run.id, diff: { columns: [Object.keys(old.columns).length, Object.keys(choice.columns).length] } });
  return tx.updateTable('import_run').set({ mapping: JSON.stringify({ ...old, ...choice }) }).where('id', '=', run.id).returningAll().executeTakeFirstOrThrow();
}

const personKey = (p: { last: string | null; first: string | null; street: string | null; postalCode: string | null; city: string | null }) => JSON.stringify([p.last, p.first, p.street, p.postalCode, p.city].map((x) => (x ?? '').toLowerCase()));

/**
 * Takes the list over, all or nothing. Rights and their history are written in one go instead of through writeRight, which
 * takes four statements for each; the database still refuses a right without its history. Every row of the run carries now() of this
 * transaction, which the undo uses to tell later work apart.
 */
export async function commit(tx: Db, actor: Actor, run: RunRow, expected: string, skipErrors: boolean): Promise<RunRow> {
  assertOpen(run);
  const plan = await planOf(tx, run, seesPeople(actor));
  if (plan.expected !== expected) throw calculationChanged();
  if (plan.counts.errors && !skipErrors) throw new Problem(409, 'import-errors', 'Einige Zeilen haben noch Fehler.', 'Berichtige sie, oder lass sie aus.', { errors: plan.counts.errors });
  if (!plan.graves.length) throw new Problem(409, 'import-empty', 'Aus dieser Liste lässt sich nichts übernehmen.', 'Ordne die Spalten zu, und berichtige die Fehler.');
  // Holders become persons: whoever may not write those cannot do it through a list either.
  if (plan.graves.some((g) => g.right?.holder)) requirePermission(actor, 'persons', 'write');
  const org = run.organization_id;
  const own = sql`${org}::uuid`;
  const today = await orgToday(tx, org);
  const ids = async (n: number) => (await sql<{ id: string }>`select uuidv7() as id from generate_series(1, ${n}::int)`.execute(tx)).rows.map((r) => r.id);

  // Sections by name
  const sections = new Map((await tx.selectFrom('section').select(['id', 'name']).where('cemetery_id', '=', run.cemetery_id).execute()).map((s) => [s.name.toLowerCase(), s.id]));
  for (const g of plan.graves) {
    if (g.existingId || !g.section || sections.has(g.section.toLowerCase())) continue;
    sections.set(g.section.toLowerCase(), (await tx.insertInto('section').values({ organization_id: org, cemetery_id: run.cemetery_id, name: g.section }).returning('id').executeTakeFirstOrThrow()).id);
  }

  const fresh = plan.graves.filter((g) => !g.existingId);
  const newIds = await ids(fresh.length);
  const idOf = new Map(plan.graves.map((g) => [g, g.existingId ?? '']));
  fresh.forEach((g, i) => idOf.set(g, newIds[i]!));
  await sql`insert into grave (id, organization_id, cemetery_id, statute_id, section_id, number, grave_type_id, places, occupancy_known, note, import_run_id)
    select x.id, ${own}, c.id, c.statute_id, x.section, x.number, x.type, x.places, x.known, x.note, ${run.id} from ${rowsOf(fresh.map((g) => ({ id: idOf.get(g), section: g.section && sections.get(g.section.toLowerCase()), number: g.number, type: g.typeId, places: g.places, known: g.occupancyKnown, note: g.note })), 'id uuid, section uuid, number text, type uuid, places smallint, known boolean, note text')}
    join cemetery c on c.id = ${run.cemetery_id}`.execute(tx);

  // Holders: the same person only with the same name and the same address, and never without an address
  const known = await tx.selectFrom('person').select(['id', 'last_name', 'first_name', 'street', 'postal_code', 'city']).where('organization_id', '=', org).where('kind', '=', 'natural').where('status', '=', 'active').where('anonymised_at', 'is', null).where('street', 'is not', null).orderBy('id', 'desc').execute();
  const people = new Map(known.map((p) => [personKey({ last: p.last_name, first: p.first_name, street: p.street, postalCode: p.postal_code, city: p.city }), p.id]));
  const rights = plan.graves.filter((g) => g.right);
  const added: (PlannedHolder & { id: string })[] = [];
  const spare = await ids(rights.length);
  const holderOf = (h: PlannedHolder | null) => {
    if (!h) return null;
    const same = h.street ? people.get(personKey(h)) : undefined;
    if (same) return same;
    const id = spare.pop()!;
    if (h.street) people.set(personKey(h), id);
    added.push({ ...h, id });
    return id;
  };
  const rightIds = await ids(rights.length);
  const rightRows = rights.map((g, i) => ({ id: rightIds[i], grave: idOf.get(g), holder: holderOf(g.right!.holder), starts: g.right!.starts_on, ends: g.right!.ends_on, text: g.right!.ends_text, reason: `Liste „${run.file_name}“, Zeile ${g.right!.rowNo}${g.right!.starts_text ? `, Beginn laut Liste: ${g.right!.starts_text}` : ''}` }));
  await sql`insert into person (id, organization_id, last_name, first_name, street, postal_code, city) select id, ${own}, last, first, street, "postalCode", city from ${rowsOf(added, 'id uuid, last text, first text, street text, "postalCode" text, city text')}`.execute(tx);
  await sql`insert into holder_info (person_id, organization_id, address_unknown_since, note) select id, ${own}, ${today}::date, ${'Laut Liste: '} || unknown from ${rowsOf(added.filter((p) => p.unknown), 'id uuid, unknown text')}`.execute(tx);
  await sql`insert into usage_right (id, organization_id, grave_id, holder_person_id, starts_on, ends_on, ends_text, import_run_id) select id, ${own}, grave, holder, starts, ends, text, ${run.id} from ${rowsOf(rightRows, 'id uuid, grave uuid, holder uuid, starts date, ends date, text text')}`.execute(tx);
  await sql`insert into usage_right_event (organization_id, right_id, kind, happened_on, new_ends_on, new_holder_id, reason, created_by) select ${own}, id, 'taken_over', ${today}::date, ends, holder, reason, ${actor.userId}::uuid from ${rowsOf(rightRows, 'id uuid, holder uuid, ends date, reason text')}`.execute(tx);

  const burials = plan.graves.flatMap((g) => g.burials.map((b) => ({ ...b, grave: idOf.get(g) })));
  await sql`insert into burial (organization_id, cemetery_id, grave_id, status, origin, import_run_id, legacy_no, last_name, first_names, birth_name, birth_date, birth_text, died_on, died_text, kind, buried_on, buried_text, rest_years, rest_until, rest_source, note)
    select ${own}, ${run.cemetery_id}, grave, 'registered', 'import', ${run.id}, legacy_no, last_name, first_names, birth_name, birth_date, birth_text, died_on, died_text, kind, buried_on, buried_text, rest_years, rest_until, rest_source, note
    from ${rowsOf(burials, 'grave uuid, legacy_no text, last_name text, first_names text, birth_name text, birth_date date, birth_text text, died_on date, died_text text, kind text, buried_on date, buried_text text, rest_years smallint, rest_until date, rest_source text, note text')}`.execute(tx);

  // What the preview said stays with the rows; columns nobody mapped go, and so does what was left out.
  const mapping = mappingOf(run);
  const graveOf = new Map(plan.graves.flatMap((g) => g.rows.map((n) => [n, idOf.get(g)] as const)));
  const done = plan.rows.map((r) => ({ no: r.rowNo, problems: r.problems, skip: r.skip || hasError(r), grave: graveOf.get(r.rowNo) ?? null, raw: Object.fromEntries(Object.entries(r.raw).filter(([h]) => Object.hasOwn(mapping.columns, h))) }));
  await sql`update import_row r set problems = x.problems, skip = x.skip, grave_id = x.grave, raw = x.raw from ${rowsOf(done, 'no int, problems jsonb, skip boolean, grave uuid, raw jsonb')} where r.run_id = ${run.id} and r.row_no = x.no`.execute(tx);
  const counts: Record<string, number> = { ...plan.counts, persons: added.length };
  await audit(tx, org, actor, { action: 'import.committed', entityType: 'import_run', entityId: run.id, diff: Object.fromEntries(['graves', 'burials', 'rights', 'persons'].map((k) => [k, [null, counts[k]]])) });
  return tx.updateTable('import_run').set({ status: 'committed', counts: JSON.stringify(counts), committed_at: sql<Date>`now()` }).where('id', '=', run.id).returningAll().executeTakeFirstOrThrow();
}

/** Takes everything of a run back, as long as nobody has worked on it since. */
export async function undo(tx: Db, actor: Actor, run: RunRow): Promise<RunRow> {
  if (run.status !== 'committed') throw notOpen();
  const id = sql`${run.id}::uuid`;
  // Whatever this transaction wrote shares its timestamp with committed_at; a later stamp is later work.
  const { rows: used } = await sql<{ number: string }>`
    with run as (select committed_at as at from import_run where id = ${id}),
    mine as (select id from grave where import_run_id = ${id}),
    touched as (select id from mine union select grave_id from burial where import_run_id = ${id} union select grave_id from usage_right where import_run_id = ${id}),
    later as (
      select id as grave_id from grave, run where import_run_id = ${id} and updated_at <> at
      union select grave_id from burial, run where grave_id in (select id from touched) and (created_at > at or (import_run_id = ${id} and updated_at <> at))
      union select grave_id from usage_right, run where grave_id in (select id from touched) and (created_at > at or (import_run_id = ${id} and updated_at <> at))
      union select r.grave_id from usage_right_event e join usage_right r on r.id = e.right_id, run where r.import_run_id = ${id} and e.created_at > at
      union select grave_id from grave_step, run where grave_id in (select id from touched) and created_at > at
      union select grave_id from fee_line, run where grave_id in (select id from touched) and created_at > at
      union select grave_id from fee_notice where grave_id in (select id from mine)
      union select grave_id from marker where grave_id in (select id from mine)
      union select grave_id from file where grave_id in (select id from mine)
      union select b.grave_id from file f join burial b on b.id = f.burial_id where b.import_run_id = ${id}
    )
    select number from grave where id in (select grave_id from later) order by number limit 6`.execute(tx);
  if (used.length) {
    const graves = used.slice(0, 5).map((g) => g.number).join(', ');
    throw new Problem(409, 'import-used', 'An dieser Liste wurde schon weitergearbeitet.', used.length > 5 ? `Es gibt spätere Einträge an diesen und weiteren Gräbern: ${graves}.` : `Es gibt spätere Einträge an diesen Gräbern: ${graves}.`, { graves: used.map((g) => g.number) });
  }
  await sql`select set_config('fh.undo_import', 'on', true)`.execute(tx);
  // Persons this run added: their rights are its rights, and they were written at the same moment.
  const { rows: people } = await sql<{ id: string }>`select p.id from person p where p.created_at = ${sql`(select committed_at from import_run where id = ${id})`} and p.updated_at = p.created_at and p.id in (select holder_person_id from usage_right where import_run_id = ${id})`.execute(tx);
  const persons = sql`${people.map((p) => p.id)}::uuid[]`;
  await tx.updateTable('import_row').set({ grave_id: null }).where('run_id', '=', run.id).execute();
  await sql`delete from usage_right_event e using usage_right r where r.id = e.right_id and r.import_run_id = ${id}`.execute(tx);
  await tx.deleteFrom('usage_right').where('import_run_id', '=', run.id).execute();
  await tx.deleteFrom('burial').where('import_run_id', '=', run.id).execute();
  await tx.deleteFrom('grave').where('import_run_id', '=', run.id).execute();
  await sql`delete from section s where s.cemetery_id = ${run.cemetery_id} and s.created_at = (select committed_at from import_run where id = ${id}) and not exists (select from grave g where g.section_id = s.id)`.execute(tx);
  // A person who got a role elsewhere stays, with what is known about them. The catalog knows every column that points at a person.
  const { rows: links } = await sql<{ t: string; c: string }>`select k.conrelid::regclass::text as t, a.attname as c from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
    where k.contype = 'f' and k.confrelid = 'person'::regclass and k.conrelid <> 'holder_info'::regclass`.execute(tx);
  const elsewhere = sql.join(links.map((l) => sql`select ${sql.ref(l.c)} from ${sql.table(l.t)} where ${sql.ref(l.c)} = any(${persons})`), sql` union all `);
  const { rows: gone } = await sql<{ id: string }>`select id from unnest(${persons}) p(id) left join holder_info h on h.person_id = p.id where id not in (${elsewhere}) and (h.updated_at is null or h.updated_at = (select committed_at from import_run where id = ${id}))`.execute(tx);
  await sql`delete from holder_info where person_id = any(${gone.map((p) => p.id)}::uuid[])`.execute(tx);
  await sql`delete from person where id = any(${gone.map((p) => p.id)}::uuid[])`.execute(tx);
  await audit(tx, run.organization_id, actor, { action: 'import.undone', entityType: 'import_run', entityId: run.id, diff: { persons: [people.length, people.length - gone.length] } });
  return tx.updateTable('import_run').set({ status: 'undone', undone_at: sql<Date>`now()` }).where('id', '=', run.id).returningAll().executeTakeFirstOrThrow();
}

/** Leaves a row out or corrects its cells before the commit; an empty cell is taken away. */
export async function patchRow(tx: Db, actor: Actor, run: RunRow, rowNo: number, change: { skip?: boolean; cells?: Record<string, string> }) {
  assertOpen(run);
  const row = await tx.selectFrom('import_row').selectAll().where('run_id', '=', run.id).where('row_no', '=', rowNo).executeTakeFirst();
  if (!row) throw notFound('Zeile');
  const { header } = mappingOf(run);
  if (Object.keys(change.cells ?? {}).some((h) => !header.includes(h))) throw new Problem(422, 'validation', 'Die Eingaben sind nicht gültig.', undefined, { errors: [{ field: 'cells', message: 'Diese Spalte gibt es in der Datei nicht.' }] });
  const raw = Object.fromEntries(Object.entries({ ...row.raw, ...change.cells }).map(([h, v]) => [h, withoutBank(v.replace(/\s+/g, ' ').trim())]).filter(([, v]) => v));
  await tx.updateTable('import_row').set({ raw: JSON.stringify(raw), ...(change.skip !== undefined && { skip: change.skip }) }).where('id', '=', row.id).execute();
  // Someone worked on it: the preview stays when the file is read again.
  await tx.updateTable('import_run').set({ updated_at: new Date() }).where('id', '=', run.id).execute();
  await audit(tx, run.organization_id, actor, { action: 'import.row_updated', entityType: 'import_run', entityId: run.id, diff: { row: [rowNo, rowNo], ...(change.skip !== undefined && { skip: [row.skip, change.skip] }), ...(change.cells && { cells: [null, Object.keys(change.cells)] }) } });
}

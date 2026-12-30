import { afterAll, beforeEach, expect, it } from 'vitest';
import { client, reset, testApp, userWithRole } from '../../helpers.ts';
import { addGrave, addOldBurial, addPerson, addRegister, addRight, agentTokens, friedhofOrg, sample, setAgents, type Register } from '../fixtures.ts';
import { csv, upload } from './helpers.ts';

/** Checks of a row, corrections, commit, undo, and who sees what. */
const ctx = await testApp();
afterAll(() => ctx.close());
let o: Awaited<ReturnType<typeof friedhofOrg>>;
let r: Register;
beforeEach(async () => {
  await reset(ctx.db);
  o = await friedhofOrg(ctx);
  r = await addRegister(ctx.db, o.organizationId);
});
interface Row { rowNo: number; cells: Record<string, string>; problems: { level: string; code: string; text: string }[]; skip: boolean; status: { state: string } | null; graveId: string | null }
const read = async (text: string, layout: 'graves' | 'burials' = 'graves') => {
  const up = await upload(ctx, o, r.cemeteryId, 'liste.csv', text, { layout });
  expect(up.status, JSON.stringify(up.body)).toBe(201);
  return up.body;
};
const rows = async (id: string, query = '', who: keyof typeof o.cookies = 'owner') => ((await o.as(who).get(`/imports/${id}/rows${query}`)).body as { items: Row[] }).items;
const codes = async (id: string) => Object.fromEntries((await rows(id)).map((x) => [x.rowNo, x.problems.map((p) => p.code)]));
const commit = (d: { id: string; expected: string }, more = {}) => o.as('owner').post(`/imports/${d.id}/commit`, { expected: d.expected, ...more });
const TABLES = ['grave', 'burial', 'usage_right', 'usage_right_event', 'person', 'holder_info', 'section'] as const;
const count = async () => Object.fromEntries(await Promise.all(TABLES.map(async (t) => [t, Number((await ctx.db.selectFrom(t).select((e) => e.fn.countAll().as('n')).executeTakeFirstOrThrow()).n)])));
const HEAD = 'Grab;Grabart;Stellen;Nutzungsber.;Straße;PLZ;Ort;Nutzung bis;1. Verstorbener;beigesetzt 1;Art 1;Ruhefrist bis;Bemerkung';

it('names what is wrong with a row, and what it only wants to say', async () => {
  await addGrave(ctx.db, r, 'X/1', 'wahl');
  const d = await read(csv(HEAD,
    ';Wahlgrab;;;;;;;;;;;', '?99;Wahlgrab;;;;;;;;;;;', 'x/1;Wahlgrab;;;;;;;;;;;', 'A/1;Wahlgrab;1;;;;;;Probe, Karl;02.07.97;Sarg;;',
    'A/2;Wahlgrab;1;;;;;;;;;;frei', 'a/2;Wahlgrab;1;;;;;;;;;;', 'A/3;Wahlgrab;1;;;;;;Probe, Karl;02.07.2199;Sarg;;', 'A/4;Wahlgrab;1;;;;;;Karl Probe;02.07.2010;?;;',
    'A/5;Wahlgrab;1;;;;;;Probe, Karl;02.07.2010;Urne;01.01.2050;', 'A/6;Wahlgrab;1;;;;;;Probe, Karl;02.07.2010;Urne;01.07.2030;frei', 'A/7;;1;;;;;;;;;;', 'A/8;Wahlgrab;1;;;;;;;;;;'));
  expect(await codes(d.id)).toEqual({
    2: ['number_missing'], 3: ['grave_reference'], 4: ['grave_exists'], 5: ['two_digit_year'], 6: [], 7: ['grave_twice'], 8: ['future_day'],
    9: ['name_whole', 'kind_unknown', 'right_end_missing'], 10: ['rest_differs', 'right_end_missing'], 11: ['free_but_buried', 'right_end_missing'], 12: ['type_missing'], 13: [],
  });
  // Free only where the list says so; an empty row is unclear.
  expect(Object.fromEntries((await rows(d.id)).filter((x) => x.status).map((x) => [x.cells.Grab, x.status!.state]))).toMatchObject({ 'A/2': 'free', 'A/4': 'unclear', 'A/8': 'unclear' });
  // The later day protects.
  const five = (await ctx.db.transaction().execute(async (tx) => (await import('../../../src/server/friedhof/import/plan.ts')).planOf(tx, await tx.selectFrom('import_run').selectAll().executeTakeFirstOrThrow(), true))).graves.find((g) => g.number === 'A/5')!;
  expect(five.burials[0]).toMatchObject({ rest_until: '2050-01-01', rest_source: 'laut Liste' });
});

it('corrects a cell, leaves a row out, and stops at rows with errors until they are accepted', async () => {
  const d = await read(csv(HEAD, 'A/1;Wahlgrab;1;;;;;;Probe, Karl;02.07.97;Sarg;;', 'A/2;Wahlgrab;0;;;;;;;;;;', 'A/3;Wahlgrab;1;;;;;;;;;;frei', 'A/4;Wahlgrab;x;;;;;;;;;;'));
  expect((await commit(d)).body).toMatchObject({ status: 409, errors: 3 });
  const fixed = await o.as('owner').patch(`/imports/${d.id}/rows/2`, { cells: { 'beigesetzt 1': '02.07.1997', Bemerkung: 'Konto DE02 1203 0000 0000 2020 51' } });
  expect(fixed.body).toMatchObject({ rowNo: 2, cells: { 'beigesetzt 1': '02.07.1997', Bemerkung: 'Konto (Bankverbindung entfernt)' } });
  expect((fixed.body as Row).problems.every((p) => p.level === 'warning')).toBe(true);
  expect((await o.as('owner').patch(`/imports/${d.id}/rows/2`, { cells: { Fremd: 'x' } })).status).toBe(422);
  expect((await o.as('owner').patch(`/imports/${d.id}/rows/99`, { skip: true })).status).toBe(404);
  expect((await o.as('owner').patch(`/imports/${d.id}/rows/3`, { skip: true })).body).toMatchObject({ skip: true, status: null });
  // The plan has changed since the page was loaded.
  expect((await commit(d, { skipErrors: true })).body.type).toContain('calculation-changed');
  const now = (await o.as('owner').get(`/imports/${d.id}`)).body;
  expect(now.counts).toMatchObject({ skipped: 1, errors: 1, graves: 2 });
  const done = await commit(now, { skipErrors: true });
  expect(done.body).toMatchObject({ status: 'committed', counts: { graves: 2 } });
  expect((await commit(now)).status).toBe(409);
  expect((await rows(d.id)).map((x) => [x.rowNo, x.skip, !!x.graveId])).toEqual([[2, false, true], [3, true, false], [4, false, true], [5, true, false]]);
});

it('one person for the same name and address, never without an address', async () => {
  await addPerson(ctx.db, o.organizationId, 'Probe', 'Hanna', { street: 'Dorfstr. 12' });
  const d = await read(csv(HEAD, ...['A/1', 'A/2'].map((n) => `${n};Wahlgrab;1;Probe, Hanna;Dorfstr. 12;00000;Beispielhausen;30.06.2031;;;;;frei`),
    ...['A/3', 'A/4'].map((n) => `${n};Wahlgrab;1;Neu, Ida;Am Anger 7;00000;Beispielhausen;30.06.2031;;;;;frei`), ...['A/5', 'A/6'].map((n) => `${n};Wahlgrab;1;Ohne, Rolf;;;;30.06.2031;;;;;frei`)));
  expect((await commit(d)).body.counts).toMatchObject({ rights: 6, persons: 3 });
  const names = await ctx.db.selectFrom('person').select('last_name').where('last_name', 'in', ['Probe', 'Neu', 'Ohne']).orderBy('last_name').execute();
  expect(names.map((n) => n.last_name)).toEqual(['Neu', 'Ohne', 'Ohne', 'Probe']);
});

it('adds burials to a grave that is there, and says when a person is recorded already', async () => {
  const graveId = await addGrave(ctx.db, r, 'A/1', 'wahl', { places: 2, occupancy_known: false });
  await addOldBurial(ctx.db, r, graveId, { last_name: 'Probe', first_names: 'Karl', kind: 'coffin', buried_on: '1997-07-02', rest_years: 25, rest_until: '2022-07-02' });
  await addRight(ctx.db, r, graveId, { holder_person_id: await addPerson(ctx.db, o.organizationId, 'Probe', 'Hanna'), ends_on: '2050-01-01' });
  const d = await read(csv('Grab;Name;Vorname;gest.;beigesetzt am;Sarg/Urne', 'A/1;Probe;Karl;;02.07.1997;S', 'A/1;Probe;Eva;01.02.2015;10.02.2015;U'), 'burials');
  expect(await codes(d.id)).toEqual({ 2: ['burial_exists'], 3: [] });
  const done = await commit(d, { skipErrors: true });
  expect(done.body.counts).toMatchObject({ graves: 0, extended: 1, burials: 1 });
  expect((await o.as('owner').post(`/imports/${d.id}/undo`, {})).body.status).toBe('undone');
  expect((await ctx.db.selectFrom('burial').select('first_names').execute()).map((b) => b.first_names)).toEqual(['Karl']);
});

it('undo leaves nothing behind, and refuses once somebody has worked with the list', async () => {
  const before = await count();
  const text = csv(`${HEAD};Feld`, 'A/1;Wahlgrab;1;Probe, Hanna;Dorfstr. 12;00000;Beispielhausen;30.06.2031;Probe, Karl;02.07.1997;Sarg;;;Feld A', 'B/1;Wahlgrab;1;Fiktiv, Rolf;unbekannt verzogen;;;30.06.2031;;;;;frei;Feld B');
  const d = await read(text);
  expect((await commit(d)).status).toBe(200);
  expect(await count()).toEqual({ grave: 2, burial: 1, usage_right: 2, usage_right_event: 2, person: before.person! + 2, holder_info: 1, section: 2 });

  // The same file again is named, and could not be taken over twice anyway.
  const again = await read(text);
  expect(again.sameAs).toBe(d.id);
  expect(again.counts).toMatchObject({ errors: 2, graves: 0 });
  expect((await commit(again, { skipErrors: true })).body.type).toContain('import-empty');

  // Later work on a grave of the list.
  const grave = await ctx.db.selectFrom('grave').select('id').where('number', '=', 'A/1').executeTakeFirstOrThrow();
  const later = await addOldBurial(ctx.db, r, grave.id, { last_name: 'Probe', first_names: 'Eva', kind: 'urn', buried_text: '?' });
  const refused = await o.as('owner').post(`/imports/${d.id}/undo`, {});
  expect(refused.body).toMatchObject({ status: 409, graves: ['A/1'] });
  expect((await count()).grave).toBe(2);
  await ctx.db.transaction().execute(async (tx) => {
    const { sql } = await import('kysely');
    await sql`set local session_replication_role = replica`.execute(tx);
    await tx.deleteFrom('burial').where('id', '=', later).execute();
  });

  const undone = await o.as('owner').post(`/imports/${d.id}/undo`, {});
  expect(undone.status, JSON.stringify(undone.body)).toBe(200);
  expect(await count()).toEqual(before);
  expect((await o.as('owner').post(`/imports/${d.id}/undo`, {})).status).toBe(409);
  // The history says what happened, without names.
  const log = await ctx.db.selectFrom('audit_event').select(['action', 'diff']).where('entity_type', '=', 'import_run').where('entity_id', '=', d.id).orderBy('id').execute();
  expect(log.map((e) => e.action)).toEqual(['import.previewed', 'import.committed', 'import.undone']);
  expect(JSON.stringify(log)).not.toMatch(/Probe|Fiktiv|Dorfstr/);
});

it('undo keeps a person who has another role by now', async () => {
  const d = await read(csv(HEAD, 'A/1;Wahlgrab;1;Probe, Hanna;Dorfstr. 12;00000;Beispielhausen;30.06.2031;;;;;frei'));
  await commit(d);
  const hanna = await ctx.db.selectFrom('person').select('id').where('last_name', '=', 'Probe').executeTakeFirstOrThrow();
  await addRight(ctx.db, r, await addGrave(ctx.db, r, 'Z/9', 'wahl'), { holder_person_id: hanna.id, ends_on: '2040-01-01' });
  expect((await o.as('owner').post(`/imports/${d.id}/undo`, {})).status).toBe(200);
  expect(await ctx.db.selectFrom('person').select('id').where('id', '=', hanna.id).executeTakeFirst()).toBeDefined();
  expect(await ctx.db.selectFrom('grave').select('number').execute()).toEqual([{ number: 'Z/9' }]);
});

it('remembers the mapping for the next file with the same header, and refuses one that makes no sense', async () => {
  const text = csv('Nr;Wort;Was', 'A/1;x;frei');
  const d = await read(text);
  const choice = { columns: { Nr: 'number', Wort: 'type', Was: 'occupancy' }, typeMap: { x: r.types.wahl }, graveTypeDefault: null };
  const put = (body: object) => o.as('owner').put(`/imports/${d.id}/mapping`, body);
  expect((await put({ ...choice, columns: { Nr: 'number', Wort: 'number', Was: 'type' } })).status).toBe(200);
  expect((await put({ ...choice, columns: { Nr: 'type', Wort: 'type' } })).status).toBe(422);
  expect((await put({ ...choice, columns: { Fremd: 'type' } })).status).toBe(422);
  expect((await put({ ...choice, columns: { Nr: 'iban' } })).status).toBe(400);
  const other = await addRegister(ctx.db, o.organizationId);
  expect((await put({ ...choice, typeMap: { x: other.types.wahl } })).status).toBe(422);
  expect((await put(choice)).body.counts).toMatchObject({ errors: 0, graves: 1 });
  expect((await read(csv('Nr;Wort;Was', 'A/2;x;frei'))).mapping).toEqual(choice);
});

it('Friedhofsarbeit sees graves and burials, never the holder or a column nobody has mapped', async () => {
  const up = await upload(ctx, o, r.cemeteryId, 'gräber.csv', sample('excel-grab-pro-zeile.csv'), { layout: 'graves' });
  const look = async () => JSON.stringify([(await o.as('ground').get(`/imports/${up.body.id}`)).body, await rows(up.body.id, '', 'ground')]);
  const holders = /Erna|Jörg|Hanna|Ilse|Rolf|Lindenweg|Am Anger|Dorfstr|Kirchgasse|unbekannt verzogen/;
  expect(await look()).not.toMatch(holders);
  expect(JSON.stringify(await rows(up.body.id))).toMatch(holders);
  await commit(up.body);
  expect(await look()).not.toMatch(holders);
  expect((await upload(ctx, o, r.cemeteryId, 'x.csv', 'Grab;Name\nA;B', { layout: 'graves' }, 'ground')).status).toBe(403);
});

it('a remark "frei" does not beat a column that says otherwise', async () => {
  const head = 'Grab;Grabart;Belegung;Bemerkung';
  const d = await read(csv(head, 'D/1;Wahlgrab;2 Särge;frei', 'D/2;Wahlgrab;belegt;frei', 'D/3;Wahlgrab;frei;', 'D/4;Wahlgrab;;frei', 'D/5;Wahlgrab;frei;Hecke'));
  expect(await codes(d.id)).toEqual({ 2: ['free_unclear'], 3: ['free_unclear'], 4: [], 5: [], 6: [] });
  expect((await rows(d.id)).map((x) => x.status!.state)).toEqual(['unclear', 'unclear', 'free', 'free', 'free']);
  await commit(d);
  const notes = await ctx.db.selectFrom('grave').select(['number', 'note', 'occupancy_known']).where('number', 'in', ['D/1', 'D/2']).orderBy('number').execute();
  expect(notes).toEqual([{ number: 'D/1', note: '2 Särge; frei', occupancy_known: false }, { number: 'D/2', note: 'belegt; frei', occupancy_known: false }]);
});

it('keeps an end of the rest that belongs to one of several people, and says so', async () => {
  const d = await read(csv('Grab;Grabart;Stellen;1. Verstorbener;beigesetzt 1;Art 1;2. Verstorbener;beigesetzt 2;Art 2;Ruhefrist bis', 'E/1;Wahlgrab;2;Probe, Karl;;Sarg;Probe, Ida;02.07.2010;Sarg;01.07.2051'));
  expect((await codes(d.id))[2]).toContain('rest_unassigned');
  expect((await rows(d.id))[0]!.status!.state).toBe('unclear');
  expect((await commit(d)).status).toBe(200);
  const kept = await ctx.db.selectFrom('burial').select(['first_names', 'rest_until', 'note']).orderBy('id').execute();
  expect(kept.find((b) => b.first_names === 'Karl')).toEqual({ first_names: 'Karl', rest_until: null, note: 'Ruhezeit des Grabes laut Liste: 01.07.2051' });
});

it('agents never get a column nobody mapped: it can hold religion or an infection', async () => {
  await setAgents(ctx.db, o.organizationId, true);
  const d = await read(csv('Grab;Grabart;Konfession;Infektion', 'F/1;Wahlgrab;GEHEIM-Konfession;GEHEIM-Infektion'));
  const tokens = await agentTokens(o);
  expect(JSON.stringify(await rows(d.id))).toContain('GEHEIM');
  for (const token of [tokens.agent, tokens.apiKey]) {
    const as = client(ctx.app, { token });
    const seen = [await as.get(`/imports/${d.id}`), await as.get(`/imports/${d.id}/rows`)];
    expect(seen.map((x) => x.status)).toEqual([200, 200]);
    expect(JSON.stringify(seen)).not.toContain('GEHEIM');
  }
});

it('takes holders over only for someone who may write persons', async () => {
  await o.as('owner').post('/roles', { name: 'Nur Gräber', permissions: { graves: 'write' }, restrictedFields: [] });
  const as = client(ctx.app, { cookie: await userWithRole(ctx.app, o.cookies.owner, 'Nur Gräber') });
  const take = async (d: { id: string }) => as.post(`/imports/${d.id}/commit`, { expected: (await as.get(`/imports/${d.id}`)).body.expected });
  expect((await take(await read(csv(HEAD, 'G/1;Wahlgrab;1;Muster, Ida;Lindenweg 1;00000;Ort;01.01.2040;;;;;frei')))).status).toBe(403);
  expect(await ctx.db.selectFrom('person').select('id').where('last_name', '=', 'Muster').execute()).toEqual([]);
  expect((await take(await read(csv(HEAD, 'G/2;Wahlgrab;1;;;;;;;;;;frei')))).status).toBe(200);
});

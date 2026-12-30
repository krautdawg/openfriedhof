import { afterAll, beforeEach, expect, it } from 'vitest';
import { factsOf } from '../../../src/server/friedhof/facts.ts';
import { planOf } from '../../../src/server/friedhof/import/plan.ts';
import { reset, testApp } from '../../helpers.ts';
import { addRegister, EXAMPLE_DAY, EXAMPLE_STATES, friedhofOrg, sample, type Register } from '../fixtures.ts';
import { upload } from './helpers.ts';

/** The four sample files of the research, from the upload to the register. */
const ctx = await testApp();
afterAll(() => ctx.close());
let o: Awaited<ReturnType<typeof friedhofOrg>>;
let r: Register;
beforeEach(async () => {
  await reset(ctx.db);
  o = await friedhofOrg(ctx);
  r = await addRegister(ctx.db, o.organizationId);
});
const runOf = (id: string) => ctx.db.selectFrom('import_run').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const WORD: Record<string, string> = { running: 'läuft', gap: 'Recht endet vor Ruhefrist', ending: 'endet 2027', expired: 'abgelaufen', unclear: 'unklar', free: 'frei' };

it('one row per grave: the preview says what erwartung.csv says, and the register says the same after the commit', async () => {
  const expected = Object.fromEntries(sample('erwartung.csv').toString().trim().split(/\r?\n/).slice(1).map((l) => { const [n, ...rest] = l.split(';'); return [n, rest]; }));
  const up = await upload(ctx, o, r.cemeteryId, 'gräber.csv', sample('excel-grab-pro-zeile.csv'), { layout: 'graves' });
  expect(up.status, JSON.stringify(up.body)).toBe(201);
  expect(up.body.counts).toMatchObject({ rows: 8, errors: 0, graves: 8, burials: 8 });
  expect(Object.values(up.body.mapping.columns)).toContain('burial.2.buriedOn');

  const plan = await planOf(ctx.db, await runOf(up.body.id), true, EXAMPLE_DAY);
  const seen = Object.fromEntries(plan.graves.map((g) => [g.number, [g.right?.ends_on ?? '', g.status.restUntil ?? '', WORD[g.status.state]]]));
  expect(seen).toEqual(expected);
  expect(Object.fromEntries(plan.graves.map((g) => [g.number, g.status.state]))).toEqual(Object.fromEntries(Object.entries(EXAMPLE_STATES).map(([k, v]) => [k, v.state])));

  const done = await o.as('owner').post(`/imports/${up.body.id}/commit`, { expected: up.body.expected });
  expect(done.status, JSON.stringify(done.body)).toBe(200);
  const facts = await factsOf(ctx.db, o.organizationId, { cemeteryId: r.cemeteryId }, EXAMPLE_DAY);
  const numbers = new Map((await ctx.db.selectFrom('grave').select(['id', 'number']).execute()).map((g) => [g.id, g.number]));
  expect(Object.fromEntries([...facts].map(([id, f]) => [numbers.get(id), f.status]))).toEqual(Object.fromEntries(plan.graves.map((g) => [g.number, g.status])));

  // Nothing is guessed: text stays text, an unknown address is a fact of its own.
  const alt = await ctx.db.selectFrom('burial').select(['first_names', 'buried_on', 'buried_text', 'rest_until']).where('last_name', '=', 'Alt').orderBy('first_names').execute();
  expect(alt).toEqual([{ first_names: 'Martha', buried_on: null, buried_text: '?', rest_until: null }, { first_names: 'Wilhelm', buried_on: null, buried_text: '1989', rest_until: null }]);
  const rolf = await ctx.db.selectFrom('person').innerJoin('holder_info', 'holder_info.person_id', 'person.id').select(['street', 'address_unknown_since', 'holder_info.note']).where('last_name', '=', 'Fiktiv').executeTakeFirstOrThrow();
  expect(rolf).toMatchObject({ street: null, note: 'Laut Liste: unbekannt verzogen' });
  expect(rolf.address_unknown_since).not.toBeNull();
});

it('one row per burial: adds the persons to graves, new ones wait for a grave type', async () => {
  const up = await upload(ctx, o, r.cemeteryId, 'register.csv', sample('excel-bestattung-pro-zeile.csv'), { layout: 'burials' });
  expect(up.body.mapping.columns).toMatchObject({ 'lfd. Nr.': 'burial.1.legacyNo', Name: 'burial.1.lastName', Vorname: 'burial.1.firstNames', 'geb.': 'burial.1.birthDate', 'gest.': 'burial.1.diedOn', 'beigesetzt am': 'burial.1.buriedOn', 'Sarg/Urne': 'burial.1.kind', Grab: 'number' });
  expect(up.body.problems.find((p) => p.code === 'type_missing')).toMatchObject({ level: 'error', count: 6 });
  const mapped = await o.as('owner').put(`/imports/${up.body.id}/mapping`, { ...up.body.mapping, graveTypeDefault: r.types.wahl });
  expect(mapped.body.counts).toMatchObject({ errors: 0, graves: 6, burials: 6 });
  expect(mapped.body.problems.find((p: { code: string }) => p.code === 'date_text')).toMatchObject({ level: 'warning', count: 1, example: '1928' });
  expect((await o.as('owner').post(`/imports/${up.body.id}/commit`, { expected: mapped.body.expected })).status).toBe(200);
  expect(await ctx.db.selectFrom('burial').select(['legacy_no', 'birth_date', 'birth_text', 'died_on', 'rest_until', 'status', 'origin']).where('last_name', '=', 'Muster').executeTakeFirstOrThrow())
    .toEqual({ legacy_no: '2002/01', birth_date: null, birth_text: '1928', died_on: '2002-04-07', rest_until: '2027-04-11', status: 'registered', origin: 'import' });
});

it('PC-Friedhof: keeps the grave numbers as they are and asks for the words it does not know', async () => {
  const up = await upload(ctx, o, r.cemeteryId, 'GRAEBER.csv', sample('pc-friedhof-GRAEBER.csv'), { layout: 'graves' });
  expect(up.body.problems.filter((p) => p.code === 'type_unknown').map((p) => p.example).sort()).toEqual(['Doppelgrab', 'Einzelgrab']);
  expect(up.body.mapping.columns['Bezahlt bis']).toBeUndefined();
  const mapped = await o.as('owner').put(`/imports/${up.body.id}/mapping`, { ...up.body.mapping, typeMap: { Einzelgrab: r.types.wahl, Doppelgrab: r.types.wahl } });
  expect(mapped.body.counts).toMatchObject({ errors: 0, graves: 2, rights: 2 });
  const plan = await planOf(ctx.db, await runOf(up.body.id), true, EXAMPLE_DAY);
  expect(plan.graves.map((g) => [g.number, g.right?.holder?.last, g.right?.starts_on, g.right?.ends_on, g.status.restUntil])).toEqual([['a07/12', 'Probe', '1997-07-01', '2027-06-30', '2022-07-02'], ['e12/03+04', 'Beispiel', '2001-05-15', '2031-05-14', '2026-05-15']]);
});

it('FriedaWeb: offers the sheets, takes the chosen one, and does not take the filler day for a day', async () => {
  const bytes = sample('friedaweb-auszug.xlsx');
  const first = await upload(ctx, o, r.cemeteryId, 'auszug.xlsx', bytes, { layout: 'graves' });
  expect(first.body).toMatchObject({ sheets: ['Gräber', 'Verstorbene'], sheet: 'Gräber' });
  const up = await upload(ctx, o, r.cemeteryId, 'auszug.xlsx', bytes, { layout: 'burials', sheet: 'Verstorbene' });
  expect(up.body.sheet).toBe('Verstorbene');
  // The untouched first try made room.
  expect((await o.as('owner').get('/imports')).body).toHaveLength(1);
  const { items } = (await o.as('owner').get(`/imports/${up.body.id}/rows`)).body as { items: { cells: Record<string, string>; problems: { code: string }[] }[] };
  const martha = items.find((i) => i.cells.Vorname === 'Martha')!;
  expect(martha.cells.Sterbedatum).toBe('01.01.1900');
  expect(martha.problems.map((p) => p.code)).toEqual(expect.arrayContaining(['grave_reference', 'date_text']));
});

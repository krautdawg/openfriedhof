import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../../../src/server/config.ts';
import { addDays, addMonthsKeepDay } from '../../../src/shared/dates.ts';
import { periodEnd } from '../../../src/shared/friedhof/clocks.ts';
import { client, reset, testApp } from '../../helpers.ts';
import { addExampleGraves, addGrave, addOldBurial, addPerson, addRegister, addRight, agentTokens, draftBurial, friedhofOrg, setAgents, type Register } from '../fixtures.ts';

config.filesDir = await mkdtemp(join(tmpdir(), 'of-clearing-'));
const ctx = await testApp();
afterAll(() => ctx.close());
const { db } = ctx;

let o: Awaited<ReturnType<typeof friedhofOrg>>;
let r: Register;
let rolf: string;
let today: string;
beforeEach(async () => {
  await reset(db);
  o = await friedhofOrg(ctx);
  r = await addRegister(db, o.organizationId);
  rolf = await addPerson(db, o.organizationId, 'Fiktiv', 'Rolf');
  today = (await sql<{ d: string }>`select fh_today(${o.organizationId}::uuid) as d`.execute(db)).rows[0]!.d;
});
const owner = () => o.as('owner');
let n = 0;
/** An urn grave whose rest period ended long ago and whose right ended on `ends`. */
async function ended(ends: string, rest = '2015-01-01') {
  const grave = await addGrave(db, r, `E/${++n}`, 'urnenwahl');
  await addOldBurial(db, r, grave, { last_name: 'Fiktiv', first_names: 'Anna', kind: 'urn', buried_on: '1995-01-01', rest_years: 20, rest_until: rest });
  return { grave, right: await addRight(db, r, grave, { holder_person_id: rolf, starts_on: '1995-01-01', ends_on: ends }) };
}
const step = (grave: string, kind: string, doneOn: string) => owner().post(`/graves/${grave}/steps`, { kind, doneOn });
const clearing = async (grave: string) => (await owner().get(`/graves/${grave}/clearing`)).body;
const clear = async (grave: string, doneOn = today) => owner().post(`/graves/${grave}/clear`, { doneOn, expected: (await clearing(grave)).expected });
const failing = async (grave: string) => (await clearing(grave)).checks.filter((c: { result: string }) => c.result !== 'ok').map((c: { id: string }) => c.id);

describe('clearing', () => {
  it('clears after both clocks, waiting period and notice; the entries stay, right and burials end', async () => {
    const { grave } = await ended('2020-03-31');
    expect((await step(grave, 'sign', '2020-01-15')).status).toBe(201);
    expect(await clearing(grave)).toMatchObject({ earliest: '2020-07-16', missing: [] });
    expect(await failing(grave)).toEqual([]);
    // The database refuses the last protected day whatever the screen said.
    expect((await clear(grave, '2020-07-15')).body.type).toMatch(/notice-period$/);
    expect((await clear(grave, addDays(today, 1))).body.type).toMatch(/future-day$/);
    const done = await clear(grave, '2020-07-16');
    expect(done.body).toMatchObject({ kind: 'cleared', doneOn: '2020-07-16' });
    expect(await db.selectFrom('burial').select(['last_name', 'cleared_on']).where('grave_id', '=', grave).execute()).toEqual([{ last_name: 'Fiktiv', cleared_on: '2020-07-16' }]);
    expect((await owner().get(`/graves/${grave}/rights`)).body[0]).toMatchObject({ closedReason: 'cleared', closedOn: '2020-07-16' });
    expect(await failing(grave)).toContain('nothing');
    expect((await clear(grave, '2020-07-17')).body.type).toMatch(/nothing-to-clear$/);
  });

  it('is refused on the last day of the rest period and of the right', async () => {
    const rest = await ended('2015-01-01', today);
    expect((await clearing(rest.grave)).checks).toContainEqual({ id: 'rest', result: 'missing', until: today });
    expect((await clear(rest.grave)).body.type).toMatch(/rest-running$/);
    const right = await ended(today);
    expect((await clear(right.grave)).body.type).toMatch(/right-running$/);
  });

  it('names what a letter alone leaves missing, and the day six months after a sign of today', async () => {
    const { grave } = await ended('2020-03-31');
    await step(grave, 'letter', '2020-01-15');
    expect(await clearing(grave)).toMatchObject({ earliest: null, missing: ['sign', 'public_notice'], announceBy: 'public_or_sign' });
    expect((await clear(grave)).body.type).toMatch(/announcement-missing$/);
    await step(grave, 'sign', today);
    expect(await clearing(grave)).toMatchObject({ earliest: addDays(addMonthsKeepDay(today, 6), 1), missing: [] });
    expect(await failing(grave)).toEqual(['notice']);
  });

  it('does not take an announcement for an end that came later', async () => {
    const { grave, right } = await ended('2020-03-31');
    await step(grave, 'sign', '2020-01-15');
    const p = (await owner().get(`/rights/${right}/extension?years=3`)).body;
    expect((await owner().post(`/rights/${right}/extend`, { years: 3, expected: p.expected })).status).toBe(200);
    expect(await clearing(grave)).toMatchObject({ earliest: null });
    expect(await failing(grave)).toEqual(['announced', 'notice']);
  });

  it('needs no announcement after a waiver, only the waiting period', async () => {
    const { grave, right } = await ended('2050-01-01');
    await owner().post(`/rights/${right}/close`, { closedOn: '2024-05-01', kind: 'waived', reason: 'zurückgegeben' });
    const c = await clearing(grave);
    expect(c).toMatchObject({ earliest: addDays(periodEnd('2024-05-02', 3), 1), missing: [] });
    expect(c.checks.map((x: { id: string }) => x.id)).not.toContain('notice');
    expect((await clear(grave)).status).toBe(200);
  });

  it('gives every reason at once for the graves of the example', async () => {
    const { graves } = await addExampleGraves(db, r);
    expect(await failing(graves['B/02/03'])).toEqual(expect.arrayContaining(['unclear']));
    expect((await clearing(graves['B/02/03'])).earliest).toBeNull();
    const peace = await addGrave(db, r, 'K/1', 'gemein', { permanent_rest: 'war_grave' });
    await addOldBurial(db, r, peace, { last_name: 'Still', kind: 'urn', buried_on: '1945-01-01', rest_years: 20, rest_until: '1965-01-01' });
    expect(await failing(peace)).toContain('permanent');
    expect((await clear(peace)).body.type).toMatch(/grave-permanent$/);
    const { grave } = await ended('2020-03-31');
    await step(grave, 'sign', '2020-01-15');
    await draftBurial(db, r, grave);
    expect((await clearing(grave)).checks).toContainEqual({ id: 'other_draft', result: 'warning', until: null });
  });

  it('stops when something changed since the screen was read, and stays with a person who may write', async () => {
    const { grave } = await ended('2020-03-31');
    await step(grave, 'sign', '2020-01-15');
    const { expected } = await clearing(grave);
    await draftBurial(db, r, grave);
    expect((await owner().post(`/graves/${grave}/clear`, { doneOn: today, expected })).body).toMatchObject({ type: expect.stringMatching(/calculation-changed$/), clearing: { expected: expect.not.stringContaining(expected) } });
    expect((await o.as('reader').post(`/graves/${grave}/clear`, { doneOn: today, expected })).status).toBe(403);
    await setAgents(db, o.organizationId, true);
    const { agent } = await agentTokens(o);
    expect((await client(ctx.app, { token: agent }).post(`/graves/${grave}/clear`, { doneOn: today, expected })).body.type).toMatch(/person-required$/);
  });
});

describe('restricting', () => {
  it('waits for the period of the statute and the management, then only the management reads names', async () => {
    const { grave } = await ended('2020-03-31');
    await owner().post(`/graves/${grave}/steps`, { kind: 'letter', doneOn: '2020-01-10', text: 'An Rolf Fiktiv geschrieben' });
    await step(grave, 'sign', '2020-01-15');
    const restrict = (who: 'owner' | 'staff') => o.as(who).post(`/graves/${grave}/restrict`, {});
    expect((await restrict('owner')).body.type).toMatch(/nothing-to-restrict$/);
    await clear(grave, '2020-08-01');
    expect((await owner().get('/deadlines?kind=restrict')).body.items).toMatchObject([{ grave: { id: grave }, due: '2021-02-01', overdue: true }]);
    expect((await restrict('staff')).status).toBe(403);
    expect((await restrict('owner')).status).toBe(204);
    expect((await owner().get('/deadlines?kind=restrict')).body.items).toEqual([]);
    const seen = async (who: 'owner' | 'staff') => JSON.stringify([(await o.as(who).get(`/graves/${grave}/rights`)).body, (await o.as(who).get(`/graves/${grave}/steps`)).body]);
    expect(await seen('owner')).toContain('Rolf');
    const staff = await seen('staff');
    expect(staff).not.toMatch(/Rolf|Fiktiv/);
    expect(staff).toContain('2020-01-15');
  });
});

describe('letters', () => {
  const adopt = (key: string, body: string, adopted = true) => db.insertInto('text_template').values({ organization_id: o.organizationId, key, body, adopted_at: adopted ? new Date() : null } as never).execute();
  const letter = (grave: string, kind: string, doneOn = today) => owner().post(`/graves/${grave}/letters`, { kind, doneOn });
  const preview = (grave: string, kind: string, who: 'owner' | 'ground' = 'owner') => o.as(who).get(`/graves/${grave}/letters/preview.pdf?kind=${kind}`);

  it('need an adopted text and an address; stored as a step the erasure of the person finds', async () => {
    const { grave } = await ended(addDays(today, 200));
    expect((await letter(grave, 'right_ending')).body.type).toMatch(/text-not-adopted$/);
    await adopt('right_ending', 'Guten Tag {name},\n\ndas Nutzungsrecht am Grab {grab} auf dem {friedhof} endet am {ende}.');
    const res = await letter(grave, 'right_ending');
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ kind: 'letter', person: { name: 'Rolf Fiktiv' }, aboutEnd: addDays(today, 200), files: [{ mimeType: 'application/pdf' }] });
    expect(await db.selectFrom('file').select(['purpose', 'person_id', 'grave_id']).execute()).toEqual([{ purpose: 'letter', person_id: rolf, grave_id: grave }]);
    // Without persons:read neither the addressee nor the paper.
    expect((await o.as('ground').get(`/graves/${grave}/steps`)).body).toMatchObject([{ person: null, files: [] }]);
    await owner().put(`/persons/${rolf}/holder-info`, { addressUnknownSince: today, diedOn: null, note: null });
    expect((await letter(grave, 'right_ending')).body.type).toMatch(/address-unknown$/);
    await owner().put(`/persons/${rolf}/holder-info`, { addressUnknownSince: null, diedOn: today, note: null });
    expect((await letter(grave, 'right_ending')).body.type).toMatch(/holder-died$/);
    await adopt('public_notice', 'Das Grab {grab} auf dem {friedhof} war bis zum {ende} geschützt.');
    expect((await letter(grave, 'public_notice')).body).toMatchObject({ kind: 'public_notice', person: null });
    expect((await letter(grave, 'public_notice', addDays(today, 1))).body.type).toMatch(/future-day$/);
  });

  it('speak of no right where the grave has none', async () => {
    await adopt('right_ending', 'Das Nutzungsrecht endet am {ende}.');
    const { graves } = await addExampleGraves(db, r);
    expect((await letter(graves['A/01/04'], 'right_ending')).body.type).toMatch(/no-right$/);
    expect((await letter(graves['B/02/03'], 'right_ending')).body.type).toMatch(/grave-unclear$/);
  });

  // The fonts are embedded as subsets, so the words can only be read with poppler; CI without it still runs everything above.
  const poppler = (() => { try { execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); return true; } catch { return false; } })();
  it.skipIf(!poppler)('say what they should, marked as a draft in the preview', async () => {
    const { grave } = await ended(addDays(today, 200));
    await adopt('right_ending', 'Beispiel: Guten Tag {name}, das Nutzungsrecht an Grab {grab} endet am {ende}. [Tag]', false);
    const read = async (who: 'owner' | 'ground') => {
      const res = await ctx.app.inject({ url: `/api/v1/graves/${grave}/letters/preview.pdf?kind=right_ending`, headers: { cookie: o.cookies[who] } });
      expect(res.statusCode).toBe(200);
      return execFileSync('pdftotext', ['-raw', '-', '-'], { input: res.rawPayload }).toString();
    };
    const text = await read('owner');
    // The word runs diagonally, one letter after the other.
    expect(text.replace(/\s/g, '')).toContain('ENTWURF');
    const [y, m, d] = addDays(today, 200).split('-');
    for (const s of ['Rolf Fiktiv', 'Lindenweg 3', `endet am ${d}.${m}.${y}`, 'Nutzungsrecht bis', 'Ruhezeit bis', '01.01.2015']) expect(text).toContain(s);
    expect(text).not.toMatch(/OpenFriedhof|\bDu\b|\bDein/);
    expect(await read('ground')).not.toMatch(/Rolf|Lindenweg/);
    expect((await preview(grave, 'removal_request')).body.type).toMatch(/text-not-adopted$/);
  });
});

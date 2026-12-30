import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../../../src/server/config.ts';
import { addDays } from '../../../src/shared/dates.ts';
import { firstEnd, periodEnd } from '../../../src/shared/friedhof/clocks.ts';
import { reset, testApp } from '../../helpers.ts';
import { addExampleGraves, addGrave, addOldBurial, addPerson, addRegister, addRight, addTariff, friedhofOrg, type Register } from '../fixtures.ts';

config.filesDir = await mkdtemp(join(tmpdir(), 'of-rights-'));
const ctx = await testApp();
afterAll(() => ctx.close());
const { db } = ctx;

let o: Awaited<ReturnType<typeof friedhofOrg>>;
let r: Register;
let erna: string;
let today: string;
beforeEach(async () => {
  await reset(db);
  o = await friedhofOrg(ctx);
  r = await addRegister(db, o.organizationId);
  erna = await addPerson(db, o.organizationId, 'Beispiel', 'Erna');
  today = (await sql<{ d: string }>`select fh_today(${o.organizationId}::uuid) as d`.execute(db)).rows[0]!.d;
});
const staff = () => o.as('staff');
const setStatute = (set: object) => db.updateTable('statute').set(set).where('id', '=', r.statuteId).execute();
const lines = () => db.selectFrom('fee_line').select(['arose_on', 'places', 'months', 'amount_cents']).orderBy('id').execute();
const running = (days: number, name = 'R/1') => (async () => {
  const grave = await addGrave(db, r, name, 'wahl', { places: 2 });
  await addOldBurial(db, r, grave, { last_name: 'Fiktiv', kind: 'coffin', buried_on: '2000-01-01', rest_years: 25, rest_until: addDays(today, days) });
  return { grave, right: await addRight(db, r, grave, { holder_person_id: erna, starts_on: '2000-01-01', ends_on: addDays(today, 400) }) };
})();

describe('granting', () => {
  it('gives the first term with its claim, and only one open right', async () => {
    await addTariff(db, r);
    const grave = await addGrave(db, r, 'N/1', 'wahl', { places: 2 });
    const res = await staff().post(`/graves/${grave}/rights`, { holderPersonId: erna, startsOn: today });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ holder: { name: 'Erna Beispiel' }, startsOn: today, endsOn: firstEnd(today, 30), events: [{ kind: 'granted' }] });
    expect(await lines()).toEqual([{ arose_on: today, places: 2, months: 360, amount_cents: 180_000 }]);
    expect((await staff().post(`/graves/${grave}/rights`, { holderPersonId: erna, startsOn: today })).body.type).toMatch(/usage-right-open$/);
  });

  it('covers whoever rests there already, and takes the rest period where the type has no term', async () => {
    const grave = await addGrave(db, r, 'N/2', 'urnenwahl');
    await addOldBurial(db, r, grave, { last_name: 'Fiktiv', kind: 'urn', buried_on: '2020-01-01', rest_years: 99, rest_until: '2119-01-01' });
    expect((await staff().post(`/graves/${grave}/rights`, { holderPersonId: erna, startsOn: '2020-01-01' })).body.endsOn).toBe('2119-01-01');
    await db.updateTable('grave_type').set({ right_years: null }).where('id', '=', r.types.wahl).execute();
    expect((await staff().post(`/graves/${await addGrave(db, r, 'N/3', 'wahl')}/rights`, { holderPersonId: erna, startsOn: '2020-03-01' })).body.endsOn).toBe('2045-02-28');
  });

  it('records the person responsible for a Reihengrab without an end or a fee', async () => {
    await addTariff(db, r);
    const res = await staff().post(`/graves/${await addGrave(db, r, 'N/4', 'reihe')}/rights`, { holderPersonId: erna, startsOn: today });
    expect(res.body).toMatchObject({ endsOn: null, holder: { name: 'Erna Beispiel' } });
    expect(await lines()).toEqual([]);
    expect((await staff().post(`/rights/${res.body.id}/correct`, { reason: 'falsch', endsOn: '2050-01-01' })).body.type).toMatch(/no-own-end$/);
  });

  it('refuses a future day, a closed cemetery and open rules', async () => {
    const grave = await addGrave(db, r, 'N/5', 'wahl');
    const grant = async (startsOn = today) => (await staff().post(`/graves/${grave}/rights`, { holderPersonId: erna, startsOn })).body.type as string;
    expect(await grant(addDays(today, 1))).toMatch(/future-day$/);
    await db.updateTable('cemetery').set({ closed_on: '2024-01-01' }).execute();
    expect(await grant()).toMatch(/cemetery-closed$/);
    await setStatute({ confirmed_at: null });
    expect(await grant()).toMatch(/rules-open$/);
  });
});

describe('extending', () => {
  const at = async (rest: string) => {
    const grave = await addGrave(db, r, `V/${rest}`, 'wahl', { places: 2 });
    await addOldBurial(db, r, grave, { last_name: 'Fiktiv', kind: 'urn', buried_on: '2020-03-10', rest_years: 20, rest_until: rest });
    return { grave, right: await addRight(db, r, grave, { holder_person_id: erna, starts_on: '2001-05-15', ends_on: '2031-05-14' }) };
  };

  it('shows the calculation, then extends by exactly that with a claim', async () => {
    await addTariff(db, r);
    const { right } = await at('2030-01-01');
    const p = (await staff().get(`/rights/${right}/extension?years=10`)).body;
    expect(p).toMatchObject({ endsOn: '2031-05-14', extension: { newEnd: '2041-05-14', months: 120 }, minYears: 1, maxYears: 30, beyond40Years: false });
    expect(p.lines).toMatchObject([{ text: 'Verlängerung', amountCents: 60_000 }]);
    expect((await staff().post(`/rights/${right}/extend`, { years: 9, expected: p.expected })).body).toMatchObject({ type: expect.stringMatching(/calculation-changed$/), extension: { extension: { newEnd: '2040-05-14' } } });
    const done = await staff().post(`/rights/${right}/extend`, { years: 10, expected: p.expected });
    expect(done.body).toMatchObject({ endsOn: '2041-05-14', events: [{ kind: 'extended', oldEndsOn: '2031-05-14', newEndsOn: '2041-05-14', calculation: { months: 120 } }, { kind: 'taken_over' }] });
    expect(await lines()).toEqual([{ arose_on: today, places: 2, months: 120, amount_cents: 60_000 }]);
  });

  it('never ends before the rest period: the gap of the worked example costs what the statute says', async () => {
    await addTariff(db, r);
    const { right } = await at('2046-03-10');
    const get = async () => (await staff().get(`/rights/${right}/extension?years=1`)).body;
    expect(await get()).toMatchObject({ extension: { gap: { years: 14, days: 300 }, newEnd: '2046-05-14' }, lines: [{ amountCents: 90_000 }] });
    await setStatute({ extension_round: 'months', extension_end: 'rest_end' });
    expect(await get()).toMatchObject({ extension: { months: 177, newEnd: '2046-03-10' }, lines: [{ amountCents: 88_500 }] });
    // Long enough by itself: the wish counts.
    expect((await staff().get(`/rights/${right}/extension?years=20`)).body.extension.newEnd).toBe('2051-05-14');
  });

  it('closes the one day of two ways of counting without a fee, even where nothing may be extended', async () => {
    await db.updateTable('grave_type').set({ extendable: false }).where('id', '=', r.types.wahl).execute();
    const { right } = await at('2031-05-15');
    expect((await staff().get(`/rights/${right}/extension?years=1`)).body.type).toMatch(/not-extendable$/);
    const p = (await staff().get(`/rights/${right}/extension?years=0`)).body;
    expect(p).toMatchObject({ extension: { months: 0, newEnd: '2031-05-15' }, lines: [] });
    expect((await staff().post(`/rights/${right}/extend`, { years: 0, expected: p.expected })).body.endsOn).toBe('2031-05-15');
    expect((await staff().get(`/rights/${right}/extension?years=0`)).body.type).toMatch(/extension-years$/);
  });

  it('keeps to the years of the statute, hints at forty years, hides amounts', async () => {
    await addTariff(db, r);
    await setStatute({ extension_max_years: 10, frame: 'ekbo' });
    const { right } = await at('2030-01-01');
    expect((await staff().get(`/rights/${right}/extension?years=11`)).body).toMatchObject({ status: 422, min: 1, max: 10 });
    expect((await staff().get(`/rights/${right}/extension?years=10`)).body.beyond40Years).toBe(false);
    await db.updateTable('usage_right').set({ starts_on: '2001-05-14' }).where('id', '=', right).execute();
    const reader = (await o.as('reader').get(`/rights/${right}/extension?years=10`)).body;
    expect(reader).toMatchObject({ beyond40Years: true, lines: null });
  });
});

describe('transfer, successor, correction', () => {
  it('keeps every state in the history, with reason and author', async () => {
    const { grave, right } = await running(-100);
    const rolf = await addPerson(db, o.organizationId, 'Fiktiv', 'Rolf');
    expect((await staff().put(`/rights/${right}/successor`, { personId: rolf, agreedOn: today })).body).toMatchObject({ successor: { name: 'Rolf Fiktiv' }, successorAgreedOn: today });
    expect((await staff().put(`/rights/${right}/successor`, { personId: erna, agreedOn: today })).body.type).toMatch(/same-holder$/);
    expect((await staff().post(`/rights/${right}/transfer`, { personId: rolf, consentOn: addDays(today, 1), reason: 'Erbfall' })).body.type).toMatch(/future-day$/);
    const moved = (await staff().post(`/rights/${right}/transfer`, { personId: rolf, consentOn: today, reason: 'Erbfall' })).body;
    expect(moved).toMatchObject({ holder: { name: 'Rolf Fiktiv' }, successor: null, events: [{ kind: 'transferred', oldHolder: { name: 'Erna Beispiel' }, newHolder: { name: 'Rolf Fiktiv' }, reason: 'Erbfall' }, {}] });
    const fixed = (await staff().post(`/rights/${right}/correct`, { reason: 'Zahlendreher in der Kartei', endsOn: '2090-01-01', startsOn: '1999-01-01' })).body;
    expect(fixed).toMatchObject({ startsOn: '1999-01-01', endsOn: '2090-01-01' });
    expect(fixed.events[0]).toMatchObject({ kind: 'corrected', oldEndsOn: addDays(today, 400), newEndsOn: '2090-01-01', reason: 'Zahlendreher in der Kartei', calculation: { startsOn: ['2000-01-01', '1999-01-01'] } });
    expect(fixed.events[0].createdBy).toBeTruthy();
    expect((await staff().post(`/rights/${right}/correct`, { reason: 'falsch', endsOn: '1990-01-01' })).status).toBe(422);
    expect((await staff().post(`/rights/${right}/correct`, { reason: 'falsch' })).status).toBe(400);
    // No persons:read: the days stay, names and words go.
    const ground = await o.as('ground').get(`/graves/${grave}/rights`);
    expect(ground.body[0]).toMatchObject({ holder: null, holderKnown: true, endsOn: '2090-01-01' });
    expect(JSON.stringify(ground.body)).not.toMatch(/Rolf|Erna|Erbfall|Zahlendreher/);
  });

  it('shows the deadline of the successor once the death is recorded', async () => {
    const { grave } = await running(-100);
    const info = await staff().put(`/persons/${erna}/holder-info`, { addressUnknownSince: null, diedOn: today, note: ' Anruf der Tochter ' });
    expect(info.body).toEqual({ personId: erna, addressUnknownSince: null, diedOn: today, note: 'Anruf der Tochter' });
    expect((await staff().get('/deadlines?kind=successor')).body.items).toMatchObject([{ grave: { id: grave }, action: 'transfer' }]);
    expect((await staff().get(`/graves/${grave}/rights`)).body[0]).toMatchObject({ holderDiedOn: today, holderNote: 'Anruf der Tochter' });
    expect((await o.as('reader').get(`/graves/${grave}/rights`)).body[0].holderNote).toBeNull();
    expect((await staff().put(`/persons/${erna}/holder-info`, { addressUnknownSince: null, diedOn: addDays(today, 1), note: null })).status).toBe(422);
  });
});

describe('closing', () => {
  const waive = { kind: 'waived', reason: 'Grab wird nicht mehr gebraucht' };
  it('refuses while the rest period runs and names its last day; without a church frame a person may confirm', async () => {
    const { grave, right } = await running(0);
    const close = (more = {}) => o.as('owner').post(`/rights/${right}/close`, { closedOn: today, ...waive, ...more });
    const [y, m, d] = today.split('-');
    expect((await close()).body).toMatchObject({ status: 409, type: expect.stringMatching(/rest-running$/), detail: `Letzter Tag: ${d}.${m}.${y}`, confirmable: true });
    await setStatute({ frame: 'ekbo' });
    expect((await close({ restRunsOn: true })).body).toMatchObject({ type: expect.stringMatching(/rest-running$/), confirmable: false });
    await setStatute({ frame: 'none' });
    expect((await close({ closedOn: addDays(today, 1), restRunsOn: true })).body.type).toMatch(/future-day$/);
    expect((await close({ restRunsOn: true })).body).toMatchObject({ closedReason: 'waived', closedOn: today });
    // The rest period still protects the grave.
    expect((await o.as('owner').post(`/graves/${grave}/steps`, { kind: 'other', doneOn: today })).status).toBe(201);
    expect((await o.as('owner').get(`/graves/${grave}/clearing`)).body.checks).toContainEqual({ id: 'rest', result: 'missing', until: today });
    expect((await staff().post(`/rights/${right}/transfer`, { personId: erna, consentOn: today, reason: 'zu spät' })).body.type).toMatch(/right-closed$/);
  });

  it('asks church and all others alike once the rest period is over, and does not guess an unknown one', async () => {
    await setStatute({ frame: 'ekm' });
    const { right } = await running(-1);
    expect((await o.as('owner').post(`/rights/${right}/close`, { closedOn: today, ...waive })).status).toBe(200);
    const ex = await addExampleGraves(db, r);
    const unknown = await addRight(db, r, ex.graves['B/02/03'], {});
    expect((await o.as('owner').post(`/rights/${unknown}/close`, { closedOn: today, ...waive })).body.type).toMatch(/grave-unclear$/);
  });
});

it('prints the certificate from the adopted text only, and the extension once there was one', async () => {
  const { right } = await running(-1);
  const get = () => staff().get(`/rights/${right}/certificate.pdf`);
  expect((await get()).body.type).toMatch(/text-not-adopted$/);
  const text = (key: string, body: string, adopted = true) => db.insertInto('text_template').values({ organization_id: o.organizationId, key, body, adopted_at: adopted ? new Date() : null } as never).execute();
  await text('right_certificate', '{traeger} bestätigt: {name} hat das Recht an Grab {grab} seit {beginn} bis {ende}.');
  await text('extension_certificate', 'Bisher bis {bisher}, jetzt bis {ende}. Aktenzeichen {aktenzeichen}');
  const pdf = await get();
  expect(pdf.status).toBe(200);
  expect(pdf.headers['content-type']).toBe('application/pdf');
  const p = (await staff().get(`/rights/${right}/extension?years=1`)).body;
  expect(p.extension.newEnd).toBe(periodEnd(addDays(addDays(today, 400), 1), 12));
  await staff().post(`/rights/${right}/extend`, { years: 1, expected: p.expected });
  // Nobody gets a paper with a gap in it.
  expect((await get()).body).toMatchObject({ type: expect.stringMatching(/text-placeholder$/), detail: 'Es geht um: {aktenzeichen}' });
  expect((await o.as('ground').get(`/rights/${right}/certificate.pdf`)).status).toBe(403);
});

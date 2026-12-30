import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Updateable } from 'kysely';
import { burialPlan, openChecks, restRuleFor } from '../../src/server/friedhof/plan.ts';
import type { BurialTable } from '../../src/server/friedhof/tables.ts';
import { reset, setupOrganization, testApp } from '../helpers.ts';
import { addExampleGraves, addGrave, addRegister, addRestRule, addTariff, draftBurial, EXAMPLE_DAY, type ExampleGrave, type Register } from './fixtures.ts';

/** The plan of a burial (design §3.4), checked against the example calculated by hand in design §8. */
const ctx = await testApp();
afterAll(() => ctx.close());
const { db } = ctx;

let r: Register;
let graves: Record<ExampleGrave, string>;
let holders: Awaited<ReturnType<typeof addExampleGraves>>['holders'];
beforeEach(async () => {
  await reset(db);
  await setupOrganization(ctx.app);
  r = await addRegister(db, (await db.selectFrom('organization').select('id').executeTakeFirstOrThrow()).id);
  ({ graves, holders } = await addExampleGraves(db, r));
  await addTariff(db, r);
});

/** The urn of the example: buried on 10 March 2026. */
const urn = { buried_on: '2026-03-10', died_on: '2026-02-25', cremated_on: '2026-03-01', announced_on: '2026-02-27', proof_shown_on: '2026-02-27', last_name: 'Neu', first_names: 'Nora' } as const;
const draft = (grave: string, over: Updateable<BurialTable> = {}) => draftBurial(db, r, grave, { ...urn, ...over } as never);
const plan = async (id: string) => burialPlan(db, await db.selectFrom('burial').selectAll().where('id', '=', id).executeTakeFirstOrThrow(), { today: EXAMPLE_DAY });
const result = async (id: string, check: string) => (await plan(id)).checks.find((c) => c.id === check);

describe('the worked example', () => {
  it('extends A/01/01 by 15 years for 900.00 euros', async () => {
    const p = await plan(await draft(graves['A/01/01']));
    expect(p.rest).toEqual({ from: '2026-03-10', years: 20, until: '2046-03-10', source: '§ 9 der Beispielsatzung' });
    expect(p.right).toMatchObject({ action: 'extend', endsOn: '2031-05-14', newEnd: '2046-05-14', extension: { gap: { years: 14, days: 300 }, months: 180 } });
    expect(p.lines!.map((l) => [l.purpose, l.places, l.months, l.amountCents])).toEqual([['extension', 2, 180, 90_000], ['burial', 1, 12, 15_000]]);
    expect(openChecks(p)).toEqual([]);
  });

  it('charges 177 months, 885.00 euros, under the church rules', async () => {
    await db.updateTable('statute').set({ extension_round: 'months', extension_end: 'rest_end' }).where('id', '=', r.statuteId).execute();
    const p = await plan(await draft(graves['A/01/01']));
    expect(p.right).toMatchObject({ newEnd: '2046-03-10', extension: { months: 177 } });
    expect(p.lines![0]!.amountCents).toBe(88_500);
  });
});

describe('the right', () => {
  it('starts on the day of the burial, and needs a holder', async () => {
    const id = await draft(graves['C/01/01']);
    const p = await plan(id);
    expect(p.right).toMatchObject({ action: 'first', rightId: null, newEnd: '2056-03-09' });
    expect(p.lines![0]).toMatchObject({ purpose: 'grant', months: 360, places: 2 });
    expect(openChecks(p).map((c) => c.id)).toEqual(['holder']);
    await db.updateTable('burial').set({ holder_person_id: holders.Probe }).where('id', '=', id).execute();
    expect(openChecks(await plan(id))).toEqual([]);
  });

  it('is none of a Reihengrab', async () => {
    const p = await plan(await draft(await addGrave(db, r, 'N/1', 'reihe'), { kind: 'coffin', cremated_on: null, buried_on: '2026-03-02' }));
    expect(p.right).toMatchObject({ action: 'none', newEnd: null });
    expect(p.lines!.map((l) => l.purpose)).toEqual(['burial']);
    // No fee for coffins in the schedule: a gap, not zero euros.
    expect(p.lines![0]).toMatchObject({ tariffItemId: null, amountCents: null });
  });

  it('notices that the deceased held it, and that someone else ordered the burial', async () => {
    expect((await result(await draft(graves['A/01/01'], { first_names: 'Erna', last_name: 'Beispiel' }), 'deceased_holder'))?.result).toBe('warning');
    const other = await draft(graves['A/01/01'], { client_person_id: holders.Probe });
    expect((await result(other, 'holder_consent'))?.result).toBe('warning');
    await db.updateTable('burial').set({ holder_consent_on: '2026-03-01' }).where('id', '=', other).execute();
    expect((await result(other, 'holder_consent'))?.result).toBe('ok');
  });

  it('costs nothing on a permanent grave', async () => {
    await db.updateTable('grave').set({ permanent_rest: 'honorary' }).where('id', '=', graves['A/01/01']).execute();
    const p = await plan(await draft(graves['A/01/01']));
    expect(p.right.action).toBe('covered');
    expect(p.lines).toEqual([]);
  });
});

describe('checks', () => {
  const coffin = { kind: 'coffin', cremated_on: null, death_at: new Date('2026-03-01T10:00:00Z'), died_on: '2026-03-01', established_at: new Date('2026-03-01T12:00:00Z'), announced_on: '2026-03-02', proof_shown_on: '2026-03-02' } as const;

  it('holds a coffin back for 48 hours and names the last day', async () => {
    const early = await draft(graves['C/01/01'], { ...coffin, buried_on: '2026-03-02' });
    expect(await result(early, 'waiting_time')).toEqual({ id: 'waiting_time', result: 'needs-decision', values: { earliest: '2026-03-03T11:00' } });
    const late = await draft(graves['C/01/01'], { ...coffin, buried_on: '2026-03-12', place_no: 2 });
    expect(await result(late, 'latest_day')).toMatchObject({ result: 'needs-decision', values: { latest: '2026-03-11' } });
    await db.updateTable('burial').set({ exceptions: JSON.stringify([{ check: 'latest_day', authority: 'Ordnungsamt', decidedOn: '2026-03-11', reference: 'B 7', note: null }]) }).where('id', '=', late).execute();
    expect(await result(late, 'latest_day')).toMatchObject({ result: 'ok', values: { decision: 'Ordnungsamt, B 7' } });
  });

  it('lets a person go without a decision for a time limit, never for an occupied place', async () => {
    const late = await plan(await draft(graves['C/01/01'], { ...coffin, buried_on: '2026-03-12', holder_person_id: holders.Probe }));
    expect(openChecks(late).map((c) => c.id)).toEqual(['latest_day']);
    expect(openChecks(late, true)).toEqual([]);
    const taken = await plan(await draft(graves['A/01/04'], { ...coffin, buried_on: '2026-03-10' }));
    expect(openChecks(taken, true).map((c) => c.id)).toEqual(['place_occupied']);
  });

  it('asks nothing about waiting for an urn or for someone interred before', async () => {
    expect(await result(await draft(graves['A/01/01']), 'waiting_time')).toBeUndefined();
    const moved = await plan(await draft(graves['A/01/01'], { ...coffin, died_on: '2010-01-02', birth_date: '1940-02-03', first_buried_on: '2010-01-05', place_no: 2 }));
    expect(moved.checks.some((c) => c.id === 'waiting_time' || c.id === 'latest_day')).toBe(false);
    expect(moved.rest).toMatchObject({ from: '2010-01-05', until: '2035-01-05' });
  });

  it('says what is missing before anything is known', async () => {
    const p = await plan((await db.insertInto('burial').values({ organization_id: r.organizationId, cemetery_id: r.cemeteryId }).returning('id').executeTakeFirstOrThrow()).id);
    expect(openChecks(p).map((c) => c.id).sort()).toEqual(['announced', 'day', 'deceased', 'place', 'proof']);
    expect(p.right.action).toBe('open');
  });

  it('refuses an unconfirmed statute and a day in the future', async () => {
    await db.updateTable('statute').set({ confirmed_at: null }).where('id', '=', r.statuteId).execute();
    expect(openChecks(await plan(await draft(graves['A/01/01'], { buried_on: '2026-12-30' }))).map((c) => c.id)).toEqual(['rules', 'day']);
  });
});

describe('restRuleFor', () => {
  it('takes the most specific rule in force', async () => {
    const own = { organization_id: r.organizationId, statute_id: r.statuteId };
    await addRestRule(db, own, { kind: 'coffin', years: 10, age_below: 6 });
    await addRestRule(db, own, { kind: 'coffin', years: 30, grave_type_id: r.types.wahl });
    await addRestRule(db, own, { kind: 'coffin', years: 40, valid_from: '2030-01-01' });
    const rules = await db.selectFrom('rest_rule').selectAll().execute();
    const years = (graveTypeId: string, age: number | null, day = '2026-03-10') => restRuleFor(rules, { graveTypeId, kind: 'coffin', age, day })?.years;
    expect(years(r.types.reihe, 80)).toBe(25);
    expect(years(r.types.reihe, 5)).toBe(10);
    expect(years(r.types.reihe, null)).toBe(25);
    expect(years(r.types.wahl, 80)).toBe(30);
    expect(years(r.types.reihe, 80, '2030-01-01')).toBe(40);
  });
});

it('gives another hash as soon as a number behind the plan changes', async () => {
  const id = await draft(graves['A/01/01']);
  const before = (await plan(id)).expected;
  expect((await plan(id)).expected).toBe(before);
  await db.updateTable('tariff_item').set({ cents: 3100 }).where('code', '=', 'V1').execute();
  expect((await plan(id)).expected).not.toBe(before);
});

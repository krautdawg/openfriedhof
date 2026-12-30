import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { factsOf } from '../../src/server/friedhof/facts.ts';
import { GRAVE_STATES, overOn, statusOf, type StateFacts } from '../../src/shared/friedhof/status.ts';
import { reset, setupOrganization, testApp } from '../helpers.ts';
import { addExampleGraves, addGrave, addRegister, addRight, EXAMPLE_DAY, EXAMPLE_STATES, type ExampleGrave } from './fixtures.ts';

/** The ten computed states (design §3.5). "Unclear" must never read as "free". */
const rules = { notice_months: 6, clearing_months: 3 };
const none: StateFacts = {
  has_right: true, permanent_rest: null, blocked_reason: null, reserved_note: null, occupancy_known: true, closed_on: null, resting: 0, rest_until: null, rest_unknown: false,
  right_id: null, ends_on: null, last_right_closed_on: null, last_right_closed_reason: null, announced_on: null,
};
const state = (f: Partial<StateFacts>, today = EXAMPLE_DAY) => statusOf({ ...none, ...f }, today, rules);

describe('statusOf', () => {
  it.each<[string, Partial<StateFacts>, string, string]>([
    ['nothing at all', {}, 'free', 'nothing'],
    ['nothing recorded and nobody confirmed that', { occupancy_known: false }, 'unclear', 'occupancy'],
    ['a rest end is unknown', { resting: 1, rest_unknown: true, right_id: 'r', ends_on: '2040-01-01' }, 'unclear', 'rest_unknown'],
    ['someone rests, no right known', { resting: 1, rest_until: '2040-01-01' }, 'unclear', 'right_missing'],
    ['a right without an end', { right_id: 'r' }, 'unclear', 'right_end_unknown'],
    ['the right ends before the rest period', { resting: 1, rest_until: '2032-06-20', right_id: 'r', ends_on: '2027-02-28' }, 'gap', 'right_before_rest'],
    ['one day between the clocks is no gap', { resting: 1, rest_until: '2032-06-20', right_id: 'r', ends_on: '2032-06-19' }, 'running', 'rest'],
    ['the end is next year', { right_id: 'r', ends_on: '2027-12-31' }, 'ending', 'right'],
    ['the end is the year after', { right_id: 'r', ends_on: '2028-01-01' }, 'running', 'right'],
    ['the last protected day is today', { right_id: 'r', ends_on: EXAMPLE_DAY }, 'ending', 'right'],
    ['the last protected day was yesterday', { right_id: 'r', ends_on: '2026-12-27' }, 'expired', 'right'],
    ['no right of its own', { has_right: false, resting: 1, rest_until: '2020-01-01' }, 'expired', 'rest'],
    ['war grave, however old', { permanent_rest: 'war_grave', resting: 3, rest_unknown: true }, 'permanent', 'permanent'],
    ['blocked beats everything', { blocked_reason: 'Setzung', permanent_rest: 'war_grave' }, 'blocked', 'blocked'],
    ['reserved', { reserved_note: 'Familie fragt an' }, 'reserved', 'reserved'],
    ['closed section', { closed_on: '2020-01-01' }, 'closed', 'closed'],
    ['closed only later', { closed_on: '2030-01-01' }, 'free', 'nothing'],
  ])('%s', (_title, facts, expected, reason) => {
    expect(state(facts)).toMatchObject({ state: expected, reason });
  });

  it('names the first day of a clearing only once announced, or after a waiver', () => {
    const f = { right_id: 'r', ends_on: '2026-08-30' };
    expect(state(f).clearableFrom).toBeNull();
    expect(state({ ...f, announced_on: '2026-01-05' }).clearableFrom).toBe('2026-12-01');
    expect(state({ ...f, announced_on: EXAMPLE_DAY }).clearableFrom).toBe('2027-06-29');
    expect(state({ resting: 1, rest_until: '2020-01-01', last_right_closed_on: '2026-08-30', last_right_closed_reason: 'waived' }).clearableFrom).toBe('2026-12-01');
    expect(state({ ...f, announced_on: '2026-01-05', occupancy_known: false }).clearableFrom).toBeNull();
  });

  it('never calls a grave free that holds someone, a right or an open question', () => {
    // Small deterministic generator, so a failure can be repeated.
    let seed = 42;
    const next = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor((seed / 2 ** 32) * n);
    };
    const maybe = <T>(v: T) => (next(2) ? v : null);
    const day = () => `${1990 + next(80)}-0${1 + next(9)}-1${next(10)}`;
    const seen = new Set<string>();
    for (let i = 0; i < 20_000; i++) {
      const resting = next(3);
      const right = maybe('r');
      const f: StateFacts = {
        has_right: !!next(2), permanent_rest: next(8) ? null : 'honorary', blocked_reason: next(8) ? null : 'gesperrt', reserved_note: next(4) ? null : 'vorgemerkt', occupancy_known: !!next(2), closed_on: maybe(day()),
        resting, rest_until: resting ? maybe(day()) : null, rest_unknown: false, right_id: right, ends_on: right && maybe(day()), last_right_closed_on: maybe(day()), last_right_closed_reason: null, announced_on: maybe(day()),
      };
      f.rest_unknown = resting > 0 && (f.rest_until === null || !next(5));
      const s = statusOf(f, EXAMPLE_DAY, rules).state;
      seen.add(s);
      if (f.resting || f.right_id || f.rest_unknown || !f.occupancy_known || f.blocked_reason || f.permanent_rest) expect(s, JSON.stringify(f)).not.toBe('free');
      if (f.rest_unknown && !f.blocked_reason && !f.permanent_rest) expect(s, JSON.stringify(f)).toBe('unclear');
    }
    expect([...seen].sort()).toEqual([...GRAVE_STATES].sort());
  });
});

describe('factsOf', () => {
  const setup = testApp();
  afterAll(async () => (await setup).close());
  let org: string;
  let graves: Record<ExampleGrave, string>;
  beforeAll(async () => {
    const { db, app } = await setup;
    await reset(db);
    await setupOrganization(app);
    org = (await db.selectFrom('organization').select('id').executeTakeFirstOrThrow()).id;
    const r = await addRegister(db, org);
    ({ graves } = await addExampleGraves(db, r));
    const given = await addGrave(db, r, 'Z/1', 'wahl');
    const right = await addRight(db, r, given, { ends_on: '2040-01-01' });
    await db.transaction().execute(async (tx) => {
      await tx.updateTable('usage_right').set({ closed_on: '2026-10-01', closed_reason: 'waived' }).where('id', '=', right).execute();
      await tx.insertInto('usage_right_event').values({ organization_id: org, right_id: right, kind: 'closed', happened_on: '2026-10-01', old_ends_on: '2040-01-01', new_ends_on: '2040-01-01', reason: 'zurückgegeben' }).execute();
    });
  });

  it('gives the eight graves of the sample list the states of the worked example', async () => {
    const { db } = await setup;
    const facts = await factsOf(db, org, {}, EXAMPLE_DAY);
    for (const [number, e] of Object.entries(EXAMPLE_STATES)) {
      const { status } = facts.get(graves[number as ExampleGrave])!;
      expect({ right: status.rightUntil, rest: status.restUntil, state: status.state }, number).toEqual(e);
    }
  });

  it('computes the same end as the view, and stays inside the organisation', async () => {
    const { db } = await setup;
    const facts = await factsOf(db, org);
    expect(facts.size).toBe(9);
    for (const f of facts.values()) expect(overOn(f)).toBe(f.over_on);
    expect((await factsOf(db, '00000000-0000-4000-8000-000000000000', {}, EXAMPLE_DAY)).size).toBe(0);
    expect((await factsOf(db, org, { graveIds: [graves['A/01/01']] })).size).toBe(1);
  });
});

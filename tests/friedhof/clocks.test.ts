import { describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { clearableFrom, firstEnd, forcedExtension, latestDay, periodEnd, restUntil, voluntaryExtension, waitUntil, type TimeRules } from '../../src/shared/friedhof/clocks.ts';
import { chargedFor, lastDayToAssess, lineAmount, proposeLines, tariffOn, type TariffItemFact } from '../../src/shared/friedhof/fees.ts';
import { addDays } from '../../src/shared/dates.ts';
import { createDb } from '../../src/server/db.ts';
import { testDbUrl } from '../global-setup.ts';

const FULL = { extension_end: 'full_years', extension_round: 'half_year' } as const;
const EKBO = { extension_end: 'rest_end', extension_round: 'months' } as const;

describe('periods', () => {
  it('ends a rest period by the rule of the statute, a right the day before', () => {
    expect(restUntil('2001-05-15', 25, 'same_day')).toBe('2026-05-15');
    expect(restUntil('2001-05-15', 25, 'day_before')).toBe('2026-05-14');
    expect(firstEnd('2001-05-15', 30)).toBe('2031-05-14');
    expect(restUntil('2026-12-28', 0, 'same_day')).toBe('2026-12-28');
  });
  it('treats 29 February and short months as BGB § 188 (3) does', () => {
    expect(restUntil('2028-02-29', 25, 'same_day')).toBe('2053-02-28');
    expect(restUntil('2028-02-29', 25, 'day_before')).toBe('2053-02-28');
    expect(firstEnd('2028-02-29', 25)).toBe('2053-02-28');
    expect(voluntaryExtension('2031-02-28', 1).newEnd).toBe('2032-02-29');
    expect(periodEnd('2026-08-31', 6)).toBe('2027-02-28');
    expect(periodEnd('2026-09-01', 3)).toBe('2026-11-30');
  });
  it('counts like the database', async () => {
    const db = createDb(testDbUrl);
    // Every day over four years, so every month end and the leap day, with short and long terms.
    const { rows } = await sql<{ d: string; m: number; e: string }>`select d::date as d, m, fh_period_end(d::date, m) as e from generate_series('2027-01-01'::date, '2030-12-31', '1 day') d, unnest(array[0, 1, 3, 6, 12, 14, 240, 300]) m`.execute(db);
    await db.destroy();
    expect(rows.length).toBe(1461 * 8);
    expect(rows.filter((r) => periodEnd(r.d, r.m) !== r.e)).toEqual([]);
  });
});

describe('extension of a right', () => {
  it('worked example: 15 years, 900.00 euros, new end 14.05.2046', () => {
    const rest = restUntil('2026-03-10', 20, 'same_day');
    expect(rest).toBe('2046-03-10');
    const x = forcedExtension('2031-05-14', rest, FULL)!;
    expect(x).toMatchObject({ gap: { years: 14, days: 300 }, months: 180, newEnd: '2046-05-14' });
    expect(x.steps.map((s) => s.kind)).toEqual(['gap', 'round', 'end']);
    expect(lineAmount({ cents: 3000, places: 2, months: x.months })).toBe(90_000);
  });
  it('worked example by months: 177 months, 885.00 euros, end of the rest period', () => {
    const x = forcedExtension('2031-05-14', '2046-03-10', EKBO)!;
    expect(x).toMatchObject({ months: 177, newEnd: '2046-03-10' });
    expect(lineAmount({ cents: 3000, places: 2, months: x.months })).toBe(88_500);
  });
  it('needs nothing when the right covers the rest', () => {
    expect(forcedExtension('2046-03-10', '2046-03-10', FULL)).toBeNull();
  });
  it('one day of difference in counting costs nothing', () => {
    expect(forcedExtension('2051-05-14', '2051-05-15', FULL)).toMatchObject({ months: 0, newEnd: '2051-05-15' });
    expect(forcedExtension('2051-05-14', '2051-05-16', { ...FULL, extension_round: 'up' })).toMatchObject({ months: 12, newEnd: '2052-05-14' });
  });
  it('exactly ten years stay ten, whatever the rounding', () => {
    for (const extension_round of ['up', 'half_year'] as const) expect(forcedExtension('2031-05-14', '2041-05-14', { ...FULL, extension_round })).toMatchObject({ gap: { years: 10, days: 0 }, months: 120, newEnd: '2041-05-14' });
    expect(forcedExtension('2031-05-14', '2041-05-14', EKBO)!.months).toBe(120);
  });
  it('half a year or less is not charged, and the right still reaches the rest end', () => {
    const rest = addDays('2045-05-14', 79);
    expect(forcedExtension('2031-05-14', rest, FULL)).toMatchObject({ gap: { years: 14, days: 79 }, months: 168, newEnd: rest });
    expect(forcedExtension('2031-05-14', '2045-11-14', FULL)!.months).toBe(168);
    expect(forcedExtension('2031-05-14', '2045-11-15', FULL)!.months).toBe(180);
    expect(forcedExtension('2031-05-14', rest, { ...FULL, extension_round: 'up' })).toMatchObject({ months: 180, newEnd: '2046-05-14' });
    expect(forcedExtension('2031-05-14', rest, { extension_end: 'rest_end', extension_round: 'up' })).toMatchObject({ months: 180, newEnd: rest });
  });
});

describe('clearing', () => {
  const s = { clearing_months: 3, notice_months: 6 };
  it('waits after the end and after the announcement, whichever is later', () => {
    expect(clearableFrom({ over: '2026-08-30', announcedOn: '2026-01-01' }, s)).toBe('2026-12-01');
    expect(clearableFrom({ over: '2026-09-30', announcedOn: '2026-01-01' }, s)).toBe('2027-01-01');
    expect(clearableFrom({ over: '2026-09-30', announcedOn: '2026-12-28' }, s)).toBe('2027-06-29');
    expect(clearableFrom({ over: '2026-09-30', announcedOn: null }, { clearing_months: 0, notice_months: 6 })).toBeNull();
    expect(clearableFrom({ over: '2026-09-30', announcedOn: '2026-01-01' }, { clearing_months: 0, notice_months: 6 })).toBe('2026-10-01');
  });
  it('needs no announcement once the holder gave the right back, and says nothing while a rule or date is open', () => {
    expect(clearableFrom({ over: '2026-09-30', announcedOn: null, waived: true }, s)).toBe('2027-01-01');
    expect(clearableFrom({ over: null, announcedOn: '2026-01-01' }, s)).toBeNull();
    expect(clearableFrom({ over: '2026-09-30', announcedOn: '2026-01-01' }, { clearing_months: null, notice_months: 6 })).toBeNull();
  });
});

describe('waiting time and latest day', () => {
  const none: TimeRules = { wait_hours: null, wait_from: null, latest_value: null, latest_unit: null, latest_from: null, latest_kind: null, latest_skips_weekend: false, ashes_value: null, ashes_unit: null, ashes_kind: null };
  const bb: TimeRules = { ...none, wait_hours: 48, wait_from: 'death', latest_value: 10, latest_unit: 'days', latest_from: 'established', latest_kind: 'binding' };
  const by: TimeRules = { ...bb, latest_value: 8, latest_skips_weekend: true, ashes_value: 3, ashes_unit: 'months', ashes_kind: 'binding' };
  const d = { diedAt: '2026-12-01T22:15', establishedAt: '2026-12-02T07:00', crematedOn: null };
  it('counts from the moment the statute names', () => {
    expect(waitUntil(bb, d)).toBe('2026-12-03T22:15');
    expect(waitUntil({ ...bb, wait_from: 'established' }, d)).toBe('2026-12-04T07:00');
    expect(waitUntil(bb, { ...d, diedAt: '2026-12-01' })).toBe('2026-12-03T23:59');
    expect(waitUntil(none, d)).toBeNull();
    expect(latestDay(bb, { ...d, kind: 'coffin' })).toEqual({ day: '2026-12-12', kind: 'binding', basis: 'established' });
    expect(latestDay(bb, { ...d, establishedAt: null, kind: 'coffin' })).toBeNull();
    expect(latestDay({ ...bb, latest_value: 96, latest_unit: 'hours', latest_from: 'death' }, { ...d, kind: 'coffin' })!.day).toBe('2026-12-05');
  });
  it('skips Saturdays and Sundays where the Land says so', () => {
    expect(latestDay(by, { ...d, kind: 'coffin' })!.day).toBe('2026-12-14');
  });
  it('an urn knows only the time for the ashes', () => {
    expect(latestDay(by, { ...d, crematedOn: '2026-11-30', kind: 'urn' })).toEqual({ day: '2027-02-28', kind: 'binding', basis: 'cremation' });
    expect(latestDay(by, { ...d, kind: 'urn' })).toBeNull();
    expect(latestDay({ ...by, ashes_value: 6, ashes_unit: 'weeks' }, { ...d, crematedOn: '2026-12-01', kind: 'urn' })!.day).toBe('2027-01-12');
    expect(latestDay(bb, { ...d, crematedOn: '2026-12-01', kind: 'urn' })).toBeNull();
  });
});

describe('fees', () => {
  const item = (o: Partial<TariffItemFact>): TariffItemFact => ({ id: 'i', name: 'Verlängerung', purpose: 'extension', grave_type_id: null, burial_kind: null, unit: 'place_year', cents: 3000, public_fee: true, sort: 0, ...o });
  it('charges places and years only where the unit has them', () => {
    expect(chargedFor('once', 2, 180)).toEqual({ places: 1, months: 12 });
    expect(chargedFor('place', 2, 180)).toEqual({ places: 2, months: 12 });
    expect(chargedFor('year', 2, 180)).toEqual({ places: 1, months: 180 });
    expect(lineAmount({ cents: 1000, places: 1, months: 7 })).toBe(583);
  });
  it('picks items by purpose, grave type and kind; no match is a missing tariff, never zero', () => {
    const plan = { graveTypeId: 'w', places: 2, burialKind: 'urn' as const, needs: [{ purpose: 'extension' as const, months: 180 }, { purpose: 'burial' as const, months: 0 }] };
    const lines = proposeLines(plan, { id: 't', valid_from: '2026-01-01', items: [item({}), item({ id: 'other', grave_type_id: 'r' }), item({ id: 'coffin', purpose: 'burial', burial_kind: 'coffin', unit: 'once' })] });
    expect(lines).toMatchObject([{ tariffItemId: 'i', amountCents: 90_000 }, { purpose: 'burial', tariffItemId: null, amountCents: null }]);
    expect(proposeLines({ ...plan, permanent: true }, null)).toEqual([]);
    expect(proposeLines({ ...plan, needs: [{ purpose: 'extension', months: 0 }] }, null)).toEqual([]);
  });
  it('uses the tariff in force when the claim arose, and names the last day to assess', () => {
    const t = [{ valid_from: '2026-01-01' }, { valid_from: '2027-01-01' }];
    expect(tariffOn(t, '2026-12-31')).toBe(t[0]);
    expect(tariffOn(t, '2027-01-01')).toBe(t[1]);
    expect(tariffOn(t, '2025-12-31')).toBeNull();
    expect(lastDayToAssess('2026-03-10', 4)).toBe('2030-12-31');
  });
});

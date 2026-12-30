import { addDays, addMonthsKeepDay, maxDate } from '../dates.ts';
import type { Binding, ExtensionEnd, ExtensionRound, RestEndRule, TimeFrom } from './common.ts';

/**
 * The two clocks of a grave (design D4 and §3.2): how long a rest period and a right of use last, and what an extension
 * costs in time. Dates are `YYYY-MM-DD`, every end is the last protected day.
 */

/** Last day of a period of whole months that begins with the start of `first` (BGB § 187 (2), § 188 (2), (3)); same as `fh_period_end` in the database. */
export function periodEnd(first: string, months: number): string {
  const next = addMonthsKeepDay(first, months);
  // The last month is too short for the day: the period ends with that month, nothing more is subtracted.
  return Number(next.slice(8)) < Number(first.slice(8)) ? next : addDays(next, -1);
}

/** Last protected day of a rest period of `years` counted from the burial. */
export const restUntil = (buriedOn: string, years: number, rule: RestEndRule) =>
  (rule === 'same_day' ? addMonthsKeepDay(buriedOn, 12 * years) : periodEnd(buriedOn, 12 * years));

/** Last day of a right granted from `startsOn` on. */
export const firstEnd = (startsOn: string, years: number) => periodEnd(startsOn, 12 * years);

/** First day on which a grave may be cleared, null while the end is open or not announced. `waived`: the holder gave the right back, nobody has to be told. */
export function clearableFrom(facts: { over: string | null; announcedOn: string | null; waived?: boolean }, statute: { clearing_months: number | null; notice_months: number | null }): string | null {
  if (!facts.over || statute.clearing_months === null || statute.notice_months === null) return null;
  const waited = addDays(periodEnd(addDays(facts.over, 1), statute.clearing_months), 1);
  if (facts.waived) return waited;
  return facts.announcedOn && maxDate(waited, addDays(addMonthsKeepDay(facts.announcedOn, statute.notice_months), 1));
}

/** Completed months of the period that begins the day after `endsOn` and ends with `until`. */
function completedMonths(endsOn: string, until: string): number {
  const first = addDays(endsOn, 1);
  let m = Math.max(0, (Number(until.slice(0, 4)) - Number(first.slice(0, 4))) * 12 + Number(until.slice(5, 7)) - Number(first.slice(5, 7)) + 1);
  while (m > 0 && periodEnd(first, m) > until) m--;
  return m;
}
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** The values of the explanation on screen and paper, never the sentences. */
export type ExtensionStep =
  | { kind: 'gap'; from: string; to: string; years: number; days: number }
  | { kind: 'counting_day' }
  | { kind: 'round'; round: ExtensionRound; months: number }
  | { kind: 'years'; years: number }
  | { kind: 'end'; rule: ExtensionEnd; newEnd: string };
export interface Extension { gap: { years: number; days: number }; months: number; newEnd: string; steps: ExtensionStep[] }

/** What a rest period beyond the right costs in time, null when the right already covers it. */
export function forcedExtension(endsOn: string, rest: string, statute: { extension_end: ExtensionEnd; extension_round: ExtensionRound }): Extension | null {
  if (rest <= endsOn) return null;
  const first = addDays(endsOn, 1);
  const m = completedMonths(endsOn, rest);
  const y = Math.floor(m / 12);
  const yearsEnd = y ? periodEnd(first, 12 * y) : endsOn;
  const gap = { years: y, days: daysBetween(yearsEnd, rest) };
  const steps: ExtensionStep[] = [{ kind: 'gap', from: endsOn, to: rest, ...gap }];
  // One day comes only from the two ways of counting (D4) and must not cost a year.
  if (rest === first) return { gap, months: 0, newEnd: rest, steps: [...steps, { kind: 'counting_day' }, { kind: 'end', rule: 'rest_end', newEnd: rest }] };
  const months = statute.extension_round === 'months' ? m
    : gap.days === 0 ? 12 * y
      : statute.extension_round === 'half_year' && rest <= periodEnd(first, 12 * y + 6) ? 12 * y : 12 * (y + 1);
  const newEnd = statute.extension_end === 'rest_end' || months === 0 ? rest : maxDate(periodEnd(first, months), rest);
  return { gap, months, newEnd, steps: [...steps, { kind: 'round', round: statute.extension_round, months }, { kind: 'end', rule: statute.extension_end, newEnd }] };
}

/** End and months of a new right. Where a rest period outlasts the term, the right grows by the rule for extensions, and those months are charged too. */
export function grantedTerm(startsOn: string, years: number, rest: string | null, statute: { extension_end: ExtensionEnd | null; extension_round: ExtensionRound | null }): { endsOn: string; months: number } {
  const end = firstEnd(startsOn, years);
  const more = rest && forcedExtension(end, rest, { extension_end: statute.extension_end ?? 'rest_end', extension_round: statute.extension_round ?? 'months' });
  return more ? { endsOn: more.newEnd, months: 12 * years + more.months } : { endsOn: end, months: 12 * years };
}

/** Whole years from the old end, also when applied for late. */
export function voluntaryExtension(endsOn: string, years: number): Extension {
  const newEnd = periodEnd(addDays(endsOn, 1), 12 * years);
  return { gap: { years, days: 0 }, months: 12 * years, newEnd, steps: [{ kind: 'years', years }, { kind: 'end', rule: 'full_years', newEnd }] };
}

export interface TimeRules {
  wait_hours: number | null; wait_from: TimeFrom | null;
  latest_value: number | null; latest_unit: 'hours' | 'days' | null; latest_from: TimeFrom | null; latest_kind: Binding | null; latest_skips_weekend: boolean;
  ashes_value: number | null; ashes_unit: 'weeks' | 'months' | null; ashes_kind: Binding | null;
}
/** Moments as the wall clock shows them, `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM`; the day alone when the hour is unknown. */
export interface DeathTimes { diedAt: string | null; establishedAt: string | null; crematedOn: string | null }

const weekend = (d: string) => [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay());
const addHours = (at: string, hours: number) => new Date(Date.parse(`${at}:00Z`) + hours * 3_600_000).toISOString().slice(0, 16);

/** Earliest moment of a coffin burial; with only the day known, the whole last day counts. Null = no rule or no time to count from. */
export function waitUntil(s: TimeRules, d: DeathTimes): string | null {
  if (s.wait_hours === null) return null;
  const from = s.wait_from === 'established' ? d.establishedAt : d.diedAt;
  // Day only: death may have been at 23:59.
  return from && addHours(from.length > 10 ? from : `${from}T23:59`, s.wait_hours);
}

export interface LatestDay { day: string; kind: Binding; basis: 'death' | 'established' | 'cremation' }
/**
 * Last day for the burial of a coffin, or of an urn (ashes period only). Null when there is no rule or the needed day is unknown.
 * shortcut: public holidays are not known, so with `latest_skips_weekend` the day can be too early; add a holiday table per Land when an operator needs it.
 */
export function latestDay(s: TimeRules, burial: DeathTimes & { kind: 'coffin' | 'urn' }): LatestDay | null {
  if (burial.kind === 'urn') {
    if (s.ashes_value === null || !burial.crematedOn) return null;
    return { day: s.ashes_unit === 'weeks' ? addDays(burial.crematedOn, 7 * s.ashes_value) : addMonthsKeepDay(burial.crematedOn, s.ashes_value), kind: s.ashes_kind!, basis: 'cremation' };
  }
  if (s.latest_value === null) return null;
  const from = s.latest_from === 'established' ? burial.establishedAt : burial.diedAt;
  if (!from) return null;
  const basis = s.latest_from!;
  if (s.latest_unit === 'hours') return { day: addHours(from.length > 10 ? from : `${from}T00:00`, s.latest_value).slice(0, 10), kind: s.latest_kind!, basis };
  let day = from.slice(0, 10);
  for (let n = 0; n < s.latest_value;) {
    day = addDays(day, 1);
    if (!s.latest_skips_weekend || !weekend(day)) n++;
  }
  return { day, kind: s.latest_kind!, basis };
}

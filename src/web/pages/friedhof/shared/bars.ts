import type { GraveStatus } from '../../../../shared/friedhof/status.ts';

/** `right` and `added` stand above the ground line, `rest` below, `gap` above where the right is too short, `unknown` on both sides. */
export type BarKind = 'right' | 'added' | 'gap' | 'rest' | 'unknown';
export interface Bar {
  kind: BarKind;
  /** First and last day; null = runs beyond the axis on that side. */
  from: string | null;
  to: string | null;
  label?: string;
}
/** First and last day of the time axis. */
export type Axis = readonly [string, string];

const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
/** Position of a day on the axis in per cent, kept inside it. */
export const at = (day: string, [a, b]: Axis) => Math.min(100, Math.max(0, ((ms(day) - ms(a)) / (ms(b) - ms(a))) * 100));

/** One axis for a whole list, so the bars compare: four years back, ten ahead. */
export const listAxis = (today: string): Axis => {
  const year = Number(today.slice(0, 4));
  return [`${year - 4}-01-01`, `${year + 10}-01-01`];
};

/** The axis of one grave: whole decades around every day of the drawing. */
export function graveAxis(days: (string | null | undefined)[], today: string): Axis {
  const years = [...days, today].filter((d): d is string => !!d).map((d) => Number(d.slice(0, 4)));
  return [`${Math.floor(Math.min(...years) / 10) * 10}-01-01`, `${(Math.floor(Math.max(...years) / 10) + 1) * 10}-01-01`];
}

/** Years written under the axis: every second one after the first, or every decade on a long axis; none where "today" stands. */
export function ticks(axis: Axis, today: string): { year: number; x: number }[] {
  const [first, last] = axis.map((d) => Number(d.slice(0, 4))) as [number, number];
  const step = last - first > 20 ? 10 : 2;
  const now = at(today, axis);
  const out: { year: number; x: number }[] = [];
  for (let year = step === 2 ? first + 2 : first; year < last; year += step) {
    const x = at(`${year}-01-01`, axis);
    if (Math.abs(x - now) >= 8) out.push({ year, x });
  }
  return out;
}

/**
 * The bars of a computed state (rows and lists; the grave page draws one bar per burial itself). An unclear grave is dashed
 * over the whole width on both sides, so an unknown date never looks like an end; permanent rest runs out of the axis.
 */
export function statusBars(s: GraveStatus, from: { right?: string | null; rest?: string | null } = {}): { over: Bar[]; under: Bar[] } {
  if (s.state === 'unclear') return { over: [{ kind: 'unknown', from: null, to: null }], under: [{ kind: 'unknown', from: null, to: null }] };
  const over: Bar[] = s.rightUntil ? [{ kind: 'right', from: from.right ?? null, to: s.rightUntil }] : [];
  if (s.state === 'gap') over.push({ kind: 'gap', from: s.rightUntil, to: s.restUntil });
  return { over, under: s.permanentRest || s.restUntil ? [{ kind: 'rest', from: from.rest ?? null, to: s.permanentRest ? null : s.restUntil }] : [] };
}

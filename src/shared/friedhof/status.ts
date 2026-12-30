import { z } from 'zod';
import { addDays } from '../dates.ts';
import { clearableFrom } from './clocks.ts';
import { PERMANENT_REST, type ClosedReason, type PermanentRest } from './common.ts';

/** The state of a grave is computed from facts, never typed (design §3.5). First match wins; unclear beats free. */
export const GRAVE_STATES = ['blocked', 'permanent', 'unclear', 'gap', 'expired', 'ending', 'running', 'reserved', 'closed', 'free'] as const;
export type GraveState = (typeof GRAVE_STATES)[number];
/** Why the grave is in this state; `rest`, `right`, `right_closed`: which of the clocks ends last. */
export const STATE_REASONS = ['blocked', 'permanent', 'rest_unknown', 'right_missing', 'right_end_unknown', 'occupancy', 'right_before_rest', 'rest', 'right', 'right_closed', 'person_only', 'reserved', 'closed', 'nothing'] as const;
export type StateReason = (typeof STATE_REASONS)[number];

export const graveStatus = z.object({
  state: z.enum(GRAVE_STATES),
  reason: z.enum(STATE_REASONS),
  /** Later end of the two clocks: the last protected day. */
  over: z.string().nullable(),
  rightUntil: z.string().nullable(),
  restUntil: z.string().nullable(),
  permanentRest: z.enum(PERMANENT_REST).nullable(),
  /** Text of the block or the reservation. */
  note: z.string().nullable(),
  /** Expired graves only: since when the end is announced as the statute asks, and the first day of a clearing. */
  announcedOn: z.string().nullable(),
  clearableFrom: z.string().nullable(),
});
export type GraveStatus = z.infer<typeof graveStatus>;

/** Column names of the view `grave_facts`; the import preview fills the same shape from a file. */
export interface StateFacts {
  has_right: boolean;
  permanent_rest: PermanentRest | null;
  blocked_reason: string | null;
  reserved_note: string | null;
  occupancy_known: boolean;
  closed_on: string | null;
  resting: number;
  rest_until: string | null;
  rest_unknown: boolean;
  right_id: string | null;
  ends_on: string | null;
  last_right_closed_on: string | null;
  last_right_closed_reason: ClosedReason | null;
  announced_on: string | null;
}
export interface StateRules { notice_months: number | null; clearing_months: number | null }

/** The end of the clock of the living: the open right, or the day it was closed since the last clearing. */
const rightEnd = (f: StateFacts) => (f.right_id === null ? f.last_right_closed_on : f.ends_on);

/** Same value as `grave_facts.over_on`. */
export function overOn(f: StateFacts): string | null {
  const right = rightEnd(f);
  return f.rest_until && right ? (f.rest_until > right ? f.rest_until : right) : (f.rest_until ?? right);
}

function unclear(f: StateFacts): StateReason | null {
  if (f.rest_unknown) return 'rest_unknown';
  if (f.has_right && f.right_id !== null && f.ends_on === null) return 'right_end_unknown';
  if (f.has_right && f.resting > 0 && f.right_id === null && f.last_right_closed_on === null) return 'right_missing';
  return f.resting === 0 && f.right_id === null && !f.occupancy_known ? 'occupancy' : null;
}

export function statusOf(f: StateFacts, today: string, rules: StateRules): GraveStatus {
  const over = overOn(f);
  const rightUntil = f.right_id !== null ? f.ends_on : null;
  const base = { over, rightUntil, restUntil: f.rest_until, permanentRest: f.permanent_rest, note: null, announcedOn: null, clearableFrom: null };
  if (f.blocked_reason !== null) return { ...base, state: 'blocked', reason: 'blocked', note: f.blocked_reason };
  if (f.permanent_rest !== null) return { ...base, state: 'permanent', reason: 'permanent' };
  const why = unclear(f);
  if (why) return { ...base, state: 'unclear', reason: why };
  if (f.has_right && rightUntil && f.rest_until && f.rest_until >= today && addDays(rightUntil, 1) < f.rest_until) return { ...base, state: 'gap', reason: 'right_before_rest' };
  if (f.resting > 0 || f.right_id !== null) {
    const reason = over === null ? 'person_only' : over === f.rest_until ? 'rest' : f.right_id === null ? 'right_closed' : 'right';
    if (over !== null && over < today) {
      const waived = f.right_id === null && f.last_right_closed_reason === 'waived';
      return { ...base, state: 'expired', reason, announcedOn: f.announced_on, clearableFrom: f.occupancy_known ? clearableFrom({ over, announcedOn: f.announced_on, waived }, rules) : null };
    }
    return { ...base, state: over !== null && Number(over.slice(0, 4)) <= Number(today.slice(0, 4)) + 1 ? 'ending' : 'running', reason };
  }
  if (f.reserved_note !== null) return { ...base, state: 'reserved', reason: 'reserved', note: f.reserved_note };
  if (f.closed_on !== null && f.closed_on <= today) return { ...base, state: 'closed', reason: 'closed' };
  return { ...base, state: 'free', reason: 'nothing' };
}

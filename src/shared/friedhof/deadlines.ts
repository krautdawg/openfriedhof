import { z } from 'zod';
import { graveRef, type AnnounceBy, type Frame } from './common.ts';
import { date } from '../persons.ts';
import { graveStatus } from './status.ts';

/** Computed on every read, never stored, no dismiss button (design §3.6). */
export const DEADLINE_KINDS = ['gap', 'register', 'announce', 'letter', 'clear', 'reserved', 'unclear', 'address', 'successor', 'claim', 'payment', 'refund', 'check', 'defect', 'restrict'] as const;
export type DeadlineKind = (typeof DEADLINE_KINDS)[number];
/** Kinds only for readers with fees:read, and those with checks:read. */
export const FEE_DEADLINES: readonly DeadlineKind[] = ['claim', 'payment', 'refund'];
export const CHECK_DEADLINES: readonly DeadlineKind[] = ['check', 'defect'];
/** Where the next action happens in the app. */
export const DEADLINE_ACTIONS = ['extend', 'register', 'release', 'announce', 'public_notice', 'clear', 'complete', 'find_address', 'transfer', 'notice', 'payment', 'check', 'restrict'] as const;

export const deadline = z.object({
  /** Stable for the list: kind and the id of the thing. */
  key: z.string(), kind: z.enum(DEADLINE_KINDS), grave: graveRef, cemeteryId: z.uuid(),
  /** State of the grave, for the drawing beside the row. */
  status: graveStatus,
  /** Null: no date, but open. A `gap` is due today. */
  due: z.string().nullable(), overdue: z.boolean(), action: z.enum(DEADLINE_ACTIONS),
  /** Values of the sentence (dates, kinds still missing); no names. */
  values: z.record(z.string(), z.string()),
  /** Burial, notice, claim or marker the row is about. */
  refId: z.uuid().nullable(),
});
export type Deadline = z.infer<typeof deadline>;
export const deadlineQuery = z.object({ kind: z.enum(DEADLINE_KINDS).optional(), cemeteryId: z.uuid().optional(), until: date.optional() });
export const deadlineList = z.object({ items: z.array(deadline) });

export type Announcement = 'letter' | 'sign' | 'public_notice';
/** What the statute still asks for before the end counts as announced; empty exactly when `grave_facts.announced_on` is set. */
export function missingAnnouncements(by: AnnounceBy | null, done: ReadonlySet<Announcement>): Announcement[] {
  const lack = (...kinds: Announcement[]) => kinds.filter((k) => !done.has(k));
  const oneOf = (...kinds: Announcement[]) => (lack(...kinds).length < kinds.length ? [] : kinds);
  switch (by) {
    case 'any': return oneOf('letter', 'sign', 'public_notice');
    case 'public_or_sign': return oneOf('sign', 'public_notice');
    case 'public_and_sign': return lack('sign', 'public_notice');
    // A public notice stands in for a letter that cannot be sent.
    case 'letter_and_sign': return done.has('public_notice') ? lack('sign') : lack('letter', 'sign');
    case null: return [];
  }
}
/** EKBO and EKM § 25 (1) sentence 3: besides sign or public notice, a holder who can be reached is told in person. It never blocks a clearing. */
export const asksForLetter = (f: { frame: Frame; has_right: boolean; right_id: string | null; holder_person_id: string | null }) => f.frame !== 'none' && f.has_right && f.right_id !== null && f.holder_person_id !== null;
/** Whether one of the kinds is enough or all are needed. */
export const oneIsEnough = (by: AnnounceBy | null) => by === 'any' || by === 'public_or_sign';

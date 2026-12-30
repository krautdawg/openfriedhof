import { z } from 'zod';
import { ANNOUNCE_BY, CLOSED_REASONS, personRef, RIGHT_EVENTS, STEP_KINDS } from './common.ts';
import { extension, proposedLine } from './plan.ts';
import { date } from '../persons.ts';

const reason = z.string().trim().min(3).max(500);
const hash = z.string().regex(/^[0-9a-f]{64}$/);

export const rightEvent = z.object({
  id: z.uuid(), kind: z.enum(RIGHT_EVENTS), happenedOn: z.string(), oldEndsOn: z.string().nullable(), newEndsOn: z.string().nullable(), oldHolder: personRef.nullable(), newHolder: personRef.nullable(),
  burialId: z.uuid().nullable(), calculation: z.unknown(), reason: z.string().nullable(), createdAt: z.string(),
  /** Who wrote it down; null after an import or once the account is gone. */
  createdBy: z.string().nullable(),
});
/** Names of holder and successor only with persons:read; null also stands for unknown, `holderKnown` tells the two apart. */
export const right = z.object({
  id: z.uuid(), graveId: z.uuid(), holder: personRef.nullable(), holderKnown: z.boolean(), successor: personRef.nullable(), successorAgreedOn: z.string().nullable(), addressUnknownSince: z.string().nullable(), holderDiedOn: z.string().nullable(), holderNote: z.string().nullable(),
  startsOn: z.string().nullable(), endsOn: z.string().nullable(), endsText: z.string().nullable(), closedOn: z.string().nullable(), closedReason: z.enum(CLOSED_REASONS).nullable(), events: z.array(rightEvent),
});
export type Right = z.infer<typeof right>;
export const rightInput = z.object({ holderPersonId: z.uuid(), startsOn: date }).strict();

/** 0 = only as far as the rest period needs. */
const years = z.number().int().min(0).max(99);
export const extensionQuery = z.object({ years: z.coerce.number().pipe(years) });
/** `lines` null without fees:read. `beyond40Years`: EKBO and EKM § 24 (4), no claim to an extension beyond forty years; a hint, not a rule. */
export const extensionPreview = z.object({ rightId: z.uuid(), endsOn: z.string(), extension, tariffId: z.uuid().nullable(), lines: z.array(proposedLine).nullable(), minYears: z.number().nullable(), maxYears: z.number().nullable(), beyond40Years: z.boolean(), expected: z.string() });
export type ExtensionPreview = z.infer<typeof extensionPreview>;
export const extendInput = z.object({ years, expected: hash }).strict();
export const transferInput = z.object({ personId: z.uuid(), consentOn: date, reason }).strict();
export const successorInput = z.object({ personId: z.uuid().nullable(), agreedOn: date.nullable().default(null) }).strict();
export const correctRightInput = z.object({ reason, startsOn: date.nullable().optional(), endsOn: date.nullable().optional(), holderPersonId: z.uuid().nullable().optional() }).strict()
  .refine((b) => b.startsOn !== undefined || b.endsOn !== undefined || b.holderPersonId !== undefined, 'Bitte mindestens eine Angabe berichtigen.');
/** `restRunsOn`: the person confirms a waiver although the rest period still runs. */
export const closeInput = z.object({ closedOn: date, kind: z.enum(['waived', 'lapsed', 'vacated']), reason, restRunsOn: z.boolean().default(false) }).strict();
export const holderInfo = z.object({ personId: z.uuid(), addressUnknownSince: z.string().nullable(), diedOn: z.string().nullable(), note: z.string().nullable() });
export const holderInfoInput = z.object({ addressUnknownSince: date.nullable(), diedOn: date.nullable(), note: z.string().trim().max(1000).transform((v) => v || null).nullable() }).strict();

// ---- Steps, letters, clearing
export const graveStep = z.object({
  id: z.uuid(), kind: z.enum(STEP_KINDS), doneOn: z.string(), text: z.string().nullable(), person: personRef.nullable(), aboutEnd: z.string().nullable(), createdAt: z.string(), createdBy: z.string().nullable(),
  files: z.array(z.object({ id: z.uuid(), name: z.string(), mimeType: z.string() })),
});
export type GraveStep = z.infer<typeof graveStep>;
export const stepInput = z.object({ kind: z.enum(STEP_KINDS).exclude(['cleared']), doneOn: date, text: z.string().trim().max(4000).transform((v) => v || null).nullable().default(null), personId: z.uuid().nullable().default(null) }).strict();
export const LETTER_KINDS = ['right_ending', 'removal_request', 'public_notice'] as const;
export const letterInput = z.object({ kind: z.enum(LETTER_KINDS), doneOn: date }).strict();
export const letterQuery = z.object({ kind: z.enum(LETTER_KINDS) });

/** The checks of a clearing: each is a refusal of the database, only `letter` (church law) and `other_draft` warn. `nothing` appears when there is nothing to clear. */
export const CLEARING_CHECKS = ['nothing', 'permanent', 'blocked', 'rules', 'unclear', 'rest', 'right', 'waiting', 'announced', 'letter', 'notice', 'other_draft'] as const;
export const clearing = z.object({
  checks: z.array(z.object({ id: z.enum(CLEARING_CHECKS), result: z.enum(['ok', 'warning', 'missing']), until: z.string().nullable() })),
  /** First possible day; null while something without a date is missing. */
  earliest: z.string().nullable(),
  /** Announcement kinds the statute still asks for. */
  missing: z.array(z.enum(['letter', 'sign', 'public_notice'])),
  /** With `any` and `public_or_sign` one of `missing` is enough. */
  announceBy: z.enum(ANNOUNCE_BY).nullable(),
  expected: z.string(),
});
export type Clearing = z.infer<typeof clearing>;
export const clearInput = z.object({ doneOn: date, expected: hash }).strict();

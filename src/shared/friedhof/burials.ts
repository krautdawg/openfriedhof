import { z } from 'zod';
import { BURIAL_KINDS, BURIAL_STATUSES, burialException, burialExceptionInput, checklistItem, cursorPage, graveRef, personRef, PROOF_KINDS, SEXES } from './common.ts';
import { burialPlan } from './plan.ts';
import { date } from '../persons.ts';

const text = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable();
const time = z.iso.time({ precision: -1, error: 'Bitte eine Uhrzeit im Format HH:MM angeben.' });
const moment = z.iso.datetime({ offset: true, error: 'Bitte Tag und Uhrzeit angeben.' });

/** Everything a draft may hold. Nothing is required before the entry in the register; `plan.checks` says what is missing. */
const draftFields = {
  graveId: z.uuid().nullable(), placeNo: z.number().int().min(1).max(40).nullable(), kind: z.enum(BURIAL_KINDS).nullable(),
  lastName: text(120), firstNames: text(160), birthName: text(120), sex: z.enum(SEXES).nullable(), birthDate: date.nullable(), birthText: text(40), birthPlace: text(120), diedOn: date.nullable(), diedText: text(40), deathPlace: text(120), lastAddress: text(300),
  religion: text(80), infectious: z.boolean().nullable(),
  deathAt: moment.nullable(), establishedAt: moment.nullable(), crematedOn: date.nullable(), buriedOn: date.nullable(), buriedTime: time.nullable(), firstBuriedOn: date.nullable(),
  proofKind: z.enum(PROOF_KINDS).nullable(), proofShownOn: date.nullable(), proofSeenBy: text(120), registryOffice: text(160), registryNumber: text(60),
  exceptions: z.array(burialExceptionInput).max(5),
  clientPersonId: z.uuid().nullable(), clientRelation: text(80), undertakerPersonId: z.uuid().nullable(), holderPersonId: z.uuid().nullable(), holderConsentOn: date.nullable(), announcedOn: date.nullable(), note: text(4000),
};
export const burialPatch = z.object(draftFields).partial().strict();
export const burialInput = burialPatch.extend({ cemeteryId: z.uuid() });
export type BurialInput = z.input<typeof burialInput>;

export const burialQuery = cursorPage.extend({ cemeteryId: z.uuid().optional(), status: z.enum(BURIAL_STATUSES).optional(), from: date.optional(), to: date.optional(), q: z.string().trim().max(120).optional() });
export const burialRow = z.object({
  id: z.uuid(), status: z.enum(BURIAL_STATUSES), cemeteryId: z.uuid(), grave: graveRef.nullable(), placeNo: z.number().nullable(), name: z.string().nullable(), kind: z.enum(BURIAL_KINDS).nullable(),
  buriedOn: z.string().nullable(), buriedText: z.string().nullable(), registerNo: z.string().nullable(), restUntil: z.string().nullable(), viaAgent: z.boolean(), removedOn: z.string().nullable(),
});
export type BurialRow = z.infer<typeof burialRow>;
export const burialList = z.object({ items: z.array(burialRow), nextCursor: z.string().nullable() });

export const correction = z.object({ id: z.uuid(), reason: z.string(), changed: z.record(z.string(), z.tuple([z.unknown(), z.unknown()])), createdAt: z.string(), createdBy: z.string().nullable() });
/** `hidden` names the fields this reader does not get, or that this operator does not record; they are null in the answer. `corrections` name fields as this answer does; a grave stands there with its number. */
export const burial = burialRow.extend({
  origin: z.enum(['app', 'import']), legacyNo: z.string().nullable(),
  lastName: z.string().nullable(), firstNames: z.string().nullable(), birthName: z.string().nullable(), sex: z.enum(SEXES).nullable(), birthDate: z.string().nullable(), birthText: z.string().nullable(), birthPlace: z.string().nullable(), diedOn: z.string().nullable(), diedText: z.string().nullable(), deathPlace: z.string().nullable(), lastAddress: z.string().nullable(),
  religion: z.string().nullable(), infectious: z.boolean().nullable(),
  deathAt: z.string().nullable(), establishedAt: z.string().nullable(), crematedOn: z.string().nullable(), buriedTime: z.string().nullable(), firstBuriedOn: z.string().nullable(), restYears: z.number().nullable(), restSource: z.string().nullable(),
  proofKind: z.enum(PROOF_KINDS).nullable(), proofShownOn: z.string().nullable(), proofSeenBy: z.string().nullable(), registryOffice: z.string().nullable(), registryNumber: z.string().nullable(),
  exceptions: z.array(burialException), checklist: z.array(checklistItem),
  client: personRef.nullable(), clientRelation: z.string().nullable(), undertaker: personRef.nullable(), holder: personRef.nullable(), holderConsentOn: z.string().nullable(), announcedOn: z.string().nullable(), note: z.string().nullable(),
  registeredAt: z.string().nullable(), movedFromId: z.uuid().nullable(), removedTo: z.string().nullable(), removalAuthority: z.string().nullable(), removalReference: z.string().nullable(), removalDecidedOn: z.string().nullable(), clearedOn: z.string().nullable(),
  updatedAt: z.string(), hidden: z.array(z.string()), corrections: z.array(correction),
  /** Only for a draft. */
  plan: burialPlan.nullable(),
});
export type Burial = z.infer<typeof burial>;

/** `expected` = hash of the plan on the screen. `occupancyConfirmed`: every person lying in the grave is recorded. */
export const registerInput = z.object({ expected: z.string().regex(/^[0-9a-f]{64}$/), occupancyConfirmed: z.boolean().default(false), withoutDecision: z.boolean().default(false) }).strict();
export const registerResult = z.object({ burial, rightId: z.uuid().nullable(), claims: z.number() });

/** A registered entry changes only with a reason. The case (client, undertaker, holder) and the checks are not part of the register. */
/** `left` of the refusal `grave-left-behind`: what the registration did at the grave an entry is moved away from. `claims` is null without fees:read. */
export interface LeftBehind { graveId: string; right: { kind: 'granted' | 'extended' | 'transferred'; endsOn: string | null }[]; claims: { id: string; text: string; amountCents: number | null; open: boolean }[] | null }
export const correctInput = z.object({
  reason: z.string().trim().min(3).max(500),
  /** Asked for when the entry moves to another grave and left open claims at the old one. */
  openClaims: z.enum(['keep', 'drop']).optional(),
  changes: burialPatch.omit({ exceptions: true, clientPersonId: true, clientRelation: true, undertakerPersonId: true, holderPersonId: true, holderConsentOn: true, note: true })
    .extend({ restYears: z.number().int().min(0).max(99).optional(), restUntil: date.nullable().optional(), restSource: z.string().trim().min(3).max(300).optional() }).strict()
    .refine((c) => Object.keys(c).length > 0, 'Bitte mindestens eine Angabe berichtigen.'),
}).strict();
const removal = { removedOn: date, authority: z.string().trim().min(2).max(200), reference: z.string().trim().min(1).max(100), decidedOn: date };
export const moveInput = z.union([
  z.object({ ...removal, graveId: z.uuid(), placeNo: z.number().int().min(1).max(40) }).strict(),
  z.object({ ...removal, destination: z.string().trim().min(3).max(300) }).strict(),
]);
export const moveResult = z.object({ from: burial, to: burial.nullable() });
export const checklistInput = z.object({ items: z.array(checklistItem).max(40) }).strict();
export const registerQuery = z.object({ from: date.optional(), to: date.optional() });
/** One grave instead of the whole cemetery. */
export const directoryQuery = z.object({ graveId: z.uuid().optional() });

/** "412", or "2026/7" where the numbers start again each year; null before the entry and on imported rows. */
export const registerNumber = (year: number | null, no: number | null) => (no === null ? null : year ? `${year}/${no}` : String(no));

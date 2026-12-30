import { z } from 'zod';
import { BURIAL_KINDS, cursorPage, GRAVE_FILE_PURPOSES, PERMANENT_REST, personRef } from './common.ts';
import { GRAVE_STATES, graveStatus } from './status.ts';
import { date } from '../persons.ts';

const short = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable();

// ---- Cemeteries and sections
const cemeteryFields = {
  name: z.string().trim().min(2).max(160), street: short(160), postalCode: short(10), city: short(120), statuteId: z.uuid(),
  registerYearly: z.boolean(), registerFirst: z.number().int().min(1).max(1_000_000),
};
export const cemeteryInput = z.object({ ...cemeteryFields, street: cemeteryFields.street.default(null), postalCode: cemeteryFields.postalCode.default(null), city: cemeteryFields.city.default(null), registerYearly: z.boolean().default(false), registerFirst: cemeteryFields.registerFirst.default(1) }).strict();
export const cemeteryPatch = z.object({ ...cemeteryFields, closedOn: date.nullable() }).partial().strict();
export const section = z.object({ id: z.uuid(), name: z.string(), closedOn: z.string().nullable(), graves: z.number() });
export const sectionInput = z.object({ name: z.string().trim().min(1).max(80) }).strict();
export const sectionPatch = z.object({ name: z.string().trim().min(1).max(80), closedOn: date.nullable() }).partial().strict();
export const cemetery = z.object({
  id: z.uuid(), name: z.string(), street: z.string().nullable(), postalCode: z.string().nullable(), city: z.string().nullable(), statuteId: z.uuid(), statuteName: z.string(),
  registerYearly: z.boolean(), registerFirst: z.number(), closedOn: z.string().nullable(), updatedAt: z.string(),
  graves: z.number(), states: z.partialRecord(z.enum(GRAVE_STATES), z.number()),
});
export type Cemetery = z.infer<typeof cemetery>;
export const cemeteryDetail = cemetery.extend({
  sections: z.array(section), planFileId: z.uuid().nullable(),
  /** Numbering is fixed once the first register number is given, the statute once there is a grave. */
  registerLocked: z.boolean(), statuteLocked: z.boolean(),
});

// ---- Graves
export const graveQuery = cursorPage.extend({ q: z.string().trim().max(120).optional(), cemeteryId: z.uuid().optional(), sectionId: z.uuid().optional(), state: z.enum(GRAVE_STATES).optional() });
const number = z.string().trim().min(1).max(60);
const places = z.number().int().min(1).max(40);
export const graveInput = z.object({ cemeteryId: z.uuid(), number, typeId: z.uuid(), places: places.optional(), sectionId: z.uuid().nullable().default(null), occupancyKnown: z.boolean().default(false) }).strict();
export const gravePatch = z.object({
  number, typeId: z.uuid(), places, sectionId: z.uuid().nullable(), blockedReason: z.string().trim().min(3).max(300).nullable(),
  /** A reservation has both, the reason and its last day. */
  reservedNote: z.string().trim().min(3).max(300).nullable(), reservedUntil: date.nullable(),
  permanentRest: z.enum(PERMANENT_REST).nullable(), occupancyKnown: z.boolean(), note: short(4000),
}).partial().strict();
/** The number after this one: the last group of digits counts on and keeps its zeros, A/01/09 gives A/01/10. Null without digits. */
export function nextNumber(number: string): string | null {
  const m = /^(.*?)(\d+)(\D*)$/.exec(number.trim());
  return m && `${m[1]}${String(BigInt(m[2]!) + 1n).padStart(m[2]!.length, '0')}${m[3]}`;
}
/** A day as someone copies it from a card: 14.05.2031 is a day, everything else (1989, "Mai 20??", 31.02.2020) stays the text it is. Nothing is guessed. */
export function readDay(written: string): { day: string | null; text: string | null } {
  const text = written.trim();
  const m = /^(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})$/.exec(text);
  const day = m && `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  return day && date.safeParse(day).success ? { day, text: null } : { day: null, text: text || null };
}
const asWritten = short(40);
/** A paper card: four fields are enough; what the card does not say stays unknown. */
export const graveCardInput = z.object({
  cemeteryId: z.uuid(), number, typeId: z.uuid(), places: places.optional(), sectionId: z.uuid().nullable().default(null), occupancyKnown: z.boolean().default(false),
  holderName: short(200).default(null), holderAddress: short(300).default(null), rightEndsOn: date.nullable().default(null), rightEndsText: asWritten.default(null),
  burials: z.array(z.object({ lastName: z.string().trim().min(1).max(120), firstNames: short(160).default(null), kind: z.enum(BURIAL_KINDS).nullable().default(null), buriedOn: date.nullable().default(null), buriedText: asWritten.default(null), placeNo: places.nullable().default(null) })).max(20).default([]),
}).strict();
export const graveRow = z.object({
  id: z.uuid(), number: z.string(), formerNumbers: z.array(z.string()), cemeteryId: z.uuid(), cemeteryName: z.string(), sectionId: z.uuid().nullable(), sectionName: z.string().nullable(), typeId: z.uuid(), typeName: z.string(), places: z.number(),
  status: graveStatus,
  /** Where the bars of the drawing begin: start of the open right, first burial day of those who rest here; null = unknown. */
  rightFrom: z.string().nullable(), restFrom: z.string().nullable(),
  /** Those who rest here; empty for restricted entries unless an admin reads. */
  deceased: z.array(z.string()),
  /** Null without persons:read. */
  holder: personRef.nullable(),
  /** A draft names this grave; `on` is the earliest planned day. The state does not change, but the grave is not on offer. */
  plannedBurial: z.object({ on: z.string().nullable() }).nullable(),
});
export type GraveRow = z.infer<typeof graveRow>;
export const graveList = z.object({ items: z.array(graveRow), nextCursor: z.string().nullable(), total: z.number() });
export const graveBurial = z.object({
  id: z.uuid(), status: z.enum(['draft', 'registered']), origin: z.enum(['app', 'import']), name: z.string().nullable(), kind: z.enum(BURIAL_KINDS).nullable(), placeNo: z.number().nullable(), buriedOn: z.string().nullable(), buriedText: z.string().nullable(),
  restUntil: z.string().nullable(), registerNo: z.string().nullable(), removedOn: z.string().nullable(), clearedOn: z.string().nullable(),
});
export type GraveBurial = z.infer<typeof graveBurial>;
export const graveDetail = graveRow.extend({
  hasRight: z.boolean(), anonymous: z.boolean(), occupancyKnown: z.boolean(), permanentRest: z.enum(PERMANENT_REST).nullable(), blockedReason: z.string().nullable(), reservedNote: z.string().nullable(), reservedUntil: z.string().nullable(), note: z.string().nullable(),
  rightId: z.uuid().nullable(), successor: personRef.nullable(), addressUnknownSince: z.string().nullable(), burials: z.array(graveBurial), updatedAt: z.string(),
  /** Only a grave that nothing hangs on can be deleted. */
  deletable: z.boolean(),
});
export type GraveDetail = z.infer<typeof graveDetail>;

// ---- Files and photos
export const graveFile = z.object({ id: z.uuid(), purpose: z.enum(GRAVE_FILE_PURPOSES), name: z.string(), mimeType: z.string(), sizeBytes: z.number(), burialId: z.uuid().nullable(), stepId: z.uuid().nullable(), createdAt: z.string() });
export const graveFileQuery = z.object({ burialId: z.uuid().optional(), stepId: z.uuid().optional() });

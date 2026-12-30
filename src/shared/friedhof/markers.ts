import { z } from 'zod';
import { CHECK_RESULTS, graveRef } from './common.ts';
import { date } from '../persons.ts';

const text = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable();
const fields = { description: z.string().trim().min(2).max(300), heightCm: z.number().int().min(1).max(1000).nullable(), permitOn: date.nullable(), permitReference: text(100), originProof: text(300) };
export const markerInput = z.object({ ...fields, heightCm: fields.heightCm.default(null), permitOn: fields.permitOn.default(null), permitReference: fields.permitReference.default(null), originProof: fields.originProof.default(null) }).strict();
export const markerPatch = z.object({ ...fields, removedOn: date.nullable() }).partial().strict();
export const markerCheck = z.object({ id: z.uuid(), checkedOn: z.string(), tester: z.string(), method: z.string(), result: z.enum(CHECK_RESULTS), finding: z.string().nullable(), action: z.string().nullable(), fixUntil: z.string().nullable(), hasPhoto: z.boolean() });
export type MarkerCheck = z.infer<typeof markerCheck>;
export const marker = z.object({
  id: z.uuid(), grave: graveRef, cemeteryId: z.uuid(), sectionName: z.string().nullable(), description: z.string(), heightCm: z.number().nullable(), permitOn: z.string().nullable(), permitReference: z.string().nullable(), originProof: z.string().nullable(), removedOn: z.string().nullable(),
  lastCheck: markerCheck.nullable(), dueOn: z.string().nullable(), updatedAt: z.string(),
});
export type Marker = z.infer<typeof marker>;
/** `due`: never checked, or due within 30 days. `graveId` also lists the stones that were taken away. */
export const markerQuery = z.object({ cemeteryId: z.uuid().optional(), graveId: z.uuid().optional(), due: z.stringbool().optional() });
export const markerPhoto = z.object({ fileId: z.uuid() });
export const markerCheckInput = z.object({ checkedOn: date, tester: z.string().trim().min(2).max(120), method: z.string().trim().min(2).max(200), result: z.enum(CHECK_RESULTS), finding: text(2000).default(null), action: text(500).default(null), fixUntil: date.nullable().default(null), fileId: z.uuid().nullable().default(null) }).strict()
  .superRefine((c, ctx) => {
    if (c.result !== 'ok' && !c.finding) ctx.addIssue({ code: 'custom', path: ['finding'], message: 'Bitte den Mangel beschreiben.' });
    if (c.result === 'danger' && !c.action) ctx.addIssue({ code: 'custom', path: ['action'], message: 'Bitte angeben, was sofort getan wurde.' });
  });

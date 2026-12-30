import { z } from 'zod';
import { BURIAL_CHECKS, EXTENSION_ENDS, EXTENSION_ROUNDS, TARIFF_PURPOSES, TARIFF_UNITS } from './common.ts';

/** What a burial would do, as the server computes it (src/server/friedhof/plan.ts); values only, the sentences come from the catalogs. */
export const extensionStep = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('gap'), from: z.string(), to: z.string(), years: z.number(), days: z.number() }),
  z.object({ kind: z.literal('counting_day') }),
  z.object({ kind: z.literal('round'), round: z.enum(EXTENSION_ROUNDS), months: z.number() }),
  z.object({ kind: z.literal('years'), years: z.number() }),
  z.object({ kind: z.literal('end'), rule: z.enum(EXTENSION_ENDS), newEnd: z.string() }),
]);
export const extension = z.object({ gap: z.object({ years: z.number(), days: z.number() }), months: z.number(), newEnd: z.string(), steps: z.array(extensionStep) });

export const feeStep = z.object({ cents: z.number(), unit: z.enum(TARIFF_UNITS), places: z.number(), months: z.number(), amount: z.number() });
export const proposedLine = z.object({
  purpose: z.enum(TARIFF_PURPOSES), tariffItemId: z.uuid().nullable(), text: z.string().nullable(), places: z.number(), months: z.number(),
  unitCents: z.number().nullable(), amountCents: z.number().nullable(), publicFee: z.boolean(), step: feeStep.nullable(),
});

export const CHECK_RESULTS_PLAN = ['ok', 'warning', 'needs-decision', 'missing'] as const;
export const burialCheck = z.object({ id: z.enum(BURIAL_CHECKS), result: z.enum(CHECK_RESULTS_PLAN), values: z.record(z.string(), z.union([z.string(), z.number()])) });
export type BurialCheck = z.infer<typeof burialCheck>;

export const burialPlan = z.object({
  rest: z.object({ from: z.string().nullable(), years: z.number().nullable(), until: z.string().nullable(), source: z.string().nullable() }),
  place: z.object({ no: z.number().nullable(), resting: z.number(), capacity: z.number() }),
  right: z.object({
    /** covered: long enough; extend: `extension` says how; first: a new right; none: this grave type has none. */
    action: z.enum(['covered', 'extend', 'first', 'none', 'open']),
    rightId: z.uuid().nullable(),
    endsOn: z.string().nullable(),
    newEnd: z.string().nullable(),
    /** The right passes to this person before anything else. */
    transferTo: z.uuid().nullable(),
    extension: extension.nullable(),
  }),
  aroseOn: z.string().nullable(),
  tariffId: z.uuid().nullable(),
  /** Null without fees:read. */
  lines: z.array(proposedLine).nullable(),
  checks: z.array(burialCheck),
  /** Send it back when registering: another hash means the calculation changed. */
  expected: z.string(),
});
export type BurialPlan = z.infer<typeof burialPlan>;

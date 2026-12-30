import { z } from 'zod';
import { REGIMES, REST_WORDS } from './common.ts';

export const friedhofSettings = z.object({
  regime: z.enum(REGIMES), authority: z.string().nullable(), restWord: z.enum(REST_WORDS), religionEnabled: z.boolean(), digestMail: z.boolean(),
  /** Since when agents and API keys may read graves and people; null = switched off. */
  agentsEnabledAt: z.string().nullable(),
  /** When the last weekly mail of the office went out; null = none yet. */
  lastDigestAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
});
export type FriedhofSettings = z.infer<typeof friedhofSettings>;
export const friedhofSettingsPatch = z.object({
  regime: z.enum(REGIMES), authority: z.string().trim().max(300).transform((v) => v || null).nullable(), restWord: z.enum(REST_WORDS), religionEnabled: z.boolean(), digestMail: z.boolean(),
}).partial().strict();
/** `understood`: the person has read which data an agent gets and who receives it. */
export const agentSwitch = z.object({ enabled: z.boolean(), understood: z.literal(true) });

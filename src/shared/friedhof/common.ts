import { z } from 'zod';
import { date } from '../persons.ts';

/** Value lists of the migrations 1000 to 1003, one source for tables, API schemas and labels. */
export const LANDS = ['BW', 'BY', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'TH'] as const;
export const FRAMES = ['none', 'ekbo', 'ekm'] as const;
export const REGIMES = ['open', 'gdpr', 'dsg_ekd', 'kdg'] as const;
export const REST_WORDS = ['Ruhezeit', 'Ruhefrist'] as const;
export const REST_END_RULES = ['same_day', 'day_before'] as const;
export const EXTENSION_ENDS = ['rest_end', 'full_years'] as const;
export const EXTENSION_ROUNDS = ['up', 'half_year', 'months'] as const;
export const ANNOUNCE_BY = ['any', 'public_or_sign', 'letter_and_sign', 'public_and_sign'] as const;
export const TIME_FROM = ['death', 'established'] as const;
export const BINDING = ['binding', 'target'] as const;
export const FEE_ARISES_ON = ['application', 'burial'] as const;
export const BURIAL_KINDS = ['coffin', 'urn'] as const;
export const BURIAL_STATUSES = ['draft', 'registered'] as const;
export const SEXES = ['female', 'male', 'diverse', 'none'] as const;
export const PROOF_KINDS = ['registered', 'deferred', 'permit', 'medical'] as const;
export const PERMANENT_REST = ['war_grave', 'religious', 'honorary'] as const;
export const RIGHT_EVENTS = ['granted', 'taken_over', 'extended', 'transferred', 'corrected', 'closed'] as const;
export const CLOSED_REASONS = ['cleared', 'waived', 'lapsed', 'vacated'] as const;
export const STEP_KINDS = ['letter', 'sign', 'public_notice', 'successor_search', 'removal_request', 'removed_items', 'stored_items', 'cleared', 'other'] as const;
export const TARIFF_PURPOSES = ['grant', 'extension', 'burial', 'use', 'marker', 'other'] as const;
export const TARIFF_UNITS = ['once', 'place', 'year', 'place_year'] as const;
export const NOTICE_STATUSES = ['draft', 'issued', 'cancelled'] as const;
export const TEXT_KEYS = ['remedy', 'notice_intro', 'right_ending', 'removal_request', 'public_notice', 'right_certificate', 'extension_certificate'] as const;
export const IMPORT_LAYOUTS = ['graves', 'burials'] as const;
export const IMPORT_STATUSES = ['preview', 'committed', 'undone'] as const;
export const CHECK_RESULTS = ['ok', 'defect', 'danger'] as const;
/** Files of a grave, a case or a cemetery; never served by /files. */
export const GRAVE_FILE_PURPOSES = ['plan', 'grave', 'letter', 'notice', 'check'] as const;

export type Land = (typeof LANDS)[number];
export type Frame = (typeof FRAMES)[number];
export type Regime = (typeof REGIMES)[number];
export type RestWord = (typeof REST_WORDS)[number];
export type RestEndRule = (typeof REST_END_RULES)[number];
export type ExtensionEnd = (typeof EXTENSION_ENDS)[number];
export type ExtensionRound = (typeof EXTENSION_ROUNDS)[number];
export type AnnounceBy = (typeof ANNOUNCE_BY)[number];
export type TimeFrom = (typeof TIME_FROM)[number];
export type Binding = (typeof BINDING)[number];
export type FeeArisesOn = (typeof FEE_ARISES_ON)[number];
export type BurialKind = (typeof BURIAL_KINDS)[number];
export type BurialStatus = (typeof BURIAL_STATUSES)[number];
export type Sex = (typeof SEXES)[number];
export type ProofKind = (typeof PROOF_KINDS)[number];
export type PermanentRest = (typeof PERMANENT_REST)[number];
export type RightEventKind = (typeof RIGHT_EVENTS)[number];
export type ClosedReason = (typeof CLOSED_REASONS)[number];
export type StepKind = (typeof STEP_KINDS)[number];
export type TariffPurpose = (typeof TARIFF_PURPOSES)[number];
export type TariffUnit = (typeof TARIFF_UNITS)[number];
export type NoticeStatus = (typeof NOTICE_STATUSES)[number];
export type TextKey = (typeof TEXT_KEYS)[number];
export type ImportLayout = (typeof IMPORT_LAYOUTS)[number];
export type ImportStatus = (typeof IMPORT_STATUSES)[number];
export type CheckResult = (typeof CHECK_RESULTS)[number];
export type GraveFilePurpose = (typeof GRAVE_FILE_PURPOSES)[number];

/** Where a rule of a statute comes from: a preset that was read (with paragraph, address, day) or the operator's own entry. */
export const sourceOf = z.object({ origin: z.enum(['preset', 'own']), cite: z.string().max(300).nullable(), url: z.string().max(500).nullable(), readOn: date.nullable() });
export type SourceOf = z.infer<typeof sourceOf>;

/** Checks before a burial (design §3.4). `place_occupied` is also the name the database looks for in `exceptions`. */
export const BURIAL_CHECKS = ['rules', 'deceased', 'announced', 'proof', 'day', 'place', 'place_occupied', 'old_positions', 'occupancy', 'kind_fits', 'closed', 'rest_rule', 'age', 'waiting_time', 'latest_day', 'ashes_period', 'registry_number', 'birth_date', 'birth_place', 'death_place', 'other_draft', 'right_end', 'holder', 'holder_consent', 'deceased_holder'] as const;
export type BurialCheckId = (typeof BURIAL_CHECKS)[number];
/** Only these can be decided by an authority; for the time limits a person may also register without a decision (D10). */
export const DECIDABLE_CHECKS = ['place_occupied', 'closed', 'waiting_time', 'latest_day', 'ashes_period'] as const satisfies readonly BurialCheckId[];
export const TIME_LIMIT_CHECKS = ['waiting_time', 'latest_day', 'ashes_period'] as const satisfies readonly BurialCheckId[];
/** A decision as someone enters it. */
export const burialExceptionInput = z.object({ check: z.enum(DECIDABLE_CHECKS), authority: z.string().trim().min(2).max(200), decidedOn: date, reference: z.string().trim().min(1).max(100), note: z.string().trim().max(500).nullable().default(null) });
/** As it is stored: `withoutDecision` is written at registration only. */
export const burialException = z.object({ check: z.enum(DECIDABLE_CHECKS), authority: z.string().nullable(), decidedOn: date.nullable(), reference: z.string().nullable(), note: z.string().nullable(), withoutDecision: z.boolean().optional() });
export type BurialException = z.infer<typeof burialException>;

export const checklistItem = z.object({ text: z.string().trim().min(1).max(200), doneOn: date.nullable() });
export type ChecklistItem = z.infer<typeof checklistItem>;

export const importProblem = z.object({ level: z.enum(['error', 'warning']), column: z.string().nullable(), code: z.string(), text: z.string() });
export type ImportProblem = z.infer<typeof importProblem>;

export const cents = z.number().int().min(0).max(100_000_000);
export const idParam = z.object({ id: z.uuid() });
export const emptyBody = z.object({}).strict();
/** `?inline=true` shows a file in the browser instead of saving it. */
export const inlineQuery = z.object({ inline: z.stringbool().optional() });
/** Links in answers: a grave or a person by id and the words shown for it. */
export const graveRef = z.object({ id: z.uuid(), number: z.string() });
export const personRef = z.object({ id: z.uuid(), name: z.string() });
export type PersonRef = z.infer<typeof personRef>;
export const cursorPage = z.object({ cursor: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) });

import { z } from 'zod';
import { ANNOUNCE_BY, BINDING, BURIAL_KINDS, EXTENSION_ENDS, EXTENSION_ROUNDS, FEE_ARISES_ON, FRAMES, LANDS, REST_END_RULES, sourceOf, TIME_FROM, type Binding, type BurialKind, type Frame, type Land, type SourceOf, type TimeFrom } from './common.ts';
import { date } from '../persons.ts';

const months = (max: number) => z.number().int().min(0).max(max).nullable();
const years = z.number().int().min(1).max(30).nullable();
/** The rules of a statute, null = not entered yet. The database refuses a confirmation while a needed one is missing (`statute-incomplete`). */
export const statuteRules = z.object({
  restEndRule: z.enum(REST_END_RULES).nullable(),
  extensionEnd: z.enum(EXTENSION_ENDS).nullable(), extensionRound: z.enum(EXTENSION_ROUNDS).nullable(),
  extensionMinYears: z.number().int().min(1).max(99).nullable(), extensionMaxYears: z.number().int().min(1).max(99).nullable(),
  noticeMonths: months(60), announceBy: z.enum(ANNOUNCE_BY).nullable(), clearingMonths: months(60), successorMonths: z.number().int().min(1).max(120).nullable(), restrictMonths: months(120),
  waitHours: z.number().int().min(0).max(240).nullable(), waitFrom: z.enum(TIME_FROM).nullable(),
  latestValue: z.number().int().min(1).max(400).nullable(), latestUnit: z.enum(['hours', 'days']).nullable(), latestFrom: z.enum(TIME_FROM).nullable(), latestKind: z.enum(BINDING).nullable(), latestSkipsWeekend: z.boolean(),
  ashesValue: z.number().int().min(1).max(60).nullable(), ashesUnit: z.enum(['weeks', 'months']).nullable(), ashesKind: z.enum(BINDING).nullable(),
  feeArisesOn: z.enum(FEE_ARISES_ON).nullable(), paymentDays: z.number().int().min(0).max(365).nullable(), assessYears: years, collectYears: years, noticeKeepYears: z.number().int().min(1).max(99).nullable(),
  checklist: z.array(z.string().trim().min(1).max(200)).max(40),
});
export type StatuteRules = z.infer<typeof statuteRules>;
/** Without these the database refuses the confirmation (constraint `statute_incomplete`). */
export const NEEDED_RULES = ['restEndRule', 'extensionEnd', 'extensionRound', 'noticeMonths', 'announceBy', 'clearingMonths', 'successorMonths', 'restrictMonths', 'feeArisesOn', 'paymentDays', 'assessYears', 'collectYears', 'noticeKeepYears'] as const satisfies readonly (keyof StatuteRules)[];
/** Rules that only make sense together: all of a group or none (check constraints of the table). */
export const RULE_GROUPS = [['waitHours', 'waitFrom'], ['latestValue', 'latestUnit', 'latestFrom', 'latestKind'], ['ashesValue', 'ashesUnit', 'ashesKind']] as const satisfies readonly (readonly (keyof StatuteRules)[])[];

const presetRest = z.object({ kind: z.enum(BURIAL_KINDS), ageBelow: z.number().nullable(), years: z.number(), source: sourceOf });
/** Values of a Land or a church frame that were read, each with its source; a value that is not there has to be entered. */
export const statutePreset = z.object({
  key: z.string(), land: z.enum(LANDS).nullable(), frame: z.enum(FRAMES).nullable(), name: z.string(),
  rules: statuteRules.partial(), sources: z.record(z.string(), sourceOf), rest: z.array(presetRest),
  /** Remarks for the person who checks the values, e.g. an act that names no starting point. */
  notes: z.array(z.string()),
});
export type StatutePreset = z.infer<typeof statutePreset>;
/** Remarks by key; their words are in src/server/lang/catalog/friedhof/graves.ts as `graves.note.<key>`. */
export const NOTE_KEYS = ['copy', 'latest_from_open', 'latest_mortuary', 'holidays', 'no_rest_years', 'ashes_shorter', 'other_forms', 'no_ashes', 'no_wait', 'changed_st', 'frame_places', 'frame_letter', 'frame_40', 'ekbo_fees', 'ekm_rest', 'ekm_open'] as const;
export type NoteKey = (typeof NOTE_KEYS)[number];

interface Act { name: string; url: string }
const READ_ON = '2026-12-28';
const read = (act: Act, paragraph: string): SourceOf => ({ origin: 'preset', cite: `${paragraph} ${act.name}`, url: act.url, readOn: READ_ON });
/** The official portal did not answer; the values were read in this consolidated copy, and the citation says so. */
const copy = (name: string, asOf: string, file: string): Act => ({ name: `${name} (Abdruck bei aeternitas.de, Stand ${asOf})`, url: `https://www.aeternitas.de/fileadmin/user_upload/Bestattungsgesetze/${file}` });

interface LandLaw {
  wait?: [hours: number, from: TimeFrom, paragraph: string];
  latest?: [days: number, from: TimeFrom, kind: Binding, paragraph: string, skips?: 'weekend'];
  ashes?: [value: number, unit: 'weeks' | 'months', kind: Binding, paragraph: string];
  /** Minimum years; `children` = [age below, years], the same for coffin and urn. */
  rest?: { coffin: number; urn: number; children?: [ageBelow: number, years: number][]; paragraph: string };
  notes: NoteKey[];
}
type Preset = Omit<StatutePreset, 'notes'> & { notes: NoteKey[] };

function landPreset(land: Land, name: string, act: Act, l: LandLaw): Preset {
  const rules: Partial<StatuteRules> = {};
  const sources: Record<string, SourceOf> = {};
  const put = (values: Partial<StatuteRules>, paragraph: string) => {
    Object.assign(rules, values);
    for (const k of Object.keys(values)) sources[k] = read(act, paragraph);
  };
  if (l.wait) put({ waitHours: l.wait[0], waitFrom: l.wait[1] }, l.wait[2]);
  if (l.latest) put({ latestValue: l.latest[0], latestUnit: 'days', latestFrom: l.latest[1], latestKind: l.latest[2], latestSkipsWeekend: l.latest[4] === 'weekend' }, l.latest[3]);
  if (l.ashes) put({ ashesValue: l.ashes[0], ashesUnit: l.ashes[1], ashesKind: l.ashes[2] }, l.ashes[3]);
  const r = l.rest;
  const rest = r ? BURIAL_KINDS.flatMap((kind) => [[null, r[kind]] as const, ...(r.children ?? [])].map(([ageBelow, years]) => ({ kind, ageBelow, years, source: read(act, r.paragraph) }))) : [];
  return { key: land, land, frame: null, name, rules, sources, rest, notes: l.notes };
}

function framePreset(frame: Exclude<Frame, 'none'>, name: string, restParagraph: string, act: Act, parts: [source: SourceOf, values: Partial<StatuteRules>][], notes: NoteKey[]): Preset {
  return {
    key: frame, land: null, frame, name, notes,
    rules: Object.assign({}, ...parts.map(([, v]) => v)) as Partial<StatuteRules>,
    sources: Object.fromEntries(parts.flatMap(([source, v]) => Object.keys(v).map((k) => [k, source]))),
    rest: BURIAL_KINDS.map((kind) => ({ kind, ageBelow: null, years: 20, source: read(act, restParagraph) })),
  };
}

const EKBO: Act = { name: 'Friedhofsgesetz ev. der EKBO', url: 'https://friedhoefe.ekbo.de/fileadmin/sites/friedhoefe.ekbo.de/Kirchengesetz_vom_29.10.2016_mit_AEnderungen.pdf' };
const EKBO_FEES: Act = { name: 'Mustergebührenordnung der EKBO 2017', url: 'https://friedhoefe.ekbo.de/fileadmin/sites/friedhoefe.ekbo.de/Mustergebuehrenordnung_-_2017.pdf' };
const EKM: Act = { name: 'Friedhofsgesetz der EKM', url: 'https://www.kirchenrecht-ekm.de/pdf/47243.pdf' };

/** Eleven Länder and two church frames (design §3.1). Only values that were read; what is missing here has to be entered. */
export const PRESETS: Preset[] = [
  landPreset('BB', 'Brandenburg', { name: 'BbgBestG', url: 'https://bravors.brandenburg.de/gesetze/bbgbestg' }, {
    wait: [48, 'death', '§ 22 Abs. 1'], latest: [10, 'established', 'binding', '§ 19 Abs. 3'], rest: { coffin: 20, urn: 15, paragraph: '§ 32 Abs. 1' }, notes: ['no_ashes'],
  }),
  landPreset('NW', 'Nordrhein-Westfalen', { name: 'BestG NRW', url: 'https://recht.nrw.de/lrgv/gesetz/19022022-gesetz-ueber-das-friedhofs-und-bestattungswesen-bestattungsgesetz-bestg-nrw' }, {
    wait: [24, 'death', '§ 13 Abs. 2'], latest: [10, 'death', 'binding', '§ 13 Abs. 3'], ashes: [6, 'weeks', 'binding', '§ 13 Abs. 3'], notes: ['latest_from_open', 'no_rest_years'],
  }),
  landPreset('BY', 'Bayern', { name: 'BestV', url: 'https://www.gesetze-bayern.de/Content/Document/BayBestV/true' }, {
    wait: [48, 'death', '§ 18 Abs. 1'], latest: [8, 'established', 'binding', '§ 19 Abs. 1', 'weekend'], ashes: [3, 'months', 'binding', '§ 19 Abs. 4'], notes: ['holidays', 'no_rest_years'],
  }),
  landPreset('SN', 'Sachsen', { name: 'SächsBestG', url: 'https://www.revosax.sachsen.de/vorschrift/4526-Saechsisches-Bestattungsgesetz' }, {
    wait: [48, 'established', '§ 19 Abs. 1'], latest: [8, 'established', 'binding', '§ 19 Abs. 1', 'weekend'], ashes: [6, 'months', 'binding', '§ 19 Abs. 2'], rest: { coffin: 20, urn: 20, children: [[2, 10]], paragraph: '§ 6 Abs. 2' }, notes: ['holidays'],
  }),
  landPreset('NI', 'Niedersachsen', { name: 'BestattG', url: 'https://voris.wolterskluwer-online.de/browse/document/1844a478-3f1b-3638-a476-c36200712f7e' }, {
    wait: [48, 'death', '§ 9 Abs. 1'], latest: [8, 'death', 'target', '§ 9 Abs. 2'], ashes: [1, 'months', 'target', '§ 9 Abs. 2 Satz 4'], rest: { coffin: 20, urn: 20, paragraph: '§ 14' }, notes: [],
  }),
  landPreset('BW', 'Baden-Württemberg', copy('BestattG', '01.01.2024', 'Baden-Wuerttemberg/Bestattungsgesetz_Baden_Wuerttemberg.pdf'), {
    rest: { coffin: 15, urn: 15, children: [[2, 6], [10, 10]], paragraph: '§ 6 Abs. 1' }, notes: ['copy', 'latest_mortuary', 'no_wait', 'no_ashes'],
  }),
  landPreset('SL', 'Saarland', copy('BestattG', '01.02.2024', 'Saarland/Bestattungsgesetz_Saarland.pdf'), {
    wait: [48, 'death', '§ 29 Abs. 1'], latest: [10, 'death', 'binding', '§ 29 Abs. 2'], ashes: [3, 'months', 'binding', '§ 29 Abs. 3'], rest: { coffin: 15, urn: 15, paragraph: '§ 6 Abs. 2 und 3' }, notes: ['copy', 'ashes_shorter'],
  }),
  landPreset('SH', 'Schleswig-Holstein', copy('BestattG', '12.08.2026', 'Schleswig-Holstein/Bestattungsgesetz_Schleswig-Holstein_12.08.2026.pdf'), {
    wait: [48, 'death', '§ 16 Abs. 1'], latest: [9, 'death', 'target', '§ 16 Abs. 1'], ashes: [3, 'months', 'target', '§ 16 Abs. 3'], notes: ['copy', 'no_rest_years'],
  }),
  landPreset('ST', 'Sachsen-Anhalt', copy('BestattG LSA', '01.05.2026', 'Sachsen-Anhalt/Bestattungsgesetz_Sachsen-Anhalt.pdf'), {
    latest: [10, 'death', 'target', '§ 17 Abs. 2'], ashes: [6, 'months', 'binding', '§ 17 Abs. 4'], rest: { coffin: 15, urn: 15, children: [[10, 10]], paragraph: '§ 22 Abs. 2' }, notes: ['copy', 'changed_st', 'no_wait'],
  }),
  landPreset('TH', 'Thüringen', copy('ThürBestG', '01.01.2025', 'Thueringen/Bestattungsgesetz_Thueringen_01.01.2025.pdf'), {
    wait: [48, 'death', '§ 20 Abs. 1'], latest: [10, 'established', 'binding', '§ 17 Abs. 3'], ashes: [6, 'months', 'binding', '§ 17 Abs. 3'], rest: { coffin: 20, urn: 15, paragraph: '§ 31 Abs. 1' }, notes: ['copy'],
  }),
  landPreset('RP', 'Rheinland-Pfalz', { name: 'BestG', url: 'https://mwg.rlp.de/fileadmin/15/Abteilung_2_Gesundheit/Bestattungsgesetz/BestattG_RP_2025.pdf' }, {
    wait: [48, 'death', '§ 23 Abs. 1'], latest: [14, 'established', 'binding', '§ 23 Abs. 1'], ashes: [6, 'months', 'binding', '§ 23 Abs. 1'], rest: { coffin: 15, urn: 5, paragraph: '§ 6 Abs. 2' }, notes: ['other_forms'],
  }),
  framePreset('ekbo', 'Evangelische Kirche Berlin-Brandenburg-schlesische Oberlausitz (EKBO)', '§ 21 Abs. 3', EKBO, [
    [read(EKBO, '§ 24 Abs. 1'), { extensionEnd: 'rest_end' }],
    [read(EKBO_FEES, 'Nr. 1.8'), { extensionRound: 'months' }],
    [read(EKBO, '§ 24 Abs. 2'), { extensionMinYears: 1, extensionMaxYears: 10 }],
    [read(EKBO, '§ 25 Abs. 1'), { noticeMonths: 6, announceBy: 'public_or_sign' }],
    [read(EKBO, '§ 25 Abs. 6'), { clearingMonths: 3 }],
    [read(EKBO, '§ 25 Abs. 5'), { successorMonths: 12 }],
    [read(EKBO, '§ 11 Abs. 2'), { restrictMonths: 6 }],
    [read(EKBO, '§ 46 Abs. 1'), { feeArisesOn: 'application' }],
    [read(EKBO, '§ 47 Abs. 1'), { assessYears: 4 }],
    [read(EKBO, '§ 47 Abs. 2'), { collectYears: 5 }],
  ], ['frame_places', 'frame_letter', 'frame_40', 'ekbo_fees']),
  framePreset('ekm', 'Evangelische Kirche in Mitteldeutschland (EKM)', '§ 21 Abs. 3', EKM, [
    [read(EKM, '§ 24 Abs. 1'), { extensionEnd: 'rest_end' }],
    [read(EKM, '§ 24 Abs. 2'), { extensionMinYears: 1, extensionMaxYears: 10 }],
    [read(EKM, '§ 25 Abs. 1'), { noticeMonths: 6, announceBy: 'public_or_sign' }],
    [read(EKM, '§ 25 Abs. 5'), { successorMonths: 24 }],
    [read(EKM, '§ 46 Abs. 1'), { feeArisesOn: 'application' }],
    [read(EKM, '§ 47 Abs. 1'), { assessYears: 4 }],
    [read(EKM, '§ 47 Abs. 2'), { collectYears: 5 }],
  ], ['frame_places', 'frame_letter', 'frame_40', 'ekm_rest', 'ekm_open']),
];

/** The presets that apply to a Land and a church frame, the Land first; empty for a Land that was not read. */
export const presetsFor = <P extends Pick<StatutePreset, 'land' | 'frame'>>(all: readonly P[], land: Land, frame: Frame): P[] => all.filter((p) => p.land === land || (p.frame !== null && p.frame === frame));

/** What a new statute starts with. For the rest period the longest of Land and church counts, and both are named. */
export function startValues(land: Land, frame: Frame) {
  const parts = presetsFor(PRESETS, land, frame);
  const rest: { kind: BurialKind; ageBelow: number | null; years: number; source: string }[] = [];
  const sources: Record<string, SourceOf> = Object.assign({}, ...parts.map((p) => p.sources));
  for (const p of parts) if (p.rest[0]) sources[p.land ? 'restLand' : 'restFrame'] = p.rest[0].source;
  for (const kind of BURIAL_KINDS) {
    const of = parts.flatMap((p) => p.rest.filter((r) => r.kind === kind));
    const general = of.filter((r) => r.ageBelow === null);
    if (!general.length) continue;
    const years = Math.max(...general.map((r) => r.years));
    rest.push({ kind, ageBelow: null, years, source: general.map((r) => (general.length > 1 ? `${r.source.cite}: ${r.years} Jahre` : r.source.cite)).join('; ') });
    // A shorter period for children stands only where the church asks for no longer one.
    const floor = Math.max(0, ...parts.filter((p) => p.frame).flatMap((p) => p.rest.map((r) => r.years)));
    for (const r of of) if (r.ageBelow !== null && r.years >= floor) rest.push({ kind, ageBelow: r.ageBelow, years: r.years, source: r.source.cite! });
  }
  return { rules: Object.assign({}, ...parts.map((p) => p.rules)) as Partial<StatuteRules>, sources, rest };
}

/** A rest period or waiting time that is shorter than the law of the Land or the church allows, as far as the presets know it. */
export const belowMinimum = z.object({ ruleId: z.uuid().nullable(), what: z.enum(['rest', 'wait']), kind: z.enum(BURIAL_KINDS).nullable(), ageBelow: z.number().nullable(), value: z.number().nullable(), minimum: z.number(), cite: z.string() });
export type BelowMinimum = z.infer<typeof belowMinimum>;
export function belowMinimumOf(land: Land, frame: Frame, waitHours: number | null, rest: { id: string; kind: BurialKind; ageBelow: number | null; years: number }[]): BelowMinimum[] {
  const law = startValues(land, frame);
  const wait = law.rules.waitHours;
  const out: BelowMinimum[] = wait && (waitHours ?? 0) < wait ? [{ ruleId: null, what: 'wait', kind: null, ageBelow: null, value: waitHours, minimum: wait, cite: law.sources.waitHours!.cite! }] : [];
  for (const r of rest) {
    // A rule for children under 5 has to hold for the oldest of them: the law's next age limit from there up counts, else its general period.
    const fits = law.rest.filter((l) => l.kind === r.kind && (l.ageBelow === null || (r.ageBelow !== null && l.ageBelow >= r.ageBelow))).sort((a, b) => (a.ageBelow ?? 999) - (b.ageBelow ?? 999))[0];
    if (fits && r.years < fits.years) out.push({ ruleId: r.id, what: 'rest', kind: r.kind, ageBelow: r.ageBelow, value: r.years, minimum: fits.years, cite: fits.source });
  }
  return out;
}

const graveTypeFields = {
  name: z.string().trim().min(2).max(120),
  hasRight: z.boolean(), extendable: z.boolean(), rightYears: z.number().int().min(1).max(99).nullable(),
  places: z.number().int().min(1).max(40), coffinsPerPlace: z.number().int().min(0).max(4), urnsPerPlace: z.number().int().min(0).max(500), anonymous: z.boolean(),
};
export const graveTypeInput = z.object(graveTypeFields).strict();
export const graveTypePatch = z.object({ ...graveTypeFields, archived: z.boolean() }).partial().strict();
export const graveType = z.object({ id: z.uuid(), ...graveTypeFields, archivedAt: z.string().nullable(), updatedAt: z.string() });
export type GraveType = z.infer<typeof graveType>;

const restRuleFields = {
  graveTypeId: z.uuid().nullable(), kind: z.enum(BURIAL_KINDS), ageBelow: z.number().int().min(1).max(18).nullable(), years: z.number().int().min(0).max(99), validFrom: date.nullable(), source: z.string().trim().min(3).max(300),
};
export const restRuleInput = z.object(restRuleFields).strict();
export const restRule = z.object({ id: z.uuid(), ...restRuleFields });
export type RestRule = z.infer<typeof restRule>;

export const statuteInput = z.object({ name: z.string().trim().min(2).max(160), land: z.enum(LANDS), frame: z.enum(FRAMES) }).strict();
export const statutePatch = statuteRules.extend({ name: z.string().trim().min(2).max(160) }).partial().strict();
export const statuteRow = z.object({ id: z.uuid(), name: z.string(), land: z.enum(LANDS), frame: z.enum(FRAMES), confirmedAt: z.string().nullable(), updatedAt: z.string() });
export const statuteDetail = statuteRow.extend({
  rules: statuteRules, sources: z.record(z.string(), sourceOf), graveTypes: z.array(graveType), restRules: z.array(restRule),
  /** Rules that still need a value, plus `graveTypes` or `restRules` when there is none. */
  missing: z.array(z.string()),
  /** What is shorter than the law allows; confirming it needs the source it rests on, and that is kept. */
  belowMinimum: z.array(belowMinimum), minimumSource: z.string().nullable(),
});
export const confirmInput = z.object({ minimumSource: z.string().trim().min(3).max(300).optional() }).strict();
export type StatuteRow = z.infer<typeof statuteRow>;
export type StatuteDetail = z.infer<typeof statuteDetail>;

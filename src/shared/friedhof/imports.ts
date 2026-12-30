import { z } from 'zod';
import { IMPORT_LAYOUTS, IMPORT_STATUSES, importProblem } from './common.ts';
import { graveStatus } from './status.ts';

export const IMPORT_MAX_BYTES = 10 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 20_000;

/** What a column can hold, once per grave. */
export const GRAVE_FIELDS = ['number', 'section', 'type', 'places', 'occupancy', 'note', 'rightStartsOn', 'rightEndsOn', 'restUntil', 'holderName', 'holderLastName', 'holderFirstName', 'holderStreet', 'holderPlace', 'holderPostalCode', 'holderCity'] as const;
/** What a column can hold for each person buried there; the name of the field carries an index: `burial.2.buriedOn`. A list with one row per burial uses `burial.1` only. */
export const BURIAL_FIELDS = ['name', 'lastName', 'firstNames', 'birthName', 'birthDate', 'diedOn', 'buriedOn', 'kind', 'restUntil', 'legacyNo'] as const;
export type GraveField = (typeof GRAVE_FIELDS)[number];
export type BurialField = (typeof BURIAL_FIELDS)[number];
export const MAX_BURIALS_PER_ROW = 9;
const FIELD = new RegExp(`^(${GRAVE_FIELDS.join('|')}|burial\\.[1-${MAX_BURIALS_PER_ROW}]\\.(${BURIAL_FIELDS.join('|')}))$`);
/** Only these may come from several columns; they are joined in the order of the file: "A", "1", "3" become "A/1/3". */
export const JOINED_FIELDS: Partial<Record<string, string>> = { number: '/', note: '; ' };

/**
 * What the check of a row can find; the web app has the sentence for each code. Errors keep a row out, warnings go through.
 * `text` of a problem is the value it is about, as the file has it.
 */
export const IMPORT_ERRORS = ['number_missing', 'grave_reference', 'grave_twice', 'grave_exists', 'burial_exists', 'type_missing', 'type_unknown', 'places_invalid', 'two_digit_year', 'future_day', 'dates_order', 'right_order', 'too_long'] as const;
export const IMPORT_WARNINGS = ['date_text', 'burial_day_missing', 'kind_unknown', 'rest_rule_missing', 'rest_differs', 'age_unknown', 'name_missing', 'name_whole', 'right_end_missing', 'right_without_effect', 'right_kept', 'row_differs', 'grave_incomplete', 'free_but_buried', 'free_unclear', 'rest_unassigned', 'number_is_date', 'postal_code', 'address_unknown', 'bank_removed', 'holder_twice', 'holder_known'] as const;
/** Says something about a person on record: only for readers with persons:read. */
export const ABOUT_PEOPLE: readonly string[] = ['holder_known'];
export type ImportCode = (typeof IMPORT_ERRORS)[number] | (typeof IMPORT_WARNINGS)[number];

export const importMapping = z.object({
  /** Header → field; a header that is not here is not taken over. */
  columns: z.record(z.string().max(200), z.string().regex(FIELD)),
  /** Word in the file → grave type. */
  typeMap: z.record(z.string(), z.uuid()),
  graveTypeDefault: z.uuid().nullable(),
}).strict();
export type ImportMapping = z.infer<typeof importMapping>;
export const importUploadQuery = z.object({ layout: z.enum(IMPORT_LAYOUTS), sheet: z.string().max(120).optional() });
export const importRun = z.object({
  id: z.uuid(), cemeteryId: z.uuid(), layout: z.enum(IMPORT_LAYOUTS), fileName: z.string(), status: z.enum(IMPORT_STATUSES), counts: z.record(z.string(), z.number()),
  createdAt: z.string(), committedAt: z.string().nullable(), undoneAt: z.string().nullable(),
});
export type ImportRun = z.infer<typeof importRun>;
export const importDetail = importRun.extend({
  header: z.array(z.string()), mapping: importMapping, sheets: z.array(z.string()), sheet: z.string().nullable(), droppedColumns: z.array(z.string()),
  /** The same file was read before. */
  sameAs: z.uuid().nullable(),
  problems: z.array(z.object({ level: z.enum(['error', 'warning']), code: z.string(), count: z.number(), example: z.string() })), expected: z.string(),
});
export type ImportDetail = z.infer<typeof importDetail>;
export const importRowQuery = z.object({ level: z.enum(['error', 'warning']).optional(), cursor: z.coerce.number().int().min(0).optional() });
export const importRow = z.object({ rowNo: z.number(), cells: z.record(z.string(), z.string()), problems: z.array(importProblem), skip: z.boolean(), status: graveStatus.nullable(), graveId: z.uuid().nullable() });
export const importRowList = z.object({ items: z.array(importRow), nextCursor: z.number().nullable() });
export const importRowPatch = z.object({ skip: z.boolean(), cells: z.record(z.string(), z.string().max(1000)) }).partial().strict();
/** `skipErrors`: the person has seen the rows with errors and leaves them out; without it they stop the commit. */
export const importCommitInput = z.object({ expected: z.string().regex(/^[0-9a-f]{64}$/), skipErrors: z.boolean().default(false) }).strict();

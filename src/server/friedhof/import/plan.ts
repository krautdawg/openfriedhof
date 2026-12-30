import { createHash } from 'node:crypto';
import { sql, type Selectable } from 'kysely';
import { addDays, maxDate } from '../../../shared/dates.ts';
import { restUntil } from '../../../shared/friedhof/clocks.ts';
import type { BurialKind, ImportProblem } from '../../../shared/friedhof/common.ts';
import { IMPORT_ERRORS, JOINED_FIELDS, type BurialField, type GraveField, type ImportCode, type ImportMapping } from '../../../shared/friedhof/imports.ts';
import { statusOf, type GraveStatus, type StateFacts } from '../../../shared/friedhof/status.ts';
import type { Db } from '../../db.ts';
import { orgToday } from '../../tenant.ts';
import { factsOf } from '../facts.ts';
import { restRuleFor } from '../plan.ts';
import type { ImportRunTable } from '../tables.ts';
import { BANK_MARK, cellOf, dayOf, kindOf, nameOf, saysAddressUnknown, saysFree } from './fields.ts';

/** What a run would write, row by row and grave by grave (design §4, steps 3 to 8). Read-only: preview, corrections and commit all ask here. */
export type RunRow = Selectable<ImportRunTable>;
/** The column `mapping` of a run: the choice of the person, and what was read about the file. */
export interface RunMapping extends ImportMapping { header: string[]; dropped: string[]; sheets: string[]; sheet: string | null }
export const mappingOf = (run: Pick<RunRow, 'mapping'>): RunMapping => ({ columns: {}, typeMap: {}, graveTypeDefault: null, header: [], dropped: [], sheets: [], sheet: null, ...(run.mapping as Partial<RunMapping> | null) });

/** Stands for a name the list does not have; the entry keeps the grave protected. */
export const NO_NAME = '(nicht übernommen)';
const FROM_LIST = 'laut Liste';

export interface PlannedBurial {
  rowNo: number; last_name: string; first_names: string | null; birth_name: string | null; birth_date: string | null; birth_text: string | null; died_on: string | null; died_text: string | null;
  kind: BurialKind | null; buried_on: string | null; buried_text: string | null; rest_years: number | null; rest_until: string | null; rest_source: string | null; legacy_no: string | null; note: string | null;
}
export interface PlannedHolder { last: string; first: string | null; street: string | null; postalCode: string | null; city: string | null; unknown: string | null }
export interface PlannedRight { rowNo: number; starts_on: string | null; starts_text: string | null; ends_on: string | null; ends_text: string | null; holder: PlannedHolder | null }
export interface PlannedGrave {
  number: string; existingId: string | null; section: string | null; typeId: string; places: number; note: string | null; occupancyKnown: boolean;
  right: PlannedRight | null; burials: PlannedBurial[]; rows: number[]; status: GraveStatus;
}
export interface CheckedRow { rowNo: number; raw: Record<string, string>; skip: boolean; problems: ImportProblem[]; status: GraveStatus | null }
export interface RunPlan { rows: CheckedRow[]; graves: PlannedGrave[]; counts: Record<string, number>; expected: string }

const ERRORS = new Set<string>(IMPORT_ERRORS);
export const hasError = (r: { problems: ImportProblem[] }) => r.problems.some((p) => p.level === 'error');
/** Completed years, as in friedhof/plan.ts. */
const ageAt = (born: string, died: string) => Number(died.slice(0, 4)) - Number(born.slice(0, 4)) - Number(died.slice(5) < born.slice(5));

/** One row read by the mapping, before it is known what its grave is. */
interface Parsed {
  row: CheckedRow;
  say: (code: ImportCode, field: string, text?: string) => void;
  get: (field: GraveField) => string;
  number: string;
  right: PlannedRight | null;
  /** `slot`: prefix of its fields. `list` and `rest`: the end of the rest period as the list says it, for one person and for the grave. */
  burials: { b: PlannedBurial; slot: string; list: ReadDay }[];
  rest: ReadDay;
}
interface ReadDay { day: string | null; text: string | null }

/** `people`: whoever asks has persons:read, so the holders may be compared with the persons on record. */
export async function planOf(tx: Db, run: RunRow, people: boolean, day?: string): Promise<RunPlan> {
  const mapping = mappingOf(run);
  const today = day ?? (await orgToday(tx, run.organization_id));
  const cemetery = await tx.selectFrom('cemetery').selectAll().where('id', '=', run.cemetery_id).executeTakeFirstOrThrow();
  const statute = await tx.selectFrom('statute').selectAll().where('id', '=', cemetery.statute_id).executeTakeFirstOrThrow();
  const rules = await tx.selectFrom('rest_rule').selectAll().where('statute_id', '=', statute.id).execute();
  const types = new Map((await tx.selectFrom('grave_type').selectAll().where('statute_id', '=', statute.id).execute()).map((t) => [t.id, t]));
  const closed = new Map((await tx.selectFrom('section').select(['name', 'closed_on']).where('cemetery_id', '=', cemetery.id).execute()).map((s) => [s.name.toLowerCase(), s.closed_on]));
  const stored = await tx.selectFrom('import_row').select(['row_no', 'raw', 'skip']).where('run_id', '=', run.id).orderBy('row_no').execute();

  const headers = new Map<string, string[]>();
  // In the order of the file, because some fields join their columns.
  for (const h of mapping.header) if (Object.hasOwn(mapping.columns, h)) headers.set(mapping.columns[h]!, [...(headers.get(mapping.columns[h]!) ?? []), h]);
  const slots = [...new Set([...headers.keys()].map((f) => /^burial\.(\d)\./.exec(f)?.[1]).filter((n) => n !== undefined))].sort();

  // ---- Every row for itself
  const parse = (s: (typeof stored)[number]): Parsed => {
    const row: CheckedRow = { rowNo: s.row_no, raw: s.raw, skip: s.skip, problems: [], status: null };
    const cell = (field: string) => (headers.get(field) ?? []).map((h) => cellOf(s.raw[h])).filter(Boolean).join(JOINED_FIELDS[field] ?? ' ');
    const say: Parsed['say'] = (code, field, text = cell(field)) => row.problems.push({ level: ERRORS.has(code) ? 'error' : 'warning', column: headers.get(field)?.[0] ?? null, code, text: text.slice(0, 200).toWellFormed() });
    const short = (field: string, max: number) => {
      const v = cell(field);
      if (v.length > max) say('too_long', field);
      return v || null;
    };
    /** `past`: something that has happened. The text as written is kept where the date stays empty. */
    const day = (field: string, past: boolean): ReadDay => {
      const v = short(field, 40);
      if (!v) return { day: null, text: null };
      const d = dayOf(v);
      if ('problem' in d) say(d.problem, field);
      else if (past && d.day > today) say('future_day', field);
      return 'day' in d ? { day: d.day, text: null } : { day: null, text: v };
    };
    const number = cell('number');
    if (!number) say('number_missing', 'number');
    else if (number.startsWith('?')) say('grave_reference', 'number');
    else if (number.length > 60) say('too_long', 'number');
    else if ('day' in dayOf(number)) say('number_is_date', 'number');
    if (Object.values(s.raw).some((v) => v.includes(BANK_MARK))) say('bank_removed', '', '');

    const burials: Parsed['burials'] = [];
    for (const n of slots) {
      const f = (name: BurialField) => `burial.${n}.${name}`;
      if (!(['name', 'lastName', 'firstNames', 'birthName', 'birthDate', 'diedOn', 'buriedOn', 'kind', 'restUntil', 'legacyNo'] as const).some((x) => cell(f(x)))) continue;
      const whole = nameOf(cell(f('name')));
      const last = short(f('lastName'), 120) ?? whole.last;
      if (last.length > 120) say('too_long', f('name'));
      if (!last) say('name_missing', headers.has(f('lastName')) ? f('lastName') : f('name'), '');
      else if (!cell(f('lastName')) && !whole.first && /\s/.test(last)) say('name_whole', f('name'));
      const [birth, died, buried] = [day(f('birthDate'), true), day(f('diedOn'), true), day(f('buriedOn'), true)];
      if ((buried.day && died.day && buried.day < died.day) || (died.day && birth.day && died.day < birth.day) || (buried.day && birth.day && buried.day < birth.day)) say('dates_order', headers.has(f('buriedOn')) ? f('buriedOn') : f('diedOn'));
      const kind = kindOf(cell(f('kind')));
      if (cell(f('kind')) && !kind) say('kind_unknown', f('kind'));
      burials.push({
        slot: `burial.${n}`, list: day(f('restUntil'), false),
        b: {
          rowNo: s.row_no, last_name: last || NO_NAME, first_names: short(f('firstNames'), 160) ?? whole.first, birth_name: short(f('birthName'), 120), birth_date: birth.day, birth_text: birth.text, died_on: died.day, died_text: died.text,
          kind, buried_on: buried.day, buried_text: buried.text, rest_years: null, rest_until: null, rest_source: null, legacy_no: short(f('legacyNo'), 40), note: null,
        },
      });
    }

    const [starts, ends] = [day('rightStartsOn', true), day('rightEndsOn', false)];
    if (starts.day && ends.day && ends.day < starts.day) say('right_order', 'rightEndsOn');
    const holder = holderOf(cell, short, say);
    return {
      row, say, get: cell, number, burials, rest: day('restUntil', false),
      right: holder || starts.day || starts.text || ends.day || ends.text ? { rowNo: s.row_no, starts_on: starts.day, starts_text: starts.text, ends_on: ends.day, ends_text: ends.text, holder } : null,
    };
  };
  const parsed = stored.map(parse);

  // ---- The same name with another address, in the list and on record: said, never merged
  const named = Map.groupBy(parsed.filter((p) => !p.row.skip && p.right?.holder && p.right.holder.last !== NO_NAME && addressOf(p.right.holder)), (p) => holderKey(p.right!.holder!));
  const onRecord = !people || !named.size ? [] : await tx.selectFrom('person').select(['last_name as last', 'first_name as first', 'street', 'postal_code as postalCode', 'city']).where('organization_id', '=', run.organization_id).where('status', '=', 'active').where('anonymised_at', 'is', null)
    .where(sql<boolean>`lower(coalesce(last_name, '') || '|' || coalesce(first_name, '')) = any(${[...named.keys()]})`).execute();
  const known = Map.groupBy(onRecord.filter(addressOf), holderKey);
  for (const [name, group] of named) {
    for (const p of group) {
      const field = headers.has('holderName') ? 'holderName' : 'holderLastName';
      const mine = addressOf(p.right!.holder!);
      const rows = group.filter((x) => addressOf(x.right!.holder!) !== mine).map((x) => x.row.rowNo);
      if (rows.length) p.say('holder_twice', field, `${rows.slice(0, 5).join(', ')}${rows.length > 5 ? ' …' : ''}`);
      const other = known.get(name)?.find((x) => addressOf(x) !== mine);
      if (other) p.say('holder_known', field, [other.street, [other.postalCode, other.city].filter(Boolean).join(' ')].filter(Boolean).join(', '));
    }
  }

  // ---- Rows of one grave together
  const groups = new Map<string, Parsed[]>();
  const incomplete = new Set<string>();
  for (const p of parsed) {
    const key = p.number.toLowerCase();
    if (p.row.skip || hasError(p.row)) {
      incomplete.add(key);
      continue;
    }
    const group = groups.get(key);
    if (!group) groups.set(key, [p]);
    else if (run.layout === 'graves') p.say('grave_twice', 'number');
    else group.push(p);
  }
  const existing = await existingGraves(tx, run, [...groups.keys()]);

  const graves: PlannedGrave[] = [];
  for (const [key, group] of groups) {
    const old = existing.get(key);
    if (old && run.layout === 'graves') {
      group[0]!.say('grave_exists', 'number');
      continue;
    }
    /** The first cell that says something; another row that says something else is named. */
    const one = (field: GraveField) => {
      const from = group.find((p) => p.get(field));
      const value = from?.get(field) ?? '';
      for (const p of group) if (p.get(field) && p.get(field) !== value) p.say('row_differs', field);
      return { value, from: from ?? group[0]! };
    };
    const word = old ? { value: '', from: group[0]! } : one('type');
    const typeId = old?.typeId ?? (word.value ? (Object.hasOwn(mapping.typeMap, word.value) ? mapping.typeMap[word.value] : undefined) : mapping.graveTypeDefault);
    const type = typeId ? types.get(typeId) : undefined;
    if (!type) {
      for (const p of group) p.say(word.value ? 'type_unknown' : 'type_missing', 'type', word.value);
      continue;
    }
    const count = one('places');
    const places = count.value ? Number(count.value) : type.places;
    if (!old && !(Number.isInteger(places) && places >= 1 && places <= 40)) {
      count.from.say('places_invalid', 'places');
      continue;
    }
    const section = one('section');
    if (section.value.length > 80) {
      section.from.say('too_long', 'section');
      continue;
    }

    // Persons and their rest periods
    const seen = new Set(old?.burials);
    const burials: PlannedBurial[] = [];
    for (const p of group) {
      const mine: PlannedBurial[] = [];
      for (const { b, slot, list } of p.burials) {
        const same = burialKey(b);
        if (b.last_name !== NO_NAME && seen.has(same)) p.say('burial_exists', 'number');
        seen.add(same);
        restOf(b, slot, list, p, type.id);
        mine.push(b);
      }
      graveRest(p, mine);
      if (hasError(p.row)) {
        // Someone who is recorded already is not missing.
        if (p.row.problems.some((x) => x.level === 'error' && x.code !== 'burial_exists')) incomplete.add(key);
        continue;
      }
      // A remark in a list of burials is about the person, in a list of graves about the grave.
      if (run.layout === 'burials' && mine[0]) mine[0].note = [p.get('note'), mine[0].note].filter(Boolean).join('; ').slice(0, 4000).toWellFormed() || null;
      burials.push(...mine);
    }
    const alive = group.filter((p) => !hasError(p.row));
    if (!alive.length) continue;

    const resting = burials.length + (old?.facts.resting ?? 0);
    const status = one('occupancy').value;
    const remark = run.layout === 'graves' ? group[0]!.get('note') : '';
    // The column about the occupancy decides; a remark "frei" beside "belegt" or "2 Särge" only raises the question.
    const taken = alive.filter((p) => p.get('occupancy') && !saysFree(p.get('occupancy')));
    const free = !taken.length && alive.some((p) => saysFree(p.get('occupancy')) || saysFree(p.get('note')));
    if (!resting && taken.length && alive.some((p) => saysFree(p.get('note')) || saysFree(p.get('occupancy')))) taken[0]!.say('free_unclear', 'occupancy');
    if (free && resting) alive[0]!.say('free_but_buried', 'occupancy', '');

    let right = null;
    for (const p of alive) {
      if (!p.right) continue;
      if (old?.facts.right_id) p.say('right_kept', 'rightEndsOn');
      else if (!right) right = p.right;
      else if (JSON.stringify({ ...p.right, rowNo: 0 }) !== JSON.stringify({ ...right, rowNo: 0 })) p.say('row_differs', p.get('holderName') || p.get('holderLastName') ? 'holderName' : 'rightEndsOn');
    }
    if (right && !type.has_right && (right.ends_on || right.ends_text)) group.find((p) => p.right === right)!.say('right_without_effect', 'rightEndsOn');
    if (type.has_right && !old?.facts.right_id && (right ? !right.ends_on && !right.ends_text : resting > 0)) alive[0]!.say('right_end_missing', 'rightEndsOn', '');
    if (incomplete.has(key)) alive[0]!.say('grave_incomplete', 'number');

    const facts: StateFacts = {
      permanent_rest: null, blocked_reason: null, reserved_note: null, last_right_closed_on: null, last_right_closed_reason: null, announced_on: null, right_id: null, ends_on: null,
      occupancy_known: free && !resting, closed_on: closed.get(section.value.toLowerCase()) ?? cemetery.closed_on, ...old?.facts,
      has_right: type.has_right, resting, rest_unknown: !!old?.facts.rest_unknown || burials.some((b) => !b.rest_until),
      rest_until: burials.reduce<string | null>((max, b) => (max && b.rest_until ? maxDate(max, b.rest_until) : (max ?? b.rest_until)), old?.facts.rest_until ?? null),
      ...(right && { right_id: 'new', ends_on: right.ends_on }),
    };
    const g: PlannedGrave = {
      number: group[0]!.number, existingId: old?.id ?? null, section: section.value || null, typeId: type.id, places, occupancyKnown: facts.occupancy_known,
      note: [resting || saysFree(status) ? '' : status, saysFree(remark) && free && !resting ? '' : remark].filter(Boolean).join('; ').slice(0, 4000).toWellFormed() || null,
      right, burials, rows: alive.map((p) => p.row.rowNo), status: statusOf(facts, today, statute),
    };
    for (const p of alive) p.row.status = g.status;
    graves.push(g);
  }

  /** The rest period by the rules of the statute, or as the list says; where both are known the later day protects. */
  function restOf(b: PlannedBurial, slot: string, list: ReadDay, p: Parsed, graveTypeId: string) {
    const age = b.birth_date && b.died_on ? ageAt(b.birth_date, b.died_on) : null;
    const rule = b.kind && b.buried_on ? restRuleFor(rules, { graveTypeId, kind: b.kind, age, day: b.buried_on }) : null;
    if (rule && statute.rest_end_rule) Object.assign(b, { rest_years: rule.years, rest_until: restUntil(b.buried_on!, rule.years, statute.rest_end_rule), rest_source: rule.source });
    // Without the age the rule for everyone applies, as in the plan of a burial.
    if (rule && age === null && rules.some((r) => r.kind === b.kind && r.age_below !== null)) p.say('age_unknown', `${slot}.birthDate`, '');
    later(b, list, p, `${slot}.restUntil`);
    if (b.rest_until || p.rest.day) return;
    if (!b.buried_on) { if (!b.buried_text) p.say('burial_day_missing', `${slot}.buriedOn`, ''); }
    else if (!b.kind) { if (!p.row.problems.some((x) => x.code === 'kind_unknown')) p.say('kind_unknown', `${slot}.kind`, ''); }
    else p.say('rest_rule_missing', `${slot}.kind`);
  }
  function later(b: PlannedBurial, list: ReadDay, p: Parsed, field: string) {
    if (list.text && !b.rest_until) b.rest_source = `${FROM_LIST}: ${list.text}`;
    if (!list.day) return;
    if (b.buried_on && list.day < addDays(b.buried_on, -1)) p.say('dates_order', field, list.day);
    // One day apart is only the other way of counting (D4).
    if (b.rest_until && (addDays(b.rest_until, 1) < list.day || addDays(list.day, 1) < b.rest_until)) p.say('rest_differs', field, `${list.day} / ${b.rest_until}`);
    if (!b.rest_until || list.day > b.rest_until) Object.assign(b, { rest_until: list.day, rest_years: null, rest_source: FROM_LIST });
  }
  /** One end for the whole grave: it belongs to the last one who was buried, or to someone the list does not name. */
  function graveRest(p: Parsed, burials: PlannedBurial[]) {
    if (!p.rest.day && !p.rest.text) return;
    if (!burials.length) {
      p.say('name_missing', 'restUntil', '');
      burials.push({ rowNo: p.row.rowNo, last_name: NO_NAME, first_names: null, birth_name: null, birth_date: null, birth_text: null, died_on: null, died_text: null, kind: null, buried_on: null, buried_text: null, rest_years: null, rest_until: null, rest_source: null, legacy_no: null, note: null });
    } else if (burials.length > 1 && burials.some((b) => !b.rest_until)) {
      // Whose end it is nobody can tell: the grave stays unclear, and the day is kept where someone will look for it.
      p.say('rest_unassigned', 'restUntil');
      burials.find((b) => !b.rest_until)!.note = `Ruhezeit des Grabes ${FROM_LIST}: ${p.get('restUntil').slice(0, 100)}`;
      return;
    }
    later(burials.reduce((a, b) => ((b.rest_until ?? '') > (a.rest_until ?? '') ? b : a)), p.rest, p, 'restUntil');
  }

  const rows = parsed.map((p) => p.row);
  const n = (test: (r: CheckedRow) => boolean) => rows.filter(test).length;
  const counts: Record<string, number> = {
    rows: rows.length, skipped: n((r) => r.skip), errors: n((r) => !r.skip && hasError(r)), warnings: n((r) => !r.skip && !hasError(r) && r.problems.length > 0),
    graves: graves.filter((g) => !g.existingId).length, extended: graves.filter((g) => g.existingId).length, burials: graves.reduce((s, g) => s + g.burials.length, 0), rights: graves.filter((g) => g.right).length,
  };
  for (const g of graves) counts[`state.${g.status.state}`] = (counts[`state.${g.status.state}`] ?? 0) + 1;
  // The state depends on the day it is looked at, not on the list.
  const expected = createHash('sha256').update(JSON.stringify([graves.map((g) => ({ ...g, status: null })), rows.filter((r) => !r.skip && hasError(r)).map((r) => r.rowNo)])).digest('hex');
  return { rows, graves, counts, expected };
}

type Holder = Pick<PlannedHolder, 'first' | 'street' | 'postalCode' | 'city'> & { last: string | null };
const holderKey = (h: Holder) => `${h.last ?? ''}|${h.first ?? ''}`.toLowerCase();
/** Empty when nothing is known. */
const addressOf = (h: Holder) => [h.street, h.postalCode, h.city].filter(Boolean).join(' ').toLowerCase();
const burialKey = (b: Pick<PlannedBurial, 'last_name' | 'first_names' | 'buried_on' | 'buried_text' | 'died_on'>) => JSON.stringify([b.last_name.toLowerCase(), b.first_names?.toLowerCase() ?? null, b.buried_on, b.buried_text, b.died_on]);

function holderOf(cell: (f: GraveField) => string, short: (f: GraveField, max: number) => string | null, say: Parsed['say']): PlannedHolder | null {
  const whole = nameOf(cell('holderName'));
  const last = short('holderLastName', 120) ?? whole.last;
  const first = short('holderFirstName', 120) ?? whole.first;
  const place = /^(\d{4,5}) +(.+)$/.exec(cell('holderPlace'));
  let street = short('holderStreet', 160);
  const postalCode = short('holderPostalCode', 10) ?? place?.[1] ?? null;
  const city = short('holderCity', 120) ?? place?.[2] ?? (cell('holderPlace') || null);
  if (!(last || first || street || postalCode || city)) return null;
  if (last.length > 120 || (first?.length ?? 0) > 120) say('too_long', 'holderName');
  if (!last) say('name_missing', cell('holderFirstName') ? 'holderFirstName' : 'holderStreet', '');
  else if (!cell('holderLastName') && !first && /\s/.test(last)) say('name_whole', 'holderName');
  // Excel drops the leading zero of a postal code.
  if (postalCode && !/^\d{5}$/.test(postalCode)) say('postal_code', cell('holderPostalCode') ? 'holderPostalCode' : 'holderPlace');
  let unknown = null;
  if (street && saysAddressUnknown(street)) {
    say('address_unknown', 'holderStreet');
    unknown = street;
    street = null;
  }
  return { last: last || NO_NAME, first, street, postalCode, city, unknown };
}

/** Graves of the cemetery that the list names too, by the number as the list writes it in lower case. */
async function existingGraves(tx: Db, run: RunRow, keys: string[]) {
  const { rows } = await sql<{ key: string; id: string; type_id: string }>`select k.key, g.id, g.grave_type_id as type_id from unnest(${keys}::text[]) k(key) join grave g on g.cemetery_id = ${run.cemetery_id} and lower(g.number) = lower(k.key)`.execute(tx);
  const facts = await factsOf(tx, run.organization_id, { graveIds: rows.map((r) => r.id) });
  const buried = rows.length ? await tx.selectFrom('burial').select(['grave_id', 'last_name', 'first_names', 'buried_on', 'buried_text', 'died_on']).where(sql<boolean>`grave_id = any(${rows.map((r) => r.id)}::uuid[])`).where('status', '=', 'registered').execute() : [];
  const burials = Map.groupBy(buried, (b) => b.grave_id!);
  return new Map(rows.map((r) => [r.key, { id: r.id, typeId: r.type_id, facts: facts.get(r.id)!, burials: (burials.get(r.id) ?? []).map((b) => burialKey({ ...b, last_name: b.last_name! })) }]));
}

import { createHash } from 'node:crypto';
import type { Selectable } from 'kysely';
import type { Db } from '../db.ts';
import { forcedExtension, grantedTerm, latestDay, restUntil, waitUntil, type DeathTimes, type Extension } from '../../shared/friedhof/clocks.ts';
import { TIME_LIMIT_CHECKS, type BurialCheckId } from '../../shared/friedhof/common.ts';
import { proposeLines, tariffOn, type FeeNeed } from '../../shared/friedhof/fees.ts';
import type { BurialCheck, BurialPlan } from '../../shared/friedhof/plan.ts';
import { todayIn } from '../../shared/dates.ts';
import type { BurialTable, RestRuleTable } from './tables.ts';

type Burial = Selectable<BurialTable>;
type RestRule = Selectable<RestRuleTable>;

/** Clock time of the office, `YYYY-MM-DDTHH:MM`. */
const wallClock = (at: Date, timeZone: string) => new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(at).replace(' ', 'T');

const FACT_DAYS = { died_on: 'diedOn', announced_on: 'announcedOn', proof_shown_on: 'proofShownOn', holder_consent_on: 'holderConsentOn' } as const;
/** Columns `dateConflicts` looks at. */
export const DATE_COLUMNS: readonly string[] = [...Object.keys(FACT_DAYS), 'birth_date', 'death_at', 'established_at', 'cremated_on', 'buried_on', 'first_buried_on'];
/** Days of a case that contradict each other or claim something for a day that has not come, by field. The burial itself and the cremation may be planned. */
export function dateConflicts(b: Partial<Burial>, today: string, timeZone: string): { field: string; message: string }[] {
  const out: { field: string; message: string }[] = [];
  const say = (field: string, message: string) => { if (!out.some((x) => x.field === field)) out.push({ field, message }); };
  for (const [column, field] of Object.entries(FACT_DAYS)) if ((b[column as keyof typeof FACT_DAYS] ?? '') > today) say(field, 'Dieser Tag liegt in der Zukunft.');
  const local = (at: Date | string | null | undefined) => (at ? wallClock(new Date(at), timeZone) : null);
  const [died, established] = [local(b.death_at), local(b.established_at)];
  const now = wallClock(new Date(), timeZone);
  if (died && died > now) say('deathAt', 'Dieser Tag liegt in der Zukunft.');
  if (established && established > now) say('establishedAt', 'Dieser Tag liegt in der Zukunft.');
  const before = (a: string | null | undefined, z: string | null | undefined, field: string, message: string) => { if (a && z && a < z) say(field, message); };
  before(b.died_on, b.birth_date, 'diedOn', 'Der Tod liegt vor der Geburt.');
  if (died && b.died_on && died.slice(0, 10) !== b.died_on) say('deathAt', 'Das passt nicht zum Sterbetag.');
  before(established, died ?? b.died_on, 'establishedAt', 'Der Tod kann nicht festgestellt sein, bevor er eingetreten ist.');
  before(b.cremated_on, b.died_on ?? died?.slice(0, 10), 'crematedOn', 'Die Einäscherung liegt vor dem Tod.');
  before(b.proof_shown_on, b.died_on, 'proofShownOn', 'Der Nachweis kann nicht älter sein als der Tod.');
  for (const day of [b.died_on, established?.slice(0, 10), b.cremated_on, b.first_buried_on]) before(b.buried_on, day, 'buriedOn', 'Die Beisetzung liegt vor einem Tag, der ihr vorausgeht.');
  before(b.first_buried_on, b.died_on, 'firstBuriedOn', 'Die erste Beisetzung liegt vor dem Tod.');
  return out;
}

/** Completed years of age; stillborn counts as 0. */
export function ageAt(born: string, died: string) {
  const years = Number(died.slice(0, 4)) - Number(born.slice(0, 4));
  return died.slice(5) < born.slice(5) ? years - 1 : years;
}

/**
 * The most specific rule for grave type, kind and age that was in force on the day of the burial. Order: rules for this
 * grave type before general ones, a lower age limit before a higher one and before none, the latest start.
 */
export function restRuleFor(rules: RestRule[], b: { graveTypeId: string; kind: 'coffin' | 'urn'; age: number | null; day: string }): RestRule | null {
  const fits = rules.filter((r) => r.kind === b.kind && (r.grave_type_id ?? b.graveTypeId) === b.graveTypeId && (r.valid_from ?? '') <= b.day && (r.age_below === null || (b.age !== null && b.age < r.age_below)));
  return fits.sort((x, y) => Number(y.grave_type_id !== null) - Number(x.grave_type_id !== null) || (x.age_below ?? 999) - (y.age_below ?? 999) || (y.valid_from ?? '').localeCompare(x.valid_from ?? ''))[0] ?? null;
}

/**
 * What registering this draft would do (design §3.4): rest period, place, right, claims and checks, with a hash over all of
 * it. Read-only. POST /register calls it again with the grave locked and compares the hash.
 */
export async function burialPlan(tx: Db, b: Burial, opts: { today?: string } = {}): Promise<BurialPlan> {
  const c = await tx.selectFrom('cemetery as c').innerJoin('organization as o', 'o.id', 'c.organization_id').selectAll('c').select('o.time_zone').where('c.id', '=', b.cemetery_id).executeTakeFirstOrThrow();
  const s = await tx.selectFrom('statute').selectAll().where('id', '=', c.statute_id).executeTakeFirstOrThrow();
  const g = b.grave_id ? await tx.selectFrom('grave').selectAll().where('id', '=', b.grave_id).executeTakeFirstOrThrow() : null;
  const type = g && (await tx.selectFrom('grave_type').selectAll().where('id', '=', g.grave_type_id).executeTakeFirstOrThrow());
  const section = g?.section_id ? await tx.selectFrom('section').select('closed_on').where('id', '=', g.section_id).executeTakeFirst() : undefined;
  const right = g && (await tx.selectFrom('usage_right').selectAll().where('grave_id', '=', g.id).where('closed_on', 'is', null).executeTakeFirst());
  const others = g ? await tx.selectFrom('burial').select(['id', 'status', 'place_no', 'kind', 'rest_until', 'removed_on', 'cleared_on']).where('grave_id', '=', g.id).where('id', '<>', b.id).execute() : [];
  const today = opts.today ?? todayIn(c.time_zone);

  const checks: BurialCheck[] = [];
  const check = (id: BurialCheckId, result: BurialCheck['result'], values: BurialCheck['values'] = {}) => {
    const decision = result === 'needs-decision' && b.exceptions.find((e) => e.check === id);
    checks.push(decision ? { id, result: decision.withoutDecision ? 'warning' : 'ok', values: { ...values, ...(decision.reference && { decision: `${decision.authority}, ${decision.reference}` }) } } : { id, result, values });
  };
  /** Present or a note about it. */
  const present = (id: BurialCheckId, there: boolean, otherwise: 'warning' | 'missing') => check(id, there ? 'ok' : otherwise);

  present('rules', s.confirmed_at !== null, 'missing');
  present('deceased', !!b.last_name && !!b.kind && !!(b.died_on ?? b.died_text), 'missing');
  present('announced', !!b.announced_on, 'missing');
  present('proof', !!b.proof_kind && !!b.proof_shown_on && !!b.proof_seen_by, 'missing');
  // The register holds burials that took place.
  if (b.buried_on && b.buried_on > today) check('day', 'missing', { future: b.buried_on });
  else present('day', !!b.buried_on, 'missing');

  // ---- Place
  const day = b.buried_on ?? today;
  const cap = type && b.kind ? (b.kind === 'coffin' ? type.coffins_per_place : type.urns_per_place) : 0;
  const resting = others.filter((o) => o.status === 'registered' && !o.removed_on && !o.cleared_on && (o.kind ?? b.kind) === b.kind && (g!.permanent_rest !== null || !o.rest_until || o.rest_until >= day));
  const here = resting.filter((o) => o.place_no === b.place_no || o.place_no === null).length;
  if (g?.blocked_reason) check('place', 'missing', { blocked: g.blocked_reason });
  else present('place', !!g && !!b.place_no && b.place_no <= g.places, 'missing');
  if (g && type && b.kind) {
    check('kind_fits', cap > 0 ? 'ok' : 'missing', { type: type.name });
    if (cap > 0 && b.place_no) {
      const full = here >= cap || resting.length >= cap * g.places;
      check('place_occupied', full ? 'needs-decision' : 'ok', { resting: here, capacity: cap });
    }
  }
  if (g) {
    const unplaced = others.filter((o) => o.status === 'registered' && !o.removed_on && !o.cleared_on && o.place_no === null).length;
    check('old_positions', unplaced ? 'warning' : 'ok', unplaced ? { count: unplaced } : {});
    present('occupancy', g.occupancy_known, 'warning');
    const closed = [c.closed_on, section?.closed_on].filter((d): d is string => !!d && d <= day).sort()[0];
    // In a closed place an existing right may still be used; a new one may not begin.
    check('closed', !closed ? 'ok' : type!.has_right && right ? 'warning' : 'needs-decision', closed ? { closedOn: closed } : {});
    const twin = others.filter((o) => o.status === 'draft' && b.place_no !== null && o.place_no === b.place_no).length;
    check('other_draft', twin ? 'warning' : 'ok', twin ? { count: twin } : {});
  }

  // ---- Rest period: counts from the first interment, wherever that was
  const from = b.first_buried_on ?? b.buried_on;
  const rules = await tx.selectFrom('rest_rule').selectAll().where('statute_id', '=', s.id).execute();
  const age = b.birth_date && b.died_on ? ageAt(b.birth_date, b.died_on) : null;
  const rule = type && b.kind ? restRuleFor(rules, { graveTypeId: type.id, kind: b.kind, age, day }) : null;
  if (type && b.kind) present('rest_rule', !!rule, 'missing');
  if (b.kind && rules.some((r) => r.kind === b.kind && r.age_below !== null)) present('age', age !== null, 'warning');
  const until = rule && from && s.rest_end_rule ? restUntil(from, rule.years, s.rest_end_rule) : null;

  // ---- Waiting time, latest day, ashes. Someone interred before has all of that behind.
  if (b.kind && !b.first_buried_on) {
    const times: DeathTimes = { diedAt: b.death_at ? wallClock(b.death_at, c.time_zone) : b.died_on, establishedAt: b.established_at ? wallClock(b.established_at, c.time_zone) : null, crematedOn: b.cremated_on };
    if (b.kind === 'coffin' && s.wait_hours !== null) {
      const earliest = waitUntil(s, times);
      if (!earliest) check('waiting_time', 'warning');
      else if (b.buried_on) {
        // Without the hour of the burial the day alone decides, and the same day stays open.
        const early = b.buried_time ? `${b.buried_on}T${b.buried_time.slice(0, 5)}` < earliest : b.buried_on < earliest.slice(0, 10);
        check('waiting_time', early ? 'needs-decision' : !b.buried_time && b.buried_on === earliest.slice(0, 10) ? 'warning' : 'ok', { earliest });
      }
    }
    const id = b.kind === 'coffin' ? 'latest_day' : 'ashes_period';
    if ((b.kind === 'coffin' ? s.latest_value : s.ashes_value) !== null) {
      const latest = latestDay(s, { ...times, kind: b.kind });
      if (!latest) check(id, 'warning');
      else check(id, day <= latest.day ? 'ok' : latest.kind === 'binding' ? 'needs-decision' : 'warning', { latest: latest.day, basis: latest.basis });
    }
  }
  present('registry_number', !!b.registry_number, 'warning');
  present('birth_date', !!b.birth_date, 'warning');
  present('birth_place', !!b.birth_place, 'warning');
  present('death_place', !!b.death_place, 'warning');

  // ---- Right of use
  let action: BurialPlan['right']['action'] = 'open';
  let extension: Extension | null = null;
  let newEnd = right?.ends_on ?? null;
  const needs: FeeNeed[] = [];
  if (g && type) {
    if (!type.has_right) {
      action = 'none';
      if (!right) present('holder', !!b.holder_person_id, 'warning');
    } else if (!right) {
      action = 'first';
      present('holder', !!b.holder_person_id, 'missing');
      const term = b.buried_on && until && type.right_years ? grantedTerm(b.buried_on, type.right_years, until, s) : null;
      if (b.buried_on && until) newEnd = term?.endsOn ?? until;
      if (rule) needs.push({ purpose: 'grant', months: term?.months ?? 12 * (type.right_years ?? rule.years) });
    } else if (g.permanent_rest !== null) action = 'covered';
    else if (!right.ends_on) check('right_end', 'missing');
    else if (until && s.extension_end && s.extension_round) {
      extension = forcedExtension(right.ends_on, until, { extension_end: s.extension_end, extension_round: s.extension_round });
      action = extension ? 'extend' : 'covered';
      if (extension) {
        newEnd = extension.newEnd;
        needs.push({ purpose: 'extension', months: extension.months });
        // The day of difference between two ways of counting is no extension anybody has to be allowed.
        if (!type.extendable && extension.months > 0) check('right_end', 'missing', { endsOn: right.ends_on, restUntil: until });
      }
    }
    needs.push({ purpose: 'burial', months: 0 });
  }
  const changesHands = !!right && !!b.holder_person_id && b.holder_person_id !== right.holder_person_id;
  if (right) {
    if (type!.has_right && !right.holder_person_id && !changesHands) check('holder', 'warning');
    const agreed = !right.holder_person_id || b.client_person_id === right.holder_person_id || !!b.holder_consent_on;
    const holder = right.holder_person_id ? await tx.selectFrom('person').select(['first_name', 'last_name']).where('id', '=', right.holder_person_id).executeTakeFirst() : undefined;
    const name = (first: string | null, last: string | null) => `${first ?? ''} ${last ?? ''}`.trim().toLowerCase();
    // The deceased held the right: it has to pass to someone, and nobody can ask them for consent.
    const died = !!holder && !!b.last_name && name(holder.first_name, holder.last_name) === name(b.first_names, b.last_name);
    check('deceased_holder', died && !changesHands ? 'warning' : 'ok');
    if (!died) check('holder_consent', agreed ? 'ok' : 'warning');
  }

  // ---- Claims
  const aroseOn = s.fee_arises_on === 'application' ? b.announced_on : s.fee_arises_on === 'burial' ? b.buried_on : null;
  const tariffs = await tx.selectFrom('tariff').select(['id', 'valid_from']).where('statute_id', '=', s.id).execute();
  const tariff = aroseOn ? tariffOn(tariffs, aroseOn) : null;
  const items = tariff ? await tx.selectFrom('tariff_item').selectAll().where('tariff_id', '=', tariff.id).execute() : [];
  const lines = g && type ? proposeLines({ graveTypeId: type.id, places: g.places, burialKind: b.kind, permanent: g.permanent_rest !== null, needs }, tariff && { ...tariff, items }) : [];

  const plan = {
    rest: { from, years: rule?.years ?? null, until, source: rule?.source ?? null },
    place: { no: b.place_no, resting: here, capacity: cap },
    right: { action, rightId: right?.id ?? null, endsOn: right?.ends_on ?? null, newEnd, transferTo: changesHands ? b.holder_person_id : null, extension },
    aroseOn, tariffId: tariff?.id ?? null, lines, checks,
  };
  return { ...plan, expected: createHash('sha256').update(JSON.stringify(plan)).digest('hex') };
}

/** What keeps the plan from being registered. `withoutDecision` lets a person register a time limit that nobody decided (D10); a place stays a matter of the authority. */
export const openChecks = (plan: BurialPlan, withoutDecision = false) => plan.checks.filter((c) => c.result === 'missing' || (c.result === 'needs-decision' && !(withoutDecision && (TIME_LIMIT_CHECKS as readonly string[]).includes(c.id))));

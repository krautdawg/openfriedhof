import { sql } from 'kysely';
import type { Db } from '../db.ts';
import { addDays, addMonthsKeepDay } from '../../shared/dates.ts';
import { asksForLetter, missingAnnouncements, type Deadline, type DeadlineKind } from '../../shared/friedhof/deadlines.ts';
import { lastDayToAssess, lastDayToCollect } from '../../shared/friedhof/fees.ts';
import { statusOf } from '../../shared/friedhof/status.ts';
import { orgToday } from '../tenant.ts';
import { factsOf, type GraveFacts } from './facts.ts';

export interface DeadlineFilter { kinds?: DeadlineKind[]; cemeteryId?: string; graveIds?: string[]; /** Only what is due up to this day, and what has no date. */ until?: string; today?: string }

/** An announcement shows up this many days before its last day. */
const ANNOUNCE_AHEAD = 60;
type Row = Pick<Deadline, 'kind' | 'due' | 'action'> & { graveId: string; values?: Record<string, string>; refId?: string };

/** An ended period of a grave whose names may be restricted from `due` on. `cleared` null: right and rest are over, the grave is not cleared. */
export interface EndedPeriod { graveId: string; cleared: string | null; over: string; due: string }

/**
 * Periods with names that are not restricted yet. The statute counts from the clearing; the EKBO act (§ 11 (2)) from the
 * end of right and rest, whether the grave was cleared or not.
 */
export async function endedPeriods(db: Db, organizationId: string, facts: Map<string, GraveFacts>, today: string): Promise<EndedPeriod[]> {
  const ids = [...facts.values()].filter((f) => f.restrict_months !== null).map((f) => f.grave_id);
  if (!ids.length) return [];
  const cleared = await db.selectFrom('grave_step as c').select(['c.grave_id', 'c.done_on',
    sql<string | null>`greatest((select max(b.rest_until) from burial b where b.grave_id = c.grave_id and b.cleared_on = c.done_on),
      (select max(least(r.ends_on, r.closed_on)) from usage_right r where r.grave_id = c.grave_id and r.closed_on <= c.done_on
        and r.closed_on > coalesce((select max(p.done_on) from grave_step p where p.grave_id = c.grave_id and p.kind = 'cleared' and p.done_on < c.done_on), '-infinity')))`.as('over')])
    .where('c.organization_id', '=', organizationId).where('c.kind', '=', 'cleared').where(sql<boolean>`c.grave_id = any(${ids}::uuid[])`)
    .where(sql<boolean>`(exists (select from burial b where b.grave_id = c.grave_id and b.cleared_on = c.done_on and b.restricted_at is null) or exists (select from usage_right r where r.grave_id = c.grave_id and r.closed_on <= c.done_on and r.restricted_at is null))`)
    .orderBy('c.done_on').execute();
  const church = [...facts.values()].filter((f) => f.frame === 'ekbo' && f.restrict_months !== null && f.over_on !== null && f.over_on < today && f.permanent_rest === null && !f.rest_unknown && !(f.has_right && f.right_id && !f.ends_on));
  const named = !church.length ? [] : await db.selectFrom('grave as g').select('g.id').where(sql<boolean>`g.id = any(${church.map((f) => f.grave_id)}::uuid[])`)
    .where(sql<boolean>`(exists (select from burial b where b.grave_id = g.id and b.status = 'registered' and b.removed_on is null and b.cleared_on is null and b.restricted_at is null)
      or exists (select from usage_right r where r.grave_id = g.id and r.restricted_at is null and (r.closed_on is null or r.closed_on > coalesce((select max(c.done_on) from grave_step c where c.grave_id = g.id and c.kind = 'cleared'), '-infinity'))))`).execute();
  const from = (graveId: string, done: string | null, over: string): EndedPeriod => {
    const f = facts.get(graveId)!;
    return { graveId, cleared: done, over, due: addMonthsKeepDay(done !== null && f.frame !== 'ekbo' ? done : over, f.restrict_months!) };
  };
  return [...cleared.map((c) => from(c.grave_id, c.done_on, c.over ?? c.done_on)), ...named.map((g) => from(g.id, null, facts.get(g.id)!.over_on!))];
}

/**
 * Everything that is due at the graves of an organisation, most urgent first (`gap`, overdue, by day, without a date),
 * computed from the facts on every call. No names, and no note of a block or a reservation, which may hold one: whoever shows them checks persons:read. Rows of the kinds in
 * FEE_DEADLINES and CHECK_DEADLINES are for readers with that module only; the caller passes the kinds it may see.
 */
export async function deadlinesOf(db: Db, organizationId: string, filter: DeadlineFilter = {}): Promise<Deadline[]> {
  const today = filter.today ?? (await orgToday(db, organizationId));
  const wants = (kind: DeadlineKind) => !filter.kinds || filter.kinds.includes(kind);
  const facts = await factsOf(db, organizationId, filter, today);
  const rows: Row[] = [];
  const add = (row: Row) => { if (wants(row.kind) && (!filter.until || !row.due || row.due <= filter.until)) rows.push(row); };

  const toAnnounce: { f: GraveFacts; due: string; kind: 'announce' | 'letter' }[] = [];
  for (const [graveId, f] of facts) {
    // A blocked grave keeps its duties: the block says nothing about the two clocks.
    const s = f.blocked_reason === null ? f.status : statusOf({ ...f, blocked_reason: null }, today, f);
    if (s.state === 'gap') add({ graveId, kind: 'gap', due: today, action: 'extend', values: { right: s.rightUntil!, rest: s.restUntil! } });
    if (s.state === 'unclear') add({ graveId, kind: 'unclear', due: null, action: 'complete', values: { reason: s.reason } });
    // Whoever lies here is not confirmed: the grave has dates, but nobody may clear it.
    else if (s.state === 'expired' && !f.occupancy_known) add({ graveId, kind: 'unclear', due: null, action: 'complete', values: { reason: 'occupancy' } });
    if (s.clearableFrom) add({ graveId, kind: 'clear', due: s.clearableFrom, action: 'clear', values: { over: s.over! } });
    if (f.right_id && f.address_unknown_since) add({ graveId, kind: 'address', due: null, action: 'find_address', values: { since: f.address_unknown_since } });
    // Only a right of use has a time limit for its successor; a person in charge is simply replaced.
    if (f.right_id && f.holder_died_on) add({ graveId, kind: 'successor', due: f.has_right && f.successor_months !== null ? addMonthsKeepDay(f.holder_died_on, f.successor_months) : null, action: 'transfer', values: { died: f.holder_died_on } });
    const ends = ['gap', 'expired', 'ending', 'running'].includes(s.state) && f.over_on !== null && f.notice_months !== null;
    // The holder gave the right back: nobody has to be told.
    if (ends && !(f.right_id === null && f.last_right_closed_reason === 'waived')) {
      const due = addMonthsKeepDay(f.over_on!, -f.notice_months!);
      if (due <= addDays(today, ANNOUNCE_AHEAD)) {
        if (!f.announced_on) toAnnounce.push({ f, due, kind: 'announce' });
        if (asksForLetter(f) && !f.announced_kinds.includes('letter')) toAnnounce.push({ f, due, kind: 'letter' });
      }
    }
  }

  if ((wants('announce') || wants('letter')) && toAnnounce.length) {
    const holders = toAnnounce.map((a) => a.f.holder_person_id).filter((x): x is string => !!x);
    const reachable = new Set((await db.selectFrom('person').select('id').where('organization_id', '=', organizationId).where(sql<boolean>`id = any(${holders}::uuid[])`).where('city', 'is not', null).execute()).map((p) => p.id));
    for (const { f, due, kind } of toAnnounce) {
      const noLetter = !f.holder_person_id || !!f.address_unknown_since || !!f.holder_died_on || !reachable.has(f.holder_person_id);
      if (kind === 'letter') {
        // Nobody to write to: the rows about address and successor say so already.
        if (!noLetter) add({ graveId: f.grave_id, kind, due, action: 'announce', values: { over: f.over_on! } });
        continue;
      }
      const missing = missingAnnouncements(f.announce_by, new Set(f.announced_kinds)).map((k) => (noLetter && k === 'letter' ? 'public_notice' : k));
      add({ graveId: f.grave_id, kind: 'announce', due, action: noLetter ? 'public_notice' : 'announce', values: { over: f.over_on!, months: String(f.notice_months), by: f.announce_by ?? '', missing: [...new Set(missing)].join(','), ...(noLetter && { noLetter: 'true' }) } });
    }
  }
  if (wants('register')) {
    const drafts = await db.selectFrom('burial').select(['id', 'grave_id', 'buried_on']).where('organization_id', '=', organizationId).where('status', '=', 'draft').where('grave_id', 'is not', null).where('buried_on', '<=', today).execute();
    for (const b of drafts) add({ graveId: b.grave_id!, kind: 'register', due: b.buried_on, action: 'register', refId: b.id });
  }
  if (wants('reserved')) {
    const ended = await db.selectFrom('grave').select(['id', 'reserved_until']).where('organization_id', '=', organizationId).where('reserved_until', '<=', today).execute();
    for (const g of ended) add({ graveId: g.id, kind: 'reserved', due: g.reserved_until, action: 'release' });
  }
  if (wants('claim')) {
    // A private price is never on a notice, so nothing is assessed.
    const claims = await db.selectFrom('fee_line as l').leftJoin('tariff_item as i', 'i.id', 'l.tariff_item_id').innerJoin('grave as g', 'g.id', 'l.grave_id').innerJoin('statute as s', 's.id', 'g.statute_id').leftJoin('fee_notice as n', 'n.id', 'l.notice_id')
      .select(['l.id', 'l.grave_id', 'l.arose_on', 'l.text', 'l.purpose', 'l.amount_cents', 's.assess_years']).where('l.organization_id', '=', organizationId).where('l.dropped_on', 'is', null).where((eb) => eb.or([eb('i.public_fee', '=', true), eb('i.id', 'is', null)]))
      .where((eb) => eb.or([eb('n.id', 'is', null), eb('n.status', '!=', 'issued')])).execute();
    for (const c of claims) add({ graveId: c.grave_id, kind: 'claim', due: c.assess_years === null ? null : lastDayToAssess(c.arose_on, c.assess_years), action: 'notice', refId: c.id, values: { text: c.text, arose: c.arose_on, ...(c.amount_cents === null ? { purpose: c.purpose! } : { cents: String(c.amount_cents) }) } });
  }
  if (wants('payment')) {
    const paid = sql<number>`coalesce((select sum(p.cents) from payment p where p.notice_id = n.id), 0)::int`;
    const notices = await db.selectFrom('fee_notice as n').innerJoin('grave as g', 'g.id', 'n.grave_id').innerJoin('statute as s', 's.id', 'g.statute_id').select(['n.id', 'n.grave_id', 'n.year', 'n.number', 'n.due_on', 's.collect_years', sql<number>`n.total_cents - ${paid}`.as('open')])
      .where('n.organization_id', '=', organizationId).where('n.status', '=', 'issued').where(sql<boolean>`n.total_cents > ${paid}`).execute();
    for (const n of notices) add({ graveId: n.grave_id, kind: 'payment', due: n.due_on, action: 'payment', refId: n.id, values: { number: `${n.year}/${String(n.number).padStart(3, '0')}`, cents: String(n.open), ...(n.collect_years !== null && { collect: lastDayToCollect(n.due_on!, n.collect_years) }) } });
  }
  if (wants('refund')) {
    // Money on a cancelled notice, or more than a notice asks for, belongs to whoever paid it.
    const paid = sql<number>`coalesce((select sum(p.cents) from payment p where p.notice_id = n.id), 0)::int`;
    const due = sql<number>`case n.status when 'issued' then n.total_cents else 0 end`;
    const notices = await db.selectFrom('fee_notice as n').select(['n.id', 'n.grave_id', 'n.year', 'n.number', 'n.status', sql<number>`${paid} - ${due}`.as('over'), sql<string>`greatest(n.cancelled_on, (select max(p.paid_on) from payment p where p.notice_id = n.id))::text`.as('since')])
      .where('n.organization_id', '=', organizationId).where('n.status', '!=', 'draft').where(sql<boolean>`${paid} > ${due}`).execute();
    for (const n of notices) add({ graveId: n.grave_id, kind: 'refund', due: n.since, action: 'payment', refId: n.id, values: { number: `${n.year}/${String(n.number).padStart(3, '0')}`, cents: String(n.over), ...(n.status === 'cancelled' && { cancelled: 'true' }) } });
  }
  if (wants('check') || wants('defect')) {
    const markers = await db.selectFrom('marker as m').leftJoinLateral((eb) => eb.selectFrom('marker_check as c').select(['c.checked_on', 'c.result', 'c.fix_until']).whereRef('c.marker_id', '=', 'm.id').orderBy('c.checked_on', 'desc').orderBy('c.id', 'desc').limit(1).as('c'), (j) => j.onTrue())
      .select(['m.id', 'm.grave_id', 'c.checked_on', 'c.result', 'c.fix_until']).where('m.organization_id', '=', organizationId).where('m.removed_on', 'is', null).execute();
    for (const m of markers) {
      add({ graveId: m.grave_id, kind: 'check', due: m.checked_on ? addMonthsKeepDay(m.checked_on, 12) : today, action: 'check', refId: m.id, values: m.checked_on ? { last: m.checked_on } : {} });
      if (m.checked_on && m.result !== 'ok') add({ graveId: m.grave_id, kind: 'defect', due: m.fix_until ?? m.checked_on, action: 'check', refId: m.id, values: { last: m.checked_on, result: m.result!, ...(!m.fix_until && { open: 'true' }) } });
    }
  }
  if (wants('restrict')) {
    // The first period of each grave; the next one shows once that is done.
    const ended = Map.groupBy(await endedPeriods(db, organizationId, facts, today), (e) => e.graveId);
    for (const [graveId, [e]] of ended) add({ graveId, kind: 'restrict', due: e!.due, action: 'restrict', values: { over: e!.over, ...(e!.cleared && { cleared: e!.cleared }) } });
  }

  // These kinds are read for the whole organisation; the filter of the graves applies here.
  const shown = rows.filter((r) => facts.has(r.graveId));
  const numbers = new Map((await db.selectFrom('grave').select(['id', 'number']).where('organization_id', '=', organizationId).where(sql<boolean>`id = any(${[...new Set(shown.map((r) => r.graveId))]}::uuid[])`).execute()).map((g) => [g.id, g.number]));
  // From the day of a clearing on it may be done, it does not have to be.
  const overdue = (r: Row) => r.kind !== 'clear' && r.due !== null && r.due < today;
  const rank = (d: Deadline) => (d.kind === 'gap' ? 0 : d.overdue ? 1 : d.due ? 2 : 3);
  return shown.map((r): Deadline => {
    const f = facts.get(r.graveId)!;
    return { key: `${r.kind}:${r.refId ?? r.graveId}`, kind: r.kind, grave: { id: r.graveId, number: numbers.get(r.graveId)! }, cemeteryId: f.cemetery_id, status: { ...f.status, note: null }, due: r.due, overdue: overdue(r), action: r.action, values: r.values ?? {}, refId: r.refId ?? null };
  }).sort((a, b) => rank(a) - rank(b) || (a.due ?? '').localeCompare(b.due ?? '') || a.grave.number.localeCompare(b.grave.number, 'de', { numeric: true }) || a.key.localeCompare(b.key));
}


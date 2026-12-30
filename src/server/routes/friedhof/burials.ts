import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { sql, type Selectable, type Updateable } from 'kysely';
import { z } from 'zod';
import { restUntil } from '../../../shared/friedhof/clocks.ts';
import { idParam, TIME_LIMIT_CHECKS, type BurialException } from '../../../shared/friedhof/common.ts';
import { burial, burialInput, burialList, burialPatch, burialQuery, checklistInput, correctInput, moveInput, moveResult, registerInput, registerNumber, registerResult, type Burial, type BurialRow } from '../../../shared/friedhof/burials.ts';
import { date } from '../../../shared/persons.ts';
import { audit, diffOf } from '../../audit.ts';
import { requireActor } from '../../auth/session.ts';
import { config } from '../../config.ts';
import type { Db } from '../../db.ts';
import { storeClaims } from '../../friedhof/claims.ts';
import { hiddenBurialFields, openRow, peopleByIds, restrictedEntry, seesPeople, seesRestricted, visiblePlan } from '../../friedhof/access.ts';
import { isAgent } from '../../friedhof/agentGate.ts';
import { ageAt, burialPlan, DATE_COLUMNS, dateConflicts, openChecks, restRuleFor } from '../../friedhof/plan.ts';
import { calculationChanged, refusal } from '../../friedhof/refusals.ts';
import { writeRight } from '../../friedhof/rightsWrite.ts';
import type { BurialTable } from '../../friedhof/tables.ts';
import { assertIfMatch, setETag, versionOf } from '../../http/concurrency.ts';
import { notFound, Problem } from '../../http/problem.ts';
import { renderConfirmation } from '../../pdf/friedhof/confirmation.ts';
import { can, requirePermission, requirePerson, requireStepUp, RESTRICTABLE_FIELDS, type Actor } from '../../policy.ts';
import { orgToday } from '../../tenant.ts';
import { addressLines } from '../persons.ts';

/** Burials: draft, register entry, correction, move (design.md §2 and §3.4). */
const tags = ['graves'];

type Row = Selectable<BurialTable>;
const snake = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const camel = (k: string) => k.replace(/_(\w)/g, (_, c: string) => c.toUpperCase());
/** Columns that say who the deceased was or name relatives: empty for everyone but the management once an entry is restricted. */
export const NAMING = ['last_name', 'first_names', 'birth_name', 'sex', 'birth_date', 'birth_text', 'birth_place', 'death_place', 'last_address', 'religion', 'infectious', 'registry_office', 'registry_number', 'note', 'client', 'client_relation', 'undertaker', 'holder', 'holder_consent_on'] as const;
export const nameOf = (r: Pick<Row, 'first_names' | 'last_name'>) => [r.first_names, r.last_name].filter(Boolean).join(' ') || null;

/** Religion only while the operator records it, the infection note only under the Bavarian rules (design §1.5). */
async function optionalFields(db: Db, cemeteryId: string) {
  const c = await db.selectFrom('cemetery as c').innerJoin('statute as s', 's.id', 'c.statute_id').leftJoin('friedhof_settings as f', 'f.organization_id', 'c.organization_id').select(['s.land', 'f.religion_enabled']).where('c.id', '=', cemeteryId).executeTakeFirstOrThrow();
  return { religion: c.religion_enabled === true, infectious: c.land === 'BY' };
}
/** What this reader does not get of any burial of the cemetery. */
export async function hiddenColumns(db: Db, actor: Actor, cemeteryId: string): Promise<Set<string>> {
  const hidden = hiddenBurialFields(actor);
  // The date "as written" is the same information.
  if (hidden.has('birth_date')) hidden.add('birth_text');
  const optional = await optionalFields(db, cemeteryId);
  if (!optional.religion) hidden.add('religion');
  if (!optional.infectious) hidden.add('infectious');
  if (!seesPeople(actor)) for (const c of ['client', 'client_relation', 'undertaker', 'holder', 'holder_consent_on']) hidden.add(c);
  return hidden;
}

const rowDto = (r: Row, grave: string | undefined, named: boolean): BurialRow => ({
  id: r.id, status: r.status, cemeteryId: r.cemetery_id, grave: r.grave_id ? { id: r.grave_id, number: grave ?? '' } : null, placeNo: r.place_no, name: named ? nameOf(r) : null, kind: r.kind,
  buriedOn: r.buried_on, buriedText: r.buried_text, registerNo: registerNumber(r.register_year, r.register_no), restUntil: r.rest_until, viaAgent: r.via_agent, removedOn: r.removed_on,
});

async function burialDto(db: Db, actor: Actor, r: Row): Promise<Burial> {
  const hidden = await hiddenColumns(db, actor, r.cemetery_id);
  const named = !r.restricted_at || seesRestricted(actor);
  if (!named) for (const c of NAMING) hidden.add(c);
  const show = <K extends string, V>(column: K, value: V) => (hidden.has(column) ? null : value);
  const corrections = await db.selectFrom('register_correction as c').leftJoin('app_user as u', 'u.id', 'c.created_by').select(['c.id', 'c.reason', 'c.changed', 'c.created_at', 'u.name']).where('c.burial_id', '=', r.id).orderBy('c.created_at').orderBy('c.id').execute();
  const changes = corrections.map((c) => Object.entries(c.changed as Record<string, [unknown, unknown]>));
  const graves = await graveNumbers(db, [r.grave_id, ...changes.flat().filter(([k]) => k === 'grave_id').flatMap(([, v]) => v as (string | null)[])]);
  const people = await peopleByIds(db, actor, [r.client_person_id, r.undertaker_person_id, r.holder_person_id]);
  const person = (column: string, id: string | null) => show(column, (id && people.get(id)) || null);
  return {
    ...rowDto(r, graves.get(r.grave_id ?? ''), named), origin: r.origin, legacyNo: r.legacy_no,
    lastName: show('last_name', r.last_name), firstNames: show('first_names', r.first_names), birthName: show('birth_name', r.birth_name), sex: show('sex', r.sex), birthDate: show('birth_date', r.birth_date), birthText: show('birth_text', r.birth_text), birthPlace: show('birth_place', r.birth_place),
    diedOn: r.died_on, diedText: r.died_text, deathPlace: show('death_place', r.death_place), lastAddress: show('last_address', r.last_address), religion: show('religion', r.religion), infectious: show('infectious', r.infectious),
    deathAt: r.death_at?.toISOString() ?? null, establishedAt: r.established_at?.toISOString() ?? null, crematedOn: r.cremated_on, buriedTime: r.buried_time?.slice(0, 5) ?? null, firstBuriedOn: r.first_buried_on, restYears: r.rest_years, restSource: r.rest_source,
    proofKind: r.proof_kind, proofShownOn: r.proof_shown_on, proofSeenBy: r.proof_seen_by, registryOffice: show('registry_office', r.registry_office), registryNumber: show('registry_number', r.registry_number),
    exceptions: r.exceptions, checklist: r.checklist,
    client: person('client', r.client_person_id), clientRelation: show('client_relation', r.client_relation), undertaker: person('undertaker', r.undertaker_person_id), holder: person('holder', r.holder_person_id), holderConsentOn: show('holder_consent_on', r.holder_consent_on), announcedOn: r.announced_on, note: show('note', r.note),
    registeredAt: r.registered_at?.toISOString() ?? null, movedFromId: r.moved_from_id, removedTo: r.removed_to, removalAuthority: r.removal_authority, removalReference: r.removal_reference, removalDecidedOn: r.removal_decided_on, clearedOn: r.cleared_on,
    updatedAt: r.updated_at.toISOString(), hidden: [...hidden].map(camel),
    corrections: corrections.map((c, i) => ({
      id: c.id, reason: named ? c.reason : '', createdAt: c.created_at.toISOString(), createdBy: c.name,
      changed: Object.fromEntries(changes[i]!.filter(([k]) => !hidden.has(k)).map(([k, v]) => (k === 'grave_id' ? ['grave', v.map((g) => (g ? (graves.get(g as string) ?? null) : null)) as [unknown, unknown]] : [camel(k), v]))),
    })),
    plan: r.status === 'draft' ? visiblePlan(actor, await burialPlan(db, r)) : null,
  };
}

export async function graveNumbers(db: Db, ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((x): x is string => !!x))];
  return new Map(wanted.length ? (await db.selectFrom('grave').select(['id', 'number']).where('id', 'in', wanted).execute()).map((g) => [g.id, g.number]) : []);
}

/** The entry for a write. The grave is locked first, like everywhere else; a draft that changed its grave in between is read again by the caller's user. */
async function lockBurial(tx: Db, actor: Actor, id: string): Promise<Row> {
  const seen = await openRow(tx, actor, 'burial', id, 'graves', 'write');
  if (seen.grave_id) await openRow(tx, actor, 'grave', seen.grave_id, 'graves', 'write', { lock: true });
  const r = await openRow(tx, actor, 'burial', id, 'graves', 'write', { lock: true });
  if (r.grave_id !== seen.grave_id) throw calculationChanged();
  return r;
}
const restNeeded = (title: string) => new Problem(422, 'rest-needed', title, 'Gib die Jahre der Ruhezeit mit an, auch wenn sie gleich bleiben.', { errors: [{ field: 'changes.restYears', message: 'Bitte die Jahre der Ruhezeit angeben.' }] });

/**
 * An entry that belonged to another grave leaves behind what its registration did there: a right granted, extended or
 * transferred, and claims. The person is shown both and says what becomes of the open claims; the right is corrected at its grave.
 */
async function assertNothingLeft(tx: Db, actor: Actor, b: Row, openClaims: 'keep' | 'drop' | undefined) {
  const events = await tx.selectFrom('usage_right_event').select(['kind', 'new_ends_on']).where('burial_id', '=', b.id).orderBy('id').execute();
  const claims = await tx.selectFrom('fee_line as l').select(['l.id', 'l.text', 'l.amount_cents', 'l.notice_id']).where('l.burial_id', '=', b.id).where('l.dropped_on', 'is', null).orderBy('l.id').execute();
  if (!events.length && !claims.length) return;
  if (!openClaims) {
    throw new Problem(409, 'grave-left-behind', 'An dem alten Grab bleibt etwas zurück.', 'Durch diese Beisetzung kamen dort ein Recht oder Gebühren dazu. Sag, was mit den offenen Gebühren geschieht, und berichtige das Recht danach am alten Grab.', {
      left: {
        graveId: b.grave_id, right: events.map((e) => ({ kind: e.kind, endsOn: e.new_ends_on })),
        claims: can(actor, 'fees', 'read') ? claims.map((c) => ({ id: c.id, text: c.text, amountCents: c.amount_cents, open: c.notice_id === null })) : null,
      },
    });
  }
  if (openClaims === 'keep') return;
  requirePermission(actor, 'fees', 'write');
  for (const c of claims.filter((x) => x.notice_id === null)) {
    const drop_reason = 'Die Beisetzung war am falschen Grab eingetragen.';
    await tx.updateTable('fee_line').set({ dropped_on: await orgToday(tx, actor.organizationId), drop_reason }).where('id', '=', c.id).execute();
    await audit(tx, actor.organizationId, actor, { action: 'fee_line.dropped', entityType: 'fee_line', entityId: c.id, diff: { reason: [null, drop_reason], amountCents: [c.amount_cents, null] } });
  }
}
const notRegistered = () => new Problem(409, 'not-registered', 'Diese Beisetzung steht noch nicht im Register.');

type Input = z.output<typeof burialPatch>;
/** Everything sent belongs to this cemetery and organisation, and this person may set it. Returns the columns to write. */
async function columnsOf(tx: Db, actor: Actor, cemeteryId: string, input: Input): Promise<Updateable<BurialTable>> {
  const hidden = hiddenBurialFields(actor);
  if (hidden.has('birth_date')) hidden.add('birth_text');
  for (const key of Object.keys(input)) if (hidden.has(snake(key))) throw new Problem(403, 'forbidden', 'Dafür fehlt Dir die Berechtigung.', undefined, { permission: `graves.field.${snake(key)}` });
  const optional = await optionalFields(tx, cemeteryId);
  if (input.religion && !optional.religion) throw new Problem(422, 'religion-off', 'Religion wird hier nicht erfasst.', 'Die Leitung kann das Feld unter Einstellungen → Friedhofsverwaltung einschalten.');
  if (typeof input.infectious === 'boolean' && !optional.infectious) throw new Problem(422, 'infectious-off', 'Diesen Hinweis gibt es nur mit einer Satzung für Bayern.');
  if (input.graveId && !(await tx.selectFrom('grave').select('id').where('id', '=', input.graveId).where('cemetery_id', '=', cemeteryId).executeTakeFirst())) throw notFound('Grab');
  const people = [...new Set([input.clientPersonId, input.undertakerPersonId, input.holderPersonId].filter((x): x is string => !!x))];
  if (people.length) {
    const found = await tx.selectFrom('person').select('id').where('organization_id', '=', actor.organizationId).where('anonymised_at', 'is', null).where('id', 'in', people).execute();
    if (found.length < people.length) throw notFound('Person');
  }
  return Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined).map(([k, v]) => [snake(k), k === 'exceptions' ? JSON.stringify(v) : v]));
}

/** Only what really differs; moments are compared as moments. */
function changedOnly(before: Row, set: Updateable<BurialTable>): Updateable<BurialTable> {
  const same = (a: unknown, b: unknown) => (a instanceof Date ? typeof b === 'string' && a.getTime() === Date.parse(b) : typeof a === 'object' && a !== null ? JSON.stringify(a) === b : typeof a === 'string' && /^\d\d:\d\d:00$/.test(a) ? a.slice(0, 5) === b : a === b);
  return Object.fromEntries(Object.entries(set).filter(([k, v]) => !same(before[k as keyof Row], v)));
}
const MASKED = new Set<string>([...RESTRICTABLE_FIELDS, 'birth_text']);
const diff = (before: Row, set: Updateable<BurialTable>) => diffOf(before as unknown as Record<string, unknown>, set as Record<string, unknown>, MASKED);

/** The trigger writes the correction with this reason and person. */
const because = (tx: Db, actor: Actor, reason: string) => sql`select set_config('fh.reason', ${reason}, true), set_config('fh.user', ${actor.userId}, true)`.execute(tx);

/** Refuses days that cannot be. `set`: only when one of them is written, so that an old entry with a gap in its story can still get another name. */
async function assertDates(tx: Db, b: Partial<Row>, organizationId: string, set?: object) {
  if (set && !Object.keys(set).some((k) => DATE_COLUMNS.includes(k))) return;
  const { time_zone } = await tx.selectFrom('organization').select('time_zone').where('id', '=', organizationId).executeTakeFirstOrThrow();
  const errors = dateConflicts(b, await orgToday(tx, organizationId), time_zone);
  if (errors.length) throw refusal('burial_dates', 'Sieh die markierten Tage noch einmal an.', { errors });
}

/** Years a statute gives an entry, null when it has no rule or the facts are missing. */
async function ruleYears(tx: Db, b: Row) {
  if (!b.grave_id || !b.kind || !b.buried_on) return null;
  const g = await tx.selectFrom('grave').select(['statute_id', 'grave_type_id']).where('id', '=', b.grave_id).executeTakeFirstOrThrow();
  const rules = await tx.selectFrom('rest_rule').selectAll().where('statute_id', '=', g.statute_id).execute();
  return restRuleFor(rules, { graveTypeId: g.grave_type_id, kind: b.kind, age: b.birth_date && b.died_on ? ageAt(b.birth_date, b.died_on) : null, day: b.buried_on })?.years ?? null;
}

export const burialsRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  app.get('/burials', { schema: { tags, summary: 'Beisetzungen', querystring: burialQuery, response: { 200: burialList } } }, async (req) => {
    const actor = requireActor(req);
    requirePermission(actor, 'graves', 'read');
    const { cemeteryId, status, from, to, q, cursor, limit } = req.query;
    // Drafts without a day come first, old entries without one last.
    const day = sql<string>`coalesce(b.buried_on, case b.status when 'draft' then 'infinity'::date else '-infinity'::date end)`;
    const [, at, id] = cursor ? (/^(-?infinity|\d{4}-\d\d-\d\d)_([0-9a-f-]{36})$/.exec(cursor) ?? []) : [];
    if (cursor && !(at && (at.endsWith('infinity') || date.safeParse(at).success) && z.uuid().safeParse(id).success)) throw new Problem(400, 'validation', 'Die Eingaben sind nicht gültig.');
    const like = q && `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = await db.selectFrom('burial as b').leftJoin('grave as g', 'g.id', 'b.grave_id').selectAll('b').select(['g.number', sql<string>`${day}::text`.as('sort_day')])
      .where('b.organization_id', '=', actor.organizationId)
      .$if(!!cemeteryId, (x) => x.where('b.cemetery_id', '=', cemeteryId!))
      .$if(!!status, (x) => x.where('b.status', '=', status!))
      .$if(!!from, (x) => x.where('b.buried_on', '>=', from!))
      .$if(!!to, (x) => x.where('b.buried_on', '<=', to!))
      .$if(!!like, (x) => x.where((eb) => eb.or([
        // A match would tell the name of a restricted entry.
        eb.and([sql<boolean>`lower(coalesce(b.last_name, '') || ' ' || coalesce(b.first_names, '') || ' ' || coalesce(b.birth_name, '')) like ${like}`, ...(seesRestricted(actor) ? [] : [eb('b.restricted_at', 'is', null)])]),
        sql<boolean>`lower(g.number) like ${like}`,
      ])))
      .$if(!!cursor, (x) => x.where(sql<boolean>`(${day}, b.id) < (${at}::date, ${id}::uuid)`))
      .orderBy(day, 'desc').orderBy('b.id', 'desc').limit(limit + 1).execute();
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return { items: page.map((r) => rowDto(r, r.number ?? undefined, !r.restricted_at || seesRestricted(actor))), nextCursor: rows.length > limit && last ? `${last.sort_day}_${last.id}` : null };
  });

  app.post('/burials', { schema: { tags, summary: 'Beisetzung vorbereiten (Entwurf)', body: burialInput, response: { 201: burial } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePermission(actor, 'graves', 'write');
    const { cemeteryId, ...input } = req.body;
    const row = await db.transaction().execute(async (tx) => {
      const c = await openRow(tx, actor, 'cemetery', cemeteryId, 'graves', 'write');
      const set = await columnsOf(tx, actor, c.id, input);
      await assertDates(tx, set as Partial<Row>, actor.organizationId);
      const { checklist } = await tx.selectFrom('statute').select('checklist').where('id', '=', c.statute_id).executeTakeFirstOrThrow();
      const r = await tx.insertInto('burial').values({ ...(set as object), organization_id: actor.organizationId, cemetery_id: c.id, checklist: JSON.stringify(checklist.map((text) => ({ text, doneOn: null }))), via_agent: isAgent(actor) }).returningAll().executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'burial.created', entityType: 'burial', entityId: r.id, diff: { graveId: [null, r.grave_id] } });
      return r;
    });
    reply.status(201);
    setETag(reply, versionOf(row.updated_at));
    return burialDto(db, actor, row);
  });

  app.get('/burials/:id', { schema: { tags, summary: 'Eine Beisetzung; ein Entwurf mit seinem Plan', params: idParam, response: { 200: burial } } }, async (req, reply) => {
    const actor = requireActor(req);
    const row = await openRow(db, actor, 'burial', req.params.id, 'graves', 'read');
    setETag(reply, versionOf(row.updated_at));
    return burialDto(db, actor, row);
  });

  app.patch('/burials/:id', { schema: { tags, summary: 'Entwurf ändern (If-Match)', params: idParam, body: burialPatch, response: { 200: burial } } }, async (req, reply) => {
    const actor = requireActor(req);
    const row = await db.transaction().execute(async (tx) => {
      const before = await openRow(tx, actor, 'burial', req.params.id, 'graves', 'write', { lock: true });
      if (before.status !== 'draft') throw refusal('register_fixed');
      assertIfMatch(req, versionOf(before.updated_at));
      const set = changedOnly(before, await columnsOf(tx, actor, before.cemetery_id, req.body));
      if (!Object.keys(set).length) return before;
      await assertDates(tx, { ...before, ...set } as Row, actor.organizationId, set);
      const after = await tx.updateTable('burial').set({ ...set, ...(isAgent(actor) && { via_agent: true }) }).where('id', '=', before.id).returningAll().executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'burial.updated', entityType: 'burial', entityId: before.id, diff: diff(before, set) });
      return after;
    });
    setETag(reply, versionOf(row.updated_at));
    return burialDto(db, actor, row);
  });

  app.delete('/burials/:id', { schema: { tags, summary: 'Entwurf löschen', params: idParam, response: { 204: z.null() } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await db.transaction().execute(async (tx) => {
      const row = await openRow(tx, actor, 'burial', req.params.id, 'graves', 'write', { lock: true });
      if (row.status !== 'draft') throw refusal('register_fixed');
      await tx.deleteFrom('burial').where('id', '=', row.id).execute();
      await audit(tx, actor.organizationId, actor, { action: 'burial.deleted', entityType: 'burial', entityId: row.id, diff: { graveId: [row.grave_id, null] } });
    });
    return reply.status(204).send(null);
  });

  app.post('/burials/:id/register', { schema: { tags, summary: 'Ins Register eintragen, mit Recht und Ansprüchen', params: idParam, body: registerInput, response: { 200: registerResult } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const { expected, occupancyConfirmed, withoutDecision } = req.body;
    const done = await db.transaction().execute(async (tx) => {
      const row = await lockBurial(tx, actor, req.params.id);
      if (row.status !== 'draft') throw refusal('register_fixed');
      const plan = await burialPlan(tx, row);
      if (plan.expected !== expected) throw calculationChanged({ plan: visiblePlan(actor, plan) });
      const open = openChecks(plan, withoutDecision);
      if (open.length) {
        const checks = { checks: open.map((c) => c.id) };
        const is = (id: string) => open.find((c) => c.id === id);
        if (is('rules')) throw refusal('rules_open', undefined, checks);
        if (is('day')?.values.future) throw refusal('future_day', undefined, checks);
        if (is('place_occupied')) throw refusal('place_occupied', undefined, checks);
        if (open.every((c) => c.result === 'needs-decision')) throw new Problem(409, 'decision-needed', 'Hier fehlt die Entscheidung einer Behörde.', 'Trag Behörde, Tag und Aktenzeichen ein. Bei einer überschrittenen Frist geht es auch ausdrücklich ohne.', checks);
        throw refusal('burial_incomplete', undefined, checks);
      }

      await assertDates(tx, row, actor.organizationId);
      const undecided: BurialException[] = plan.checks.filter((c) => c.result === 'needs-decision' && (TIME_LIMIT_CHECKS as readonly string[]).includes(c.id))
        .map((c) => ({ check: c.id as BurialException['check'], authority: null, decidedOn: null, reference: null, note: null, withoutDecision: true }));
      const after = await tx.updateTable('burial').set({
        status: 'registered', registered_by: actor.userId, rest_years: plan.rest.years, rest_until: plan.rest.until, rest_source: plan.rest.source,
        ...(undecided.length && { exceptions: JSON.stringify([...row.exceptions, ...undecided]) }),
      }).where('id', '=', row.id).returningAll().executeTakeFirstOrThrow();
      const registerNo = registerNumber(after.register_year, after.register_no);
      await audit(tx, actor.organizationId, actor, { action: 'burial.registered', entityType: 'burial', entityId: row.id, diff: { registerNo: [null, registerNo], restUntil: [null, after.rest_until], ...(undecided.length && { withoutDecision: [null, undecided.map((e) => e.check)] }) } });

      // The right: first it passes to the new holder, then it grows, each with its own line of history.
      const graveId = row.grave_id!;
      const common = { happenedOn: row.buried_on!, burialId: row.id };
      let rightId = plan.right.rightId;
      const events = new Map<string, string>();
      if (!rightId && (plan.right.action === 'first' || row.holder_person_id)) {
        // A grave without a right of its own still has someone who looks after it.
        const g = await writeRight(tx, actor, { ...common, kind: 'granted', graveId, holderId: row.holder_person_id, startsOn: row.buried_on, endsOn: plan.right.newEnd, calculation: { rest: plan.rest } });
        rightId = g.right.id;
        events.set('grant', g.event.id);
      } else if (rightId) {
        if (plan.right.transferTo) await writeRight(tx, actor, { ...common, kind: 'transferred', rightId, holderId: plan.right.transferTo });
        if (plan.right.extension) events.set('extension', (await writeRight(tx, actor, { ...common, kind: 'extended', rightId, endsOn: plan.right.extension.newEnd, calculation: plan.right.extension })).event.id);
      }

      const lines = plan.lines ?? [];
      await storeClaims(tx, actor, { graveId, burialId: row.id, day: plan.aroseOn ?? row.buried_on!, eventOf: (purpose) => events.get(purpose) ?? null }, lines);

      if (occupancyConfirmed) {
        const known = await tx.updateTable('grave').set({ occupancy_known: true }).where('id', '=', graveId).where('occupancy_known', '=', false).returning('id').executeTakeFirst();
        if (known) await audit(tx, actor.organizationId, actor, { action: 'grave.updated', entityType: 'grave', entityId: graveId, diff: { occupancyKnown: [false, true] } });
      }
      return { row: after, rightId, claims: lines.length };
    });
    setETag(reply, versionOf(done.row.updated_at));
    return { burial: await burialDto(db, actor, done.row), rightId: done.rightId, claims: done.claims };
  });

  app.post('/burials/:id/correct', { schema: { tags, summary: 'Eintrag berichtigen; der alte Stand bleibt sichtbar', params: idParam, body: correctInput, response: { 200: burial } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const { reason, changes, openClaims } = req.body;
    const row = await db.transaction().execute(async (tx) => {
      const before = await lockBurial(tx, actor, req.params.id);
      if (before.status === 'draft') throw notRegistered();
      if (before.restricted_at && !seesRestricted(actor)) throw restrictedEntry();
      const set = changedOnly(before, await columnsOf(tx, actor, before.cemetery_id, changes));
      if (!Object.keys(set).length) throw new Problem(422, 'nothing-changed', 'Das steht schon genau so im Register.');
      if (set.buried_on && set.buried_on > (await orgToday(tx, actor.organizationId))) throw refusal('future_day');
      await assertDates(tx, { ...before, ...set } as Row, actor.organizationId, set);
      // Another kind, another rest period: nobody may forget that a coffin rests longer than an urn.
      const stated = changes.restYears !== undefined || changes.restUntil !== undefined;
      if (!stated && set.kind && before.kind) throw restNeeded('Mit der Art der Beisetzung kann sich die Ruhezeit ändern.');
      // Age and grave type pick the rule too; where the rule stays the same nobody is asked.
      if (!stated && ['birth_date', 'died_on', 'grave_id'].some((c) => c in set) && (await ruleYears(tx, { ...before, ...set } as Row)) !== (await ruleYears(tx, before))) throw restNeeded('Mit dieser Angabe ändert sich die Ruhezeit nach der Satzung.');
      if (set.grave_id) await assertNothingLeft(tx, actor, before, openClaims);
      // The end follows the day and the years, unless someone states it. A moved entry keeps the clock of the first burial.
      if (changes.restUntil === undefined && !before.moved_from_id && ['buried_on', 'first_buried_on', 'rest_years'].some((c) => c in set)) {
        const next = { ...before, ...set } as Row;
        const from = next.first_buried_on ?? next.buried_on;
        const { rest_end_rule: rule } = await tx.selectFrom('statute as s').innerJoin('cemetery as c', 'c.statute_id', 's.id').select('s.rest_end_rule').where('c.id', '=', before.cemetery_id).executeTakeFirstOrThrow();
        if (from && next.rest_years !== null && rule) set.rest_until = restUntil(from, next.rest_years, rule);
      }
      await because(tx, actor, reason);
      const after = await tx.updateTable('burial').set(set).where('id', '=', before.id).returningAll().executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'burial.corrected', entityType: 'burial', entityId: before.id, diff: { reason: [null, reason], ...diff(before, set) } });
      // Whoever was moved since rests on under the same clock, so a corrected end counts there too.
      if (after.rest_until !== before.rest_until) {
        for (let id: string | undefined = after.id; id;) {
          const next: { id: string } | undefined = await tx.updateTable('burial').set({ rest_until: after.rest_until, rest_years: after.rest_years }).where('moved_from_id', '=', id).returning('id').executeTakeFirst();
          if (next) await audit(tx, actor.organizationId, actor, { action: 'burial.corrected', entityType: 'burial', entityId: next.id, diff: { reason: [null, reason], rest_until: [before.rest_until, after.rest_until] } });
          id = next?.id;
        }
      }
      return after;
    });
    setETag(reply, versionOf(row.updated_at));
    return burialDto(db, actor, row);
  });

  app.post('/burials/:id/move', { schema: { tags, summary: 'Umbettung eintragen', params: idParam, body: moveInput, response: { 200: moveResult } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await openRow(db, actor, 'burial', req.params.id, 'graves', 'write');
    requireStepUp(actor);
    const b = req.body;
    const { from, to } = await db.transaction().execute(async (tx) => {
      const seen = await openRow(tx, actor, 'burial', req.params.id, 'graves', 'write');
      // Both graves in one order, so that two moves in opposite directions wait for each other.
      const graves = [...new Set([seen.grave_id, 'graveId' in b ? b.graveId : null].filter((x): x is string => !!x))].sort();
      const locked = new Map<string, Awaited<ReturnType<typeof openRow<'grave'>>>>();
      for (const id of graves) locked.set(id, await openRow(tx, actor, 'grave', id, 'graves', 'write', { lock: true }));
      const old = await lockBurial(tx, actor, req.params.id);
      if (old.status === 'draft') throw notRegistered();
      if (old.restricted_at && !seesRestricted(actor)) throw restrictedEntry();
      if (old.removed_on) throw new Problem(409, 'already-moved', 'Der Eintrag wurde schon umgebettet.');
      if (old.cleared_on) throw new Problem(409, 'grave-cleared', 'Dieses Grab wurde schon geräumt.');
      if (b.removedOn > (await orgToday(tx, actor.organizationId)) || b.decidedOn > b.removedOn) throw new Problem(422, 'move-days', 'Die Tage passen nicht zusammen.', 'Zuerst entscheidet die Behörde, dann wird umgebettet, und erst danach steht es im Register.');
      if (old.buried_on && b.removedOn < old.buried_on) throw refusal('burial_dates');

      const target = 'graveId' in b ? locked.get(b.graveId)! : null;
      let where = 'destination' in b ? b.destination : '';
      if (target && 'placeNo' in b) {
        if (!old.kind) throw new Problem(409, 'kind-unknown', 'Bei diesem Eintrag fehlt, ob es ein Sarg oder eine Urne ist.', 'Berichtige ihn zuerst, dann kannst Du die Umbettung eintragen.');
        const { name } = await tx.selectFrom('cemetery').select('name').where('id', '=', target.cemetery_id).executeTakeFirstOrThrow();
        where = `${name}, Grab ${target.number}, Stelle ${b.placeNo}`;
        const type = await tx.selectFrom('grave_type').select('has_right').where('id', '=', target.grave_type_id).executeTakeFirstOrThrow();
        const right = await tx.selectFrom('usage_right').select('ends_on').where('grave_id', '=', target.id).where('closed_on', 'is', null).executeTakeFirst();
        if (type.has_right && !target.permanent_rest && (!right || (old.rest_until && (right.ends_on ?? '') < old.rest_until))) {
          throw refusal('right_before_rest', 'Vergib oder verlängere zuerst das Recht am neuen Grab, dann trag die Umbettung ein.');
        }
      }
      await because(tx, actor, `Umbettung: ${where}`.slice(0, 500));
      const from = await tx.updateTable('burial').set({ removed_on: b.removedOn, removed_to: where.slice(0, 300), removal_authority: b.authority, removal_reference: b.reference, removal_decided_on: b.decidedOn }).where('id', '=', old.id).returningAll().executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'burial.moved', entityType: 'burial', entityId: old.id, diff: { removedOn: [null, b.removedOn], removedTo: [null, from.removed_to] } });
      if (!target || !('placeNo' in b)) return { from, to: null };

      const kept = Object.fromEntries((['last_name', 'first_names', 'birth_name', 'sex', 'birth_date', 'birth_text', 'birth_place', 'died_on', 'died_text', 'death_place', 'last_address', 'religion', 'infectious', 'kind', 'death_at', 'established_at', 'cremated_on',
        'rest_years', 'rest_until', 'rest_source', 'proof_kind', 'proof_shown_on', 'proof_seen_by', 'registry_office', 'registry_number', 'announced_on', 'client_person_id', 'client_relation', 'undertaker_person_id', 'note'] as const).map((c) => [c, old[c]]));
      const to = await tx.insertInto('burial').values({
        ...kept, organization_id: actor.organizationId, cemetery_id: target.cemetery_id, grave_id: target.id, place_no: b.placeNo, status: 'registered', registered_by: actor.userId,
        buried_on: b.removedOn, first_buried_on: old.first_buried_on ?? old.buried_on, moved_from_id: old.id,
      }).returningAll().executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'burial.registered', entityType: 'burial', entityId: to.id, diff: { registerNo: [null, registerNumber(to.register_year, to.register_no)], movedFromId: [null, old.id], restUntil: [null, to.rest_until] } });
      return { from, to };
    });
    return { from: await burialDto(db, actor, from), to: to && (await burialDto(db, actor, to)) };
  });

  app.put('/burials/:id/checklist', { schema: { tags, summary: 'Punkte der Checkliste abhaken', params: idParam, body: checklistInput, response: { 200: burial } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const row = await db.transaction().execute(async (tx) => {
      const before = await openRow(tx, actor, 'burial', req.params.id, 'graves', 'write', { lock: true });
      // The whole list is replaced: a client that sends its version does not undo what someone else ticked.
      if (req.headers['if-match']) assertIfMatch(req, versionOf(before.updated_at));
      const after = await tx.updateTable('burial').set({ checklist: JSON.stringify(req.body.items) }).where('id', '=', before.id).returningAll().executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'burial.updated', entityType: 'burial', entityId: before.id, diff: { checklist: [before.checklist, req.body.items] } });
      return after;
    });
    setETag(reply, versionOf(row.updated_at));
    return burialDto(db, actor, row);
  });

  app.get('/burials/:id/confirmation.pdf', { schema: { tags, summary: 'Bestätigung der Beisetzung als PDF', params: idParam } }, async (req, reply) => {
    const actor = requireActor(req);
    const row = await openRow(db, actor, 'burial', req.params.id, 'graves', 'read');
    if (row.status === 'draft') throw notRegistered();
    if (row.restricted_at && !seesRestricted(actor)) throw restrictedEntry();
    const org = await db.selectFrom('organization').selectAll().where('id', '=', actor.organizationId).executeTakeFirstOrThrow();
    const place = await db.selectFrom('grave as g').innerJoin('grave_type as t', 't.id', 'g.grave_type_id').innerJoin('cemetery as c', 'c.id', 'g.cemetery_id').select(['g.number', 't.name as type', 't.anonymous', 'c.name as cemetery', 'c.city']).where('g.id', '=', row.grave_id!).executeTakeFirstOrThrow();
    const client = row.client_person_id && seesPeople(actor) ? await db.selectFrom('person').selectAll().where('id', '=', row.client_person_id).executeTakeFirst() : undefined;
    const pdf = await renderConfirmation({ org, date: await orgToday(db, actor.organizationId), recipientLines: client ? addressLines(client) : [], burial: row, birth: !(await hiddenColumns(db, actor, row.cemetery_id)).has('birth_date'), place, demo: config.demoMode || org.is_demo });
    return reply.header('content-type', 'application/pdf').header('content-disposition', 'attachment; filename="Bestaetigung-Beisetzung.pdf"').send(pdf);
  });
};

import { createHash } from 'node:crypto';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { sql, type Selectable } from 'kysely';
import { z } from 'zod';
import { formatDate } from '../../../shared/dates.ts';
import { firstEnd, forcedExtension, grantedTerm, voluntaryExtension } from '../../../shared/friedhof/clocks.ts';
import { idParam } from '../../../shared/friedhof/common.ts';
import { proposeLines, tariffOn, type FeeNeed } from '../../../shared/friedhof/fees.ts';
import { closeInput, correctRightInput, extendInput, extensionPreview, extensionQuery, holderInfo, holderInfoInput, right, rightInput, successorInput, transferInput, type ExtensionPreview, type Right } from '../../../shared/friedhof/rights.ts';
import { audit } from '../../audit.ts';
import { requireActor } from '../../auth/session.ts';
import type { Db } from '../../db.ts';
import { storeClaims } from '../../friedhof/claims.ts';
import { openRow, peopleByIds, restrictedEntry, seesPeople, seesRestricted } from '../../friedhof/access.ts';
import { factsOf } from '../../friedhof/facts.ts';
import { restRuleFor } from '../../friedhof/plan.ts';
import { calculationChanged, refusal } from '../../friedhof/refusals.ts';
import { writeRight } from '../../friedhof/rightsWrite.ts';
import type { GraveTable, UsageRightTable } from '../../friedhof/tables.ts';
import { notFound, Problem } from '../../http/problem.ts';
import { sendFile } from '../../http/upload.ts';
import { gravePaper } from '../../pdf/friedhof/letters.ts';
import { can, requirePerson, requireStepUp, restrictedFields, type Actor } from '../../policy.ts';
import { orgToday } from '../../tenant.ts';

/** Rights of use and their holders (design.md §2, lane l3). */
const tags = ['graves'];
type GraveRow = Selectable<GraveTable>;
type RightRow = Selectable<UsageRightTable>;

/** Rights of a grave with their history, the open one first. Names, free text and what is known about a holder only with persons:read; restricted ones for the management. */
async function rightsOf(db: Db, actor: Actor, graveId: string): Promise<Right[]> {
  const rows = await db.selectFrom('usage_right').selectAll().where('organization_id', '=', actor.organizationId).where('grave_id', '=', graveId).orderBy(sql`closed_on desc nulls first`).orderBy('id', 'desc').execute();
  if (!rows.length) return [];
  const events = await db.selectFrom('usage_right_event as e').leftJoin('app_user as u', 'u.id', 'e.created_by').selectAll('e').select('u.name as author').where('e.organization_id', '=', actor.organizationId).where('e.right_id', 'in', rows.map((r) => r.id)).orderBy('e.id', 'desc').execute();
  const people = await peopleByIds(db, actor, [...rows.flatMap((r) => [r.holder_person_id, r.successor_person_id]), ...events.flatMap((e) => [e.old_holder_id, e.new_holder_id])]);
  const holders = rows.map((r) => r.holder_person_id).filter((x): x is string => !!x);
  const infos = holders.length && seesPeople(actor) ? await db.selectFrom('holder_info').selectAll().where('person_id', 'in', holders).execute() : [];
  const words = seesPeople(actor) && !restrictedFields(actor, 'graves').has('note');
  return rows.map((r) => {
    const open = !r.restricted_at || seesRestricted(actor);
    const who = (id: string | null) => (open && id && people.get(id)) || null;
    const info = open ? infos.find((i) => i.person_id === r.holder_person_id) : undefined;
    return {
      id: r.id, graveId: r.grave_id, holder: who(r.holder_person_id), holderKnown: r.holder_person_id !== null, successor: who(r.successor_person_id), successorAgreedOn: r.successor_agreed_on,
      addressUnknownSince: info?.address_unknown_since ?? null, holderDiedOn: info?.died_on ?? null, holderNote: (words && info?.note) || null,
      startsOn: r.starts_on, endsOn: r.ends_on, endsText: r.ends_text, closedOn: r.closed_on, closedReason: r.closed_reason,
      events: events.filter((e) => e.right_id === r.id).map((e) => ({
        id: e.id, kind: e.kind, happenedOn: e.happened_on, oldEndsOn: e.old_ends_on, newEndsOn: e.new_ends_on, oldHolder: who(e.old_holder_id), newHolder: who(e.new_holder_id),
        burialId: e.burial_id, calculation: e.calculation, reason: open && words ? e.reason : null, createdAt: e.created_at.toISOString(), createdBy: e.author,
      })),
    };
  });
}

/** What the tariff in force on `day` asks for at this grave. */
async function claimsFor(tx: Db, g: GraveRow, need: FeeNeed, day: string) {
  const tariff = tariffOn(await tx.selectFrom('tariff').select(['id', 'valid_from']).where('statute_id', '=', g.statute_id).execute(), day);
  const items = tariff ? await tx.selectFrom('tariff_item').selectAll().where('tariff_id', '=', tariff.id).execute() : [];
  return { tariffId: tariff?.id ?? null, lines: proposeLines({ graveTypeId: g.grave_type_id, places: g.places, burialKind: null, permanent: g.permanent_rest !== null, needs: [need] }, tariff && { ...tariff, items }) };
}

async function confirmedStatute(tx: Db, g: GraveRow) {
  const s = await tx.selectFrom('statute').selectAll().where('id', '=', g.statute_id).executeTakeFirstOrThrow();
  if (!s.confirmed_at) throw refusal('rules_open');
  return s;
}

/** The calculation someone sees before extending. Never shorter than the rest period: where the chosen years do not reach its end, the forced extension of the statute counts. */
async function extensionOf(tx: Db, g: GraveRow, r: RightRow, years: number, today: string): Promise<ExtensionPreview> {
  if (r.closed_on) throw new Problem(409, 'right-closed', 'Dieses Nutzungsrecht ist beendet.');
  if (g.permanent_rest) throw refusal('grave_permanent');
  const s = await confirmedStatute(tx, g);
  const type = await tx.selectFrom('grave_type').select(['has_right', 'extendable']).where('id', '=', g.grave_type_id).executeTakeFirstOrThrow();
  if (type.has_right && !r.ends_on) throw new Problem(409, 'right-end-missing', 'Das Ende des Nutzungsrechts fehlt noch.', 'Trag es zuerst mit „Berichtigen“ ein.');
  const rest = (await factsOf(tx, g.organization_id, { graveIds: [g.id] }, today)).get(g.id)!.rest_until;
  const forced = r.ends_on && rest ? forcedExtension(r.ends_on, rest, { extension_end: s.extension_end!, extension_round: s.extension_round! }) : null;
  const wished = r.ends_on && years ? voluntaryExtension(r.ends_on, years) : null;
  const extension = forced && (!wished || wished.newEnd < rest!) ? forced : wished;
  if (r.ends_on && !extension) throw new Problem(422, 'extension-years', 'Das Nutzungsrecht reicht schon bis zum Ende der Ruhezeit.', 'Für eine längere Zeit gib die Jahre an.');
  // The day of difference between two ways of counting is no extension anybody has to be allowed.
  if (!extension || (!type.extendable && extension.months > 0)) throw new Problem(409, 'not-extendable', 'Bei dieser Grabart lässt sich das Recht nicht verlängern.', 'So steht es in der Satzung.');
  const [min, max] = [s.extension_min_years, s.extension_max_years];
  if (extension === wished && ((min && years < min) || (max && years > max))) {
    throw new Problem(422, 'extension-years', 'So lange darf eine Verlängerung nach der Satzung nicht sein.', `Erlaubt sind ${min ?? 1} bis ${max ?? 99} Jahre.`, { min, max });
  }
  const { tariffId, lines } = await claimsFor(tx, g, { purpose: 'extension', months: extension.months }, today);
  const plan = {
    rightId: r.id, endsOn: r.ends_on!, extension, tariffId, lines, minYears: min, maxYears: max,
    beyond40Years: s.frame !== 'none' && r.starts_on !== null && extension.newEnd > firstEnd(r.starts_on, 40),
  };
  return { ...plan, expected: createHash('sha256').update(JSON.stringify(plan)).digest('hex') };
}
const visible = (actor: Actor, p: ExtensionPreview): ExtensionPreview => ({ ...p, lines: can(actor, 'fees', 'read') ? p.lines : null });

export const rightsRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  const one = async (actor: Actor, r: { id: string; grave_id: string }) => (await rightsOf(db, actor, r.grave_id)).find((x) => x.id === r.id)!;
  /** The right with its grave locked first, in the order of the triggers. */
  const locked = async (tx: Db, actor: Actor, id: string) => {
    const { grave_id } = await openRow(tx, actor, 'usage_right', id, 'graves', 'write');
    const g = await openRow(tx, actor, 'grave', grave_id, 'graves', 'write', { lock: true });
    const r = await openRow(tx, actor, 'usage_right', id, 'graves', 'write', { lock: true });
    if (r.closed_on) throw new Problem(409, 'right-closed', 'Dieses Nutzungsrecht ist beendet.');
    return { g, r, today: await orgToday(tx, actor.organizationId) };
  };

  app.get('/graves/:id/rights', { schema: { tags, summary: 'Nutzungsrechte eines Grabes mit Verlauf', params: idParam, response: { 200: z.array(right) } } }, async (req) => {
    const actor = requireActor(req);
    await openRow(db, actor, 'grave', req.params.id, 'graves', 'read');
    return rightsOf(db, actor, req.params.id);
  });

  app.post('/graves/:id/rights', { schema: { tags, summary: 'Nutzungsrecht verleihen', params: idParam, body: rightInput, response: { 201: right } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const { holderPersonId, startsOn } = req.body;
    const row = await db.transaction().execute(async (tx) => {
      const g = await openRow(tx, actor, 'grave', req.params.id, 'graves', 'write', { lock: true });
      const today = await orgToday(tx, actor.organizationId);
      if (startsOn > today) throw refusal('future_day');
      if (g.blocked_reason) throw refusal('grave_blocked');
      const s = await confirmedStatute(tx, g);
      const f = (await factsOf(tx, actor.organizationId, { graveIds: [g.id] }, today)).get(g.id)!;
      if (f.right_id) throw refusal('usage_right_open');
      if (f.has_right && f.closed_on && f.closed_on <= startsOn) throw new Problem(409, 'cemetery-closed', 'Hier werden keine neuen Nutzungsrechte mehr vergeben.', `Geschlossen seit ${formatDate(f.closed_on)}.`);
      let endsOn: string | null = null;
      let months = 0;
      if (f.has_right) {
        const type = await tx.selectFrom('grave_type').select(['right_years', 'coffins_per_place']).where('id', '=', g.grave_type_id).executeTakeFirstOrThrow();
        // Without a term of its own a right lasts as long as a rest period begun on the same day.
        const rules = type.right_years ? [] : await tx.selectFrom('rest_rule').selectAll().where('statute_id', '=', s.id).execute();
        const years = type.right_years ?? restRuleFor(rules, { graveTypeId: g.grave_type_id, kind: type.coffins_per_place > 0 ? 'coffin' : 'urn', age: null, day: startsOn })?.years ?? 0;
        if (!years) throw refusal('statute_incomplete');
        ({ endsOn, months } = grantedTerm(startsOn, years, f.rest_until, s));
      }
      const { right: r, event } = await writeRight(tx, actor, { kind: 'granted', graveId: g.id, holderId: holderPersonId, startsOn, endsOn, happenedOn: startsOn });
      if (months) await storeClaims(tx, actor, { graveId: g.id, day: startsOn, eventOf: () => event.id }, (await claimsFor(tx, g, { purpose: 'grant', months }, startsOn)).lines);
      return r;
    });
    return reply.status(201).send(await one(actor, row));
  });

  app.get('/rights/:id/extension', { schema: { tags, summary: 'Verlängerung berechnen', params: idParam, querystring: extensionQuery, response: { 200: extensionPreview } } }, async (req) => {
    const actor = requireActor(req);
    const r = await openRow(db, actor, 'usage_right', req.params.id, 'graves', 'read');
    const g = await openRow(db, actor, 'grave', r.grave_id, 'graves', 'read');
    return visible(actor, await extensionOf(db, g, r, req.query.years, await orgToday(db, actor.organizationId)));
  });

  app.post('/rights/:id/extend', { schema: { tags, summary: 'Nutzungsrecht verlängern', params: idParam, body: extendInput, response: { 200: right } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return one(actor, await db.transaction().execute(async (tx) => {
      const { g, r, today } = await locked(tx, actor, req.params.id);
      const plan = await extensionOf(tx, g, r, req.body.years, today);
      if (plan.expected !== req.body.expected) throw calculationChanged({ extension: visible(actor, plan) });
      const { event } = await writeRight(tx, actor, { kind: 'extended', rightId: r.id, endsOn: plan.extension.newEnd, happenedOn: today, calculation: plan.extension });
      await storeClaims(tx, actor, { graveId: g.id, day: today, eventOf: () => event.id }, plan.lines!);
      return r;
    }));
  });

  app.post('/rights/:id/transfer', { schema: { tags, summary: 'Nutzungsrecht übertragen', params: idParam, body: transferInput, response: { 200: right } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const { personId, consentOn, reason } = req.body;
    return one(actor, await db.transaction().execute(async (tx) => {
      const { r, today } = await locked(tx, actor, req.params.id);
      if (consentOn > today) throw refusal('future_day');
      if (personId === r.holder_person_id) throw new Problem(422, 'same-holder', 'Diese Person hat das Recht schon.');
      await writeRight(tx, actor, { kind: 'transferred', rightId: r.id, holderId: personId, happenedOn: consentOn, reason });
      return r;
    }));
  });

  app.put('/rights/:id/successor', { schema: { tags, summary: 'Nachfolge eintragen', params: idParam, body: successorInput, response: { 200: right } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const { personId, agreedOn } = req.body;
    return one(actor, await db.transaction().execute(async (tx) => {
      const { r, today } = await locked(tx, actor, req.params.id);
      if (agreedOn && agreedOn > today) throw refusal('future_day');
      if (personId && personId === r.holder_person_id) throw new Problem(422, 'same-holder', 'Diese Person hat das Recht schon.');
      if (personId && !(await tx.selectFrom('person').select('id').where('id', '=', personId).where('organization_id', '=', actor.organizationId).where('anonymised_at', 'is', null).executeTakeFirst())) throw notFound('Person');
      await tx.updateTable('usage_right').set({ successor_person_id: personId, successor_agreed_on: personId && agreedOn }).where('id', '=', r.id).execute();
      await audit(tx, actor.organizationId, actor, { action: 'right.successor', entityType: 'usage_right', entityId: r.id, personId, diff: { successorId: [r.successor_person_id, personId], agreedOn: [r.successor_agreed_on, personId && agreedOn] } });
      return r;
    }));
  });

  app.post('/rights/:id/correct', { schema: { tags, summary: 'Nutzungsrecht berichtigen', params: idParam, body: correctRightInput, response: { 200: right } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const { reason, startsOn, endsOn, holderPersonId } = req.body;
    return one(actor, await db.transaction().execute(async (tx) => {
      const { g, r, today } = await locked(tx, actor, req.params.id);
      const { has_right } = await tx.selectFrom('grave_type').select('has_right').where('id', '=', g.grave_type_id).executeTakeFirstOrThrow();
      if (endsOn && !has_right) throw new Problem(422, 'no-own-end', 'Dieses Grab endet mit der Ruhezeit.', 'Bei dieser Grabart gibt es kein Recht mit eigenem Ende.');
      const [start, end] = [startsOn === undefined ? r.starts_on : startsOn, endsOn === undefined ? r.ends_on : endsOn];
      if (start && end && end < start) throw new Problem(422, 'dates-order', 'Das Ende liegt vor dem Beginn.');
      // The history has columns for the end and the holder; an old beginning is kept with the calculation.
      await writeRight(tx, actor, { kind: 'corrected', rightId: r.id, reason, startsOn, endsOn, holderId: holderPersonId, happenedOn: today, ...(startsOn !== undefined && { calculation: { startsOn: [r.starts_on, startsOn] } }) });
      return r;
    }));
  });

  app.post('/rights/:id/close', { schema: { tags, summary: 'Nutzungsrecht beenden', params: idParam, body: closeInput, response: { 200: right } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await openRow(db, actor, 'usage_right', req.params.id, 'graves', 'write');
    requireStepUp(actor);
    const { closedOn, kind, reason, restRunsOn } = req.body;
    return one(actor, await db.transaction().execute(async (tx) => {
      const { g, r, today } = await locked(tx, actor, req.params.id);
      if (closedOn > today) throw refusal('future_day');
      if (r.starts_on && closedOn < r.starts_on) throw new Problem(422, 'dates-order', 'Das Ende liegt vor dem Beginn.');
      const f = (await factsOf(tx, actor.organizationId, { graveIds: [g.id] }, today)).get(g.id)!;
      const { frame } = await tx.selectFrom('statute').select('frame').where('id', '=', g.statute_id).executeTakeFirstOrThrow();
      // The rest period goes on protecting the grave whatever happens to the right; church law does not let the right end before it.
      if (!restRunsOn || frame !== 'none') {
        const confirmable = { restUntil: f.rest_until, confirmable: frame === 'none' };
        if (f.permanent_rest) throw refusal('grave_permanent', undefined, confirmable);
        if (f.rest_unknown) throw refusal('grave_unclear', undefined, confirmable);
        if (f.rest_until && f.rest_until >= closedOn) throw refusal('rest_running', `Letzter Tag: ${formatDate(f.rest_until)}`, confirmable);
      }
      await writeRight(tx, actor, { kind: 'closed', rightId: r.id, closedReason: kind, reason, happenedOn: closedOn });
      return r;
    }));
  });

  app.get('/rights/:id/certificate.pdf', { schema: { tags, summary: 'Urkunde über das Nutzungsrecht als PDF', params: idParam } }, async (req, reply) => {
    const actor = requireActor(req);
    const r = await openRow(db, actor, 'usage_right', req.params.id, 'persons', 'read');
    // The certificate speaks of the right that is open now.
    if (r.closed_on) throw new Problem(409, 'right-closed', 'Dieses Nutzungsrecht ist beendet.');
    if (r.restricted_at && !seesRestricted(actor)) throw restrictedEntry();
    const g = await openRow(db, actor, 'grave', r.grave_id, 'graves', 'read');
    const last = await db.selectFrom('usage_right_event').select('kind').where('right_id', '=', r.id).where('kind', 'in', ['granted', 'extended', 'taken_over']).orderBy('id', 'desc').executeTakeFirst();
    const { bytes, personId } = await gravePaper(db, actor.organizationId, g.id, last?.kind === 'extended' ? 'extension_certificate' : 'right_certificate', { date: await orgToday(db, actor.organizationId) });
    await audit(db, actor.organizationId, actor, { action: 'person.letter', entityType: 'usage_right', entityId: r.id, personId });
    return sendFile(reply, { name: `Urkunde ${g.number.replace(/[^\p{L}\p{N}]+/gu, '-')}.pdf`, mime_type: 'application/pdf' }, bytes, true);
  });

  app.put('/persons/:id/holder-info', { schema: { tags, summary: 'Erreichbarkeit einer nutzungsberechtigten Person', params: idParam, body: holderInfoInput, response: { 200: holderInfo } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const { addressUnknownSince, diedOn, note } = req.body;
    return db.transaction().execute(async (tx) => {
      const p = await openRow(tx, actor, 'person', req.params.id, 'persons', 'write', { lock: true });
      if (p.anonymised_at) throw notFound('Person');
      const today = await orgToday(tx, actor.organizationId);
      if ((addressUnknownSince ?? '') > today || (diedOn ?? '') > today) throw refusal('future_day');
      const before = await tx.selectFrom('holder_info').selectAll().where('person_id', '=', p.id).executeTakeFirst();
      const row = { address_unknown_since: addressUnknownSince, died_on: diedOn, note };
      await tx.insertInto('holder_info').values({ person_id: p.id, organization_id: actor.organizationId, ...row }).onConflict((oc) => oc.column('person_id').doUpdateSet(row)).execute();
      await audit(tx, actor.organizationId, actor, { action: 'holder_info.updated', entityType: 'holder_info', entityId: p.id, personId: p.id, diff: { addressUnknownSince: [before?.address_unknown_since ?? null, addressUnknownSince], diedOn: [before?.died_on ?? null, diedOn] } });
      return { personId: p.id, addressUnknownSince, diedOn, note };
    });
  });
};

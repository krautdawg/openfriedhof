import { createHash } from 'node:crypto';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { sql } from 'kysely';
import { z } from 'zod';
import { addDays, addMonthsKeepDay } from '../../../shared/dates.ts';
import { clearableFrom, periodEnd } from '../../../shared/friedhof/clocks.ts';
import { emptyBody, idParam } from '../../../shared/friedhof/common.ts';
import { asksForLetter, missingAnnouncements } from '../../../shared/friedhof/deadlines.ts';
import { clearInput, clearing, graveStep, letterInput, letterQuery, stepInput, type Clearing, type GraveStep } from '../../../shared/friedhof/rights.ts';
import { audit } from '../../audit.ts';
import { requireActor } from '../../auth/session.ts';
import type { Db } from '../../db.ts';
import { openRow, peopleByIds, requireAdmin, restrictedEntry, sealedUntil, seesPeople, seesRestricted } from '../../friedhof/access.ts';
import { endedPeriods } from '../../friedhof/deadlines.ts';
import { factsOf } from '../../friedhof/facts.ts';
import { storeFile } from '../../friedhof/files.ts';
import { calculationChanged, refusal } from '../../friedhof/refusals.ts';
import { writeRight } from '../../friedhof/rightsWrite.ts';
import { notFound, Problem } from '../../http/problem.ts';
import { sendFile } from '../../http/upload.ts';
import { gravePaper } from '../../pdf/friedhof/letters.ts';
import { requirePerson, requireStepUp, restrictedFields, type Actor } from '../../policy.ts';
import { orgToday } from '../../tenant.ts';

/** Steps before and at the end of a grave, letters, clearing (design.md §2, lane l3). */
const tags = ['graves'];
const LETTER = {
  right_ending: { step: 'letter', file: 'Ankündigung' },
  removal_request: { step: 'removal_request', file: 'Aufforderung' },
  public_notice: { step: 'public_notice', file: 'Bekanntmachung' },
} as const;
const fileName = (word: string, number: string, day: string) => `${word} ${number.replace(/[^\p{L}\p{N}]+/gu, '-')} ${day}.pdf`;

/**
 * The steps of a grave, newest first. What someone wrote and whom a letter went to is about people: only with persons:read.
 * Once the ended entries are restricted, the steps up to that day keep kind and day only.
 */
async function stepsOf(db: Db, actor: Actor, graveId: string, only?: string): Promise<GraveStep[]> {
  const rows = await db.selectFrom('grave_step as s').leftJoin('app_user as u', 'u.id', 's.created_by').selectAll('s').select('u.name as author').where('s.organization_id', '=', actor.organizationId).where('s.grave_id', '=', graveId)
    .$if(!!only, (q) => q.where('s.id', '=', only!)).orderBy('s.done_on', 'desc').orderBy('s.id', 'desc').execute();
  if (!rows.length) return [];
  const sealed = (await sealedUntil(db, actor, [graveId])).get(graveId) ?? '';
  const files = await db.selectFrom('file').select(['id', 'name', 'mime_type', 'purpose', 'grave_step_id']).where('organization_id', '=', actor.organizationId).where('grave_step_id', 'in', rows.map((r) => r.id)).where('superseded_at', 'is', null).orderBy('id').execute();
  const people = await peopleByIds(db, actor, rows.map((r) => r.person_id));
  const words = seesPeople(actor) && !restrictedFields(actor, 'graves').has('note');
  return rows.map((r) => {
    const open = r.done_on > sealed;
    return {
      id: r.id, kind: r.kind, doneOn: r.done_on, aboutEnd: r.about_end, createdAt: r.created_at.toISOString(), createdBy: r.author,
      text: open && words ? r.text : null, person: (open && r.person_id && people.get(r.person_id)) || null,
      files: files.filter((f) => f.grave_step_id === r.id && open && (f.purpose !== 'letter' || seesPeople(actor))).map((f) => ({ id: f.id, name: f.name, mimeType: f.mime_type })),
    };
  });
}

/** The checks before a clearing, one by one, with the first possible day. The trigger `grave_step_rules` refuses by the same rules, whatever this says. */
async function clearingOf(db: Db, actor: Actor, graveId: string): Promise<Clearing> {
  const today = await orgToday(db, actor.organizationId);
  const f = (await factsOf(db, actor.organizationId, { graveIds: [graveId] }, today)).get(graveId)!;
  const s = await db.selectFrom('statute').select(['confirmed_at', 'clearing_months', 'notice_months']).where('id', '=', f.statute_id).executeTakeFirstOrThrow();
  const drafts = await db.selectFrom('burial').select('id').where('grave_id', '=', graveId).where('status', '=', 'draft').orderBy('id').execute();
  const checks: Clearing['checks'] = [];
  const check = (id: Clearing['checks'][number]['id'], ok: boolean, until: string | null = null) => checks.push({ id, result: ok ? 'ok' : id === 'other_draft' || id === 'letter' ? 'warning' : 'missing', until });
  const over = f.over_on;
  const waived = f.right_id === null && f.last_right_closed_reason === 'waived';
  const unclear = f.rest_unknown || !f.occupancy_known || (f.has_right && (f.right_id !== null ? f.ends_on === null : f.last_right_closed_on === null && f.resting > 0));
  if (over === null && !unclear) check('nothing', false);
  check('permanent', f.permanent_rest === null);
  if (f.blocked_reason !== null) check('blocked', false);
  check('rules', s.confirmed_at !== null);
  check('unclear', !unclear);
  check('rest', !f.rest_until || f.rest_until < today, f.rest_until);
  const right = f.right_id === null ? f.last_right_closed_on : f.ends_on;
  check('right', !right || right < today, right);
  const waitUntil = over && s.clearing_months !== null ? periodEnd(addDays(over, 1), s.clearing_months) : null;
  check('waiting', !!waitUntil && waitUntil < today, waitUntil);
  const missing = waived || !over ? [] : missingAnnouncements(f.announce_by, new Set(f.announced_kinds));
  check('announced', waived || f.announced_on !== null);
  if (asksForLetter(f)) check('letter', f.announced_kinds.includes('letter'));
  if (!waived) {
    const noticeUntil = f.announced_on && s.notice_months !== null ? addMonthsKeepDay(f.announced_on, s.notice_months) : null;
    check('notice', !!noticeUntil && noticeUntil < today, noticeUntil);
  }
  check('other_draft', !drafts.length);
  const certain = f.permanent_rest === null && f.blocked_reason === null && s.confirmed_at !== null && !unclear;
  const body = { checks, earliest: certain ? clearableFrom({ over, announcedOn: f.announced_on, waived }, s) : null, missing, announceBy: f.announce_by };
  return { ...body, expected: createHash('sha256').update(JSON.stringify([body, over, f.right_id, f.resting, drafts])).digest('hex') };
}

/** Whether the people of this grave are restricted for the reader: then no paper may name them either. */
async function nameSealed(db: Db, actor: Actor, graveId: string) {
  const right = await db.selectFrom('usage_right').select('restricted_at').where('grave_id', '=', graveId).orderBy((eb) => eb('closed_on', 'is not', null)).orderBy('closed_on', 'desc').orderBy('id', 'desc').executeTakeFirst();
  return !!right?.restricted_at && !seesRestricted(actor);
}

export const stepsRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  app.get('/graves/:id/steps', { schema: { tags, summary: 'Schritte am Grab', params: idParam, response: { 200: z.array(graveStep) } } }, async (req) => {
    const actor = requireActor(req);
    await openRow(db, actor, 'grave', req.params.id, 'graves', 'read');
    return stepsOf(db, actor, req.params.id);
  });

  app.post('/graves/:id/steps', { schema: { tags, summary: 'Schritt festhalten', params: idParam, body: stepInput, response: { 201: graveStep } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const { kind, doneOn, text, personId } = req.body;
    const id = await db.transaction().execute(async (tx) => {
      const g = await openRow(tx, actor, 'grave', req.params.id, 'graves', 'write', { lock: true });
      if (personId && !(await tx.selectFrom('person').select('id').where('id', '=', personId).where('organization_id', '=', actor.organizationId).where('anonymised_at', 'is', null).executeTakeFirst())) throw notFound('Person');
      // A letter without a name went to the holder: an erasure of that person has to find it.
      const holder = kind === 'letter' && !personId ? await tx.selectFrom('usage_right').select('holder_person_id').where('grave_id', '=', g.id).where('closed_on', 'is', null).executeTakeFirst() : undefined;
      const person = personId ?? holder?.holder_person_id ?? null;
      const step = await tx.insertInto('grave_step').values({ organization_id: actor.organizationId, grave_id: g.id, kind, done_on: doneOn, text, person_id: person, created_by: actor.userId }).returning('id').executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'grave_step.created', entityType: 'grave_step', entityId: step.id, personId: person, diff: { kind: [null, kind], doneOn: [null, doneOn] } });
      return step.id;
    });
    return reply.status(201).send((await stepsOf(db, actor, req.params.id, id))[0]!);
  });

  app.post('/graves/:id/letters', { schema: { tags, summary: 'Brief oder Bekanntmachung erstellen und festhalten', params: idParam, body: letterInput, response: { 201: graveStep } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const { kind, doneOn } = req.body;
    const id = await db.transaction().execute(async (tx) => {
      const g = await openRow(tx, actor, 'grave', req.params.id, 'graves', 'write', { lock: true });
      if (doneOn > (await orgToday(tx, actor.organizationId))) throw refusal('future_day');
      if (kind !== 'public_notice' && (await nameSealed(tx, actor, g.id))) throw restrictedEntry();
      const { bytes, personId } = await gravePaper(tx, actor.organizationId, g.id, kind, { date: doneOn });
      const step = await tx.insertInto('grave_step').values({ organization_id: actor.organizationId, grave_id: g.id, kind: LETTER[kind].step, done_on: doneOn, person_id: personId, created_by: actor.userId }).returning('id').executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'grave_step.created', entityType: 'grave_step', entityId: step.id, personId, diff: { kind: [null, LETTER[kind].step], doneOn: [null, doneOn] } });
      await storeFile(tx, actor, { purpose: 'letter', name: fileName(LETTER[kind].file, g.number, doneOn), mimeType: 'application/pdf', bytes, graveId: g.id, graveStepId: step.id, personId: personId ?? undefined });
      return step.id;
    });
    return reply.status(201).send((await stepsOf(db, actor, req.params.id, id))[0]!);
  });

  app.get('/graves/:id/letters/preview.pdf', { schema: { tags, summary: 'Vorschau eines Briefs als PDF', params: idParam, querystring: letterQuery } }, async (req, reply) => {
    const actor = requireActor(req);
    const g = await openRow(db, actor, 'grave', req.params.id, 'graves', 'read');
    const { bytes } = await gravePaper(db, actor.organizationId, g.id, req.query.kind, { date: await orgToday(db, actor.organizationId), draft: true, showPerson: seesPeople(actor) && !(await nameSealed(db, actor, g.id)) });
    return sendFile(reply, { name: fileName('Entwurf', g.number, LETTER[req.query.kind].file), mime_type: 'application/pdf' }, bytes, true);
  });

  app.get('/graves/:id/clearing', { schema: { tags, summary: 'Prüfungen vor der Räumung', params: idParam, response: { 200: clearing } } }, async (req) => {
    const actor = requireActor(req);
    await openRow(db, actor, 'grave', req.params.id, 'graves', 'read');
    return clearingOf(db, actor, req.params.id);
  });

  app.post('/graves/:id/clear', { schema: { tags, summary: 'Räumung eintragen', params: idParam, body: clearInput, response: { 200: graveStep } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const { doneOn, expected } = req.body;
    const id = await db.transaction().execute(async (tx) => {
      const g = await openRow(tx, actor, 'grave', req.params.id, 'graves', 'write', { lock: true });
      requireStepUp(actor);
      const now = await clearingOf(tx, actor, g.id);
      if (now.expected !== expected) throw calculationChanged({ clearing: now });
      // The trigger on this row refuses a day that is too early and names the reason.
      const step = await tx.insertInto('grave_step').values({ organization_id: actor.organizationId, grave_id: g.id, kind: 'cleared', done_on: doneOn, created_by: actor.userId }).returning('id').executeTakeFirstOrThrow();
      const right = await tx.selectFrom('usage_right').select('id').where('grave_id', '=', g.id).where('closed_on', 'is', null).executeTakeFirst();
      if (right) await writeRight(tx, actor, { kind: 'closed', rightId: right.id, closedReason: 'cleared', reason: 'Räumung', happenedOn: doneOn });
      const { numUpdatedRows } = await tx.updateTable('burial').set({ cleared_on: doneOn }).where('grave_id', '=', g.id).where('status', '=', 'registered').where('removed_on', 'is', null).where('cleared_on', 'is', null).executeTakeFirst();
      await audit(tx, actor.organizationId, actor, { action: 'grave.cleared', entityType: 'grave', entityId: g.id, diff: { doneOn: [null, doneOn], burials: [null, Number(numUpdatedRows)] } });
      return step.id;
    });
    return (await stepsOf(db, actor, req.params.id, id))[0]!;
  });

  app.post('/graves/:id/restrict', { schema: { tags, summary: 'Beendete Einträge sperren', params: idParam, body: emptyBody, response: { 204: z.null() } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    requireAdmin(actor);
    await db.transaction().execute(async (tx) => {
      const g = await openRow(tx, actor, 'grave', req.params.id, 'graves', 'write', { lock: true });
      requireStepUp(actor);
      const today = await orgToday(tx, actor.organizationId);
      // Only periods whose time is over; a grave in use again keeps its present people readable.
      const due = (await endedPeriods(tx, actor.organizationId, await factsOf(tx, actor.organizationId, { graveIds: [g.id] }, today), today)).filter((e) => e.due <= today);
      if (!due.length) throw new Problem(409, 'nothing-to-restrict', 'Hier gibt es noch nichts zu sperren.', 'Gesperrt wird, sobald die Frist der Satzung vorbei ist.');
      const last = due.reduce<string | null>((max, e) => (e.cleared && e.cleared > (max ?? '') ? e.cleared : max), null);
      const standing = due.some((e) => !e.cleared);
      const at = { restricted_at: sql<Date>`now()` };
      const burials = await tx.updateTable('burial').set(at).where('grave_id', '=', g.id).where('status', '=', 'registered').where('restricted_at', 'is', null)
        .where((eb) => eb.or([eb('cleared_on', '<=', last), ...(standing ? [eb('cleared_on', 'is', null)] : [])])).executeTakeFirst();
      const rights = await tx.updateTable('usage_right').set(at).where('grave_id', '=', g.id).where('restricted_at', 'is', null)
        .$if(!standing, (q) => q.where('closed_on', '<=', last)).executeTakeFirst();
      await audit(tx, actor.organizationId, actor, { action: 'grave.restricted', entityType: 'grave', entityId: g.id, diff: { burials: [null, Number(burials.numUpdatedRows)], rights: [null, Number(rights.numUpdatedRows)] } });
    });
    return reply.status(204).send(null);
  });
};

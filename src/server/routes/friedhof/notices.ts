import { createHash } from 'node:crypto';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyReply } from 'fastify';
import { sql, type Selectable } from 'kysely';
import { z } from 'zod';
import { addDays } from '../../../shared/dates.ts';
import type { ExtensionStep } from '../../../shared/friedhof/clocks.ts';
import { emptyBody, idParam } from '../../../shared/friedhof/common.ts';
import { chargedFor, lastDayToAssess, lastDayToCollect, lineAmount, tariffOn } from '../../../shared/friedhof/fees.ts';
import { cancelInput, cancelResult, claim, dropInput, feeLine, feeLineInput, feeLineQuery, issueInput, noticeDetail, noticeInput, noticeList, noticePatch, noticeQuery, paymentInput, postInput, type Claim, type FeeLine, type NoticeDetail, type NoticeMissing, type NoticeRow } from '../../../shared/friedhof/notices.ts';
import { extension, extensionStep, type BurialPlan } from '../../../shared/friedhof/plan.ts';
import { audit } from '../../audit.ts';
import { requireActor } from '../../auth/session.ts';
import { config } from '../../config.ts';
import type { Db } from '../../db.ts';
import { getBlob } from '../../files/store.ts';
import { openRow, peopleByIds, seesPeople } from '../../friedhof/access.ts';
import { isAgent } from '../../friedhof/agentGate.ts';
import { noItem, recalculate, TARIFF_IN_FORCE } from '../../friedhof/claims.ts';
import { storeFile } from '../../friedhof/files.ts';
import { calculationChanged, refusal } from '../../friedhof/refusals.ts';
import type { FeeNoticeTable } from '../../friedhof/tables.ts';
import { assertIfMatch, setETag, versionOf } from '../../http/concurrency.ts';
import { forbidden, notFound, Problem } from '../../http/problem.ts';
import { noticeSnapshot, renderNotice, type NoticeContent, type NoticeSnapshot } from '../../pdf/friedhof/notice.ts';
import { requirePermission, requirePerson, requireStepUp, type Actor } from '../../policy.ts';
import { orgToday } from '../../tenant.ts';
import { addressLines } from '../persons.ts';

/** Claims, fee notices and payments (design.md §2 and §3.7, lane l4). Every write to a notice locks the grave first, then the notice. */
const tags = ['fees'];

type Notice = Selectable<FeeNoticeTable>;

/** Why a notice cannot be issued yet; the answer names each as a field error. */
const MISSING_TEXT: Record<NoticeMissing, { message: string }> = {
  sender: { message: 'Die Anschrift des Trägers fehlt.' },
  signatory: { message: 'Der Name der Person fehlt, die den Bescheid festsetzt.' },
  debtor_address: { message: 'Die Anschrift der Person fehlt, die zahlen soll, oder sie stimmt nicht mehr.' },
  debtor_died: { message: 'Die Person, die zahlen soll, ist verstorben. Ein Bescheid an sie wirkt nicht. Wähl eine andere Person.' },
  lines: { message: 'Der Bescheid hat noch keinen Posten.' },
  private_price: { message: 'Ein privates Entgelt gehört nicht auf einen Gebührenbescheid.' },
  tariff_changed: { message: 'Ein Posten rechnet mit einem Tarif, der an diesem Tag nicht mehr galt. Lass ihn neu berechnen.' },
  remedy: { message: 'Die Rechtsbehelfsbelehrung ist noch nicht übernommen.' },
  notice_intro: { message: 'Die Einleitung des Bescheids ist noch nicht übernommen.' },
  rules: { message: 'Die Satzung ist noch nicht bestätigt.' },
};

const invalid = (field: string, message: string) => new Problem(422, 'validation', 'Die Eingaben sind nicht gültig.', undefined, { errors: [{ field, message }] });
async function notInFuture(tx: Db, actor: Actor, field: string, day: string) {
  if (day > (await orgToday(tx, actor.organizationId))) throw invalid(field, 'Dieser Tag liegt in der Zukunft.');
}

// ---- Claims
const lineQuery = (db: Db, organizationId: string) => db.selectFrom('fee_line as l').leftJoin('tariff_item as i', 'i.id', 'l.tariff_item_id').leftJoin('tariff as t', 't.id', 'i.tariff_id').innerJoin('grave as g', 'g.id', 'l.grave_id').innerJoin('statute as s', 's.id', 'g.statute_id')
  .selectAll('l').select(['g.number', 's.assess_years', 'i.unit', 'i.purpose as item_purpose', 'i.tax_text', 'i.public_fee', 't.legal_basis', sql<boolean>`i.tariff_id is distinct from ${TARIFF_IN_FORCE}`.as('tariff_changed')]).where('l.organization_id', '=', organizationId);
type LineRow = Awaited<ReturnType<ReturnType<typeof lineQuery>['execute']>>[number];
const claimDto = (l: LineRow): Claim => ({
  id: l.id, grave: { id: l.grave_id, number: l.number }, burialId: l.burial_id, noticeId: l.notice_id, text: l.text, aroseOn: l.arose_on, places: l.places, months: l.months, unitCents: l.unit_cents, amountCents: l.amount_cents, overrideReason: l.override_reason,
  publicFee: l.public_fee ?? true, purpose: l.purpose, tariffChanged: l.tariff_changed, steps: l.steps as FeeLine['steps'], droppedOn: l.dropped_on, dropReason: l.drop_reason, lastDayToAssess: l.assess_years === null ? null : lastDayToAssess(l.arose_on, l.assess_years),
});
/** A line on a notice: `fee_unpriced` lets none on it without an amount. */
const lineDto = (l: LineRow): FeeLine => {
  const { purpose: _purpose, ...c } = claimDto(l);
  return { ...c, unitCents: l.unit_cents!, amountCents: l.amount_cents! };
};
const linesOf = (db: Db, organizationId: string, noticeId: string) => lineQuery(db, organizationId).where('l.notice_id', '=', noticeId).orderBy('l.id').execute();

/** Puts exactly these claims on a draft; those left out are open again. The grave is locked. */
async function putLines(tx: Db, n: Notice, lineIds: string[]) {
  const ids = [...new Set(lineIds)];
  const lines = await tx.selectFrom('fee_line').select(['id', 'grave_id', 'notice_id', 'dropped_on', 'amount_cents']).where('organization_id', '=', n.organization_id).where('id', 'in', ids).forUpdate().execute();
  if (lines.length !== ids.length) throw notFound('Anspruch');
  if (lines.some((l) => l.grave_id !== n.grave_id)) throw refusal('notice_one_grave');
  if (lines.some((l) => l.dropped_on || (l.notice_id && l.notice_id !== n.id))) throw new Problem(409, 'claim-taken', 'Dieser Anspruch ist nicht mehr offen.', 'Er steht auf einem anderen Bescheid oder wurde fallen gelassen.');
  if (lines.some((l) => l.amount_cents === null)) throw new Problem(422, 'claim-unpriced', 'Dieser Anspruch hat noch keinen Betrag.', 'Leg den Posten im Tarif an und lass den Anspruch neu berechnen.');
  await tx.updateTable('fee_line').set({ notice_id: null }).where('notice_id', '=', n.id).where('id', 'not in', ids).execute();
  await tx.updateTable('fee_line').set({ notice_id: n.id }).where('id', 'in', ids).execute();
}

// ---- Notices
const PAID = sql<number>`(select coalesce(sum(p.cents), 0)::int from payment p where p.notice_id = n.id)`;
const noticeQueryOf = (db: Db, organizationId: string) => db.selectFrom('fee_notice as n').innerJoin('grave as g', 'g.id', 'n.grave_id').innerJoin('statute as s', 's.id', 'g.statute_id')
  .selectAll('n').select(['g.number as grave_number', 's.collect_years', PAID.as('paid'), sql<number>`coalesce(n.total_cents, (select sum(l.amount_cents) from fee_line l where l.notice_id = n.id), 0)::int`.as('total')]).where('n.organization_id', '=', organizationId);
type NoticeQueryRow = Awaited<ReturnType<ReturnType<typeof noticeQueryOf>['execute']>>[number];
const numberOf = (year: number, no: number) => `${year}/${String(no).padStart(3, '0')}`;
const rowDto = (n: NoticeQueryRow, people: Awaited<ReturnType<typeof peopleByIds>>): NoticeRow => ({
  id: n.id, number: n.number === null ? null : numberOf(n.year!, n.number), status: n.status, grave: { id: n.grave_id, number: n.grave_number }, debtor: people.get(n.debtor_person_id) ?? null, totalCents: n.total, paidCents: n.paid,
  issuedOn: n.issued_on, dueOn: n.due_on, postedOn: n.posted_on, viaAgent: n.via_agent,
  lastDayToCollect: n.status === 'issued' && n.due_on && n.collect_years !== null && n.paid < n.total ? lastDayToCollect(n.due_on, n.collect_years) : null,
});

/** The history line of a right keeps the calculation it was confirmed with: an extension, or its steps alone. Anything else is left out of the paper. */
const calculation = z.union([extension.transform((e) => e.steps), z.array(extensionStep)]).catch([]);

/** What a draft would print as the register stands now, what it still lacks, and a hash that ties the confirmation to what was shown. */
async function contentOf(tx: Db, n: Notice) {
  const org = await tx.selectFrom('organization').selectAll().where('id', '=', n.organization_id).executeTakeFirstOrThrow();
  const g = await tx.selectFrom('grave as g').innerJoin('cemetery as c', 'c.id', 'g.cemetery_id').innerJoin('grave_type as t', 't.id', 'g.grave_type_id').innerJoin('statute as s', 's.id', 'g.statute_id')
    .select(['g.number', 'c.name as cemetery', 't.name as type', 's.confirmed_at', 's.payment_days']).where('g.id', '=', n.grave_id).executeTakeFirstOrThrow();
  const debtor = await tx.selectFrom('person').selectAll().where('id', '=', n.debtor_person_id).executeTakeFirstOrThrow();
  const known = await tx.selectFrom('holder_info').select(['address_unknown_since', 'died_on']).where('person_id', '=', debtor.id).executeTakeFirst();
  const texts = await tx.selectFrom('text_template').select(['key', 'body']).where('organization_id', '=', n.organization_id).where('key', 'in', ['remedy', 'notice_intro']).where('adopted_at', 'is not', null).execute();
  const own = (key: 'remedy' | 'notice_intro') => texts.find((t) => t.key === key)?.body;
  const settings = await tx.selectFrom('friedhof_settings').select('rest_word').where('organization_id', '=', n.organization_id).executeTakeFirst();
  const lines = await linesOf(tx, n.organization_id, n.id);

  const eventIds = lines.map((l) => l.right_event_id).filter((x) => x !== null);
  // A grant or extension forced by a burial, also where the claim names only the burial.
  const forcedBy = lines.filter((l) => l.item_purpose === 'grant' || l.item_purpose === 'extension').map((l) => l.burial_id).filter((x) => x !== null);
  const events = await tx.selectFrom('usage_right_event as e').innerJoin('usage_right as r', 'r.id', 'e.right_id').select(['e.kind', 'e.old_ends_on', 'e.new_ends_on', 'e.burial_id', 'e.calculation', 'r.starts_on'])
    .where('e.organization_id', '=', n.organization_id).where('e.kind', 'in', ['granted', 'extended']).where((eb) => eb.or([eb('e.id', '=', sql<string>`any(${eventIds}::uuid[])`), eb('e.burial_id', '=', sql<string>`any(${forcedBy}::uuid[])`)])).orderBy('e.id').execute();
  const burialIds = [...lines, ...events].map((l) => l.burial_id).filter((x) => x !== null);
  const burials = await tx.selectFrom('burial').select(['first_names', 'last_name', 'kind', 'buried_on', 'rest_years', 'rest_until', 'restricted_at']).where('organization_id', '=', n.organization_id).where('id', '=', sql<string>`any(${burialIds}::uuid[])`).orderBy('buried_on').orderBy('id').execute();

  const content: NoticeContent = {
    sender: { name: org.name, street: org.street, postalCode: org.postal_code, city: org.city, email: org.email },
    recipient: addressLines(debtor),
    grave: { number: g.number, cemetery: g.cemetery, type: g.type },
    restWord: settings?.rest_word ?? 'Ruhezeit',
    burials: burials.map((b) => ({ name: b.restricted_at ? null : [b.first_names, b.last_name].filter(Boolean).join(' '), kind: b.kind, buriedOn: b.buried_on, restYears: b.rest_years, restUntil: b.rest_until })),
    rights: events.filter((e) => e.new_ends_on).map((e) => ({ kind: e.kind as 'granted' | 'extended', from: e.starts_on, oldEnd: e.old_ends_on, newEnd: e.new_ends_on!, steps: calculation.parse(e.calculation) as ExtensionStep[] })),
    lines: lines.map((l) => ({ ...lineDto(l), unit: l.unit!, taxText: l.tax_text })),
    totalCents: lines.reduce((sum, l) => sum + l.amount_cents!, 0),
    legalBasis: [...new Set(lines.map((l) => l.legal_basis!))],
    intro: own('notice_intro') ?? '', remedy: own('remedy') ?? '',
    paymentDays: g.payment_days, demo: config.demoMode || org.is_demo,
  };
  const missing = ([
    ['sender', !org.street || !org.postal_code || !org.city],
    ['debtor_address', !debtor.street || !debtor.postal_code || !debtor.city || !!known?.address_unknown_since],
    ['debtor_died', !!known?.died_on],
    ['lines', !lines.length],
    ['private_price', lines.some((l) => !l.public_fee)],
    ['tariff_changed', lines.some((l) => l.tariff_changed)],
    ['remedy', !own('remedy')],
    ['notice_intro', !own('notice_intro')],
    ['rules', !g.confirmed_at || g.payment_days === null],
  ] satisfies [NoticeMissing, boolean][]).filter(([, open]) => open).map(([key]) => key as NoticeMissing);
  return { content, missing, expected: createHash('sha256').update(JSON.stringify(content)).digest('hex') };
}
const draftSnapshot = (c: NoticeContent, actor: Actor, issuedOn: string, number: string | null = null) =>
  noticeSnapshot(c, { number, issuedOn, dueOn: c.paymentDays === null ? null : addDays(issuedOn, c.paymentDays), signatory: actor.name.trim() });

async function detail(db: Db, actor: Actor, id: string): Promise<NoticeDetail> {
  const n = await noticeQueryOf(db, actor.organizationId).where('n.id', '=', id).executeTakeFirstOrThrow();
  const draft = n.status === 'draft' ? await contentOf(db, n) : null;
  // An issued notice shows what it printed, also after its claims moved on to a replacement.
  const frozen = (n.snapshot as Partial<NoticeSnapshot> | null)?.lines;
  const payments = await db.selectFrom('payment').select(['id', 'paid_on', 'cents', 'note']).where('notice_id', '=', id).orderBy('paid_on').orderBy('id').execute();
  const next = await db.selectFrom('fee_notice').select('id').where('replaces_id', '=', id).executeTakeFirst();
  const replaced = n.replaces_id ? await db.selectFrom('payment').select(sql<number>`coalesce(sum(cents), 0)::int`.as('paid')).where('notice_id', '=', n.replaces_id).executeTakeFirstOrThrow() : null;
  return {
    ...rowDto(n, await peopleByIds(db, actor, [n.debtor_person_id])),
    lines: frozen ?? draft?.content.lines ?? (await linesOf(db, actor.organizationId, id)).map(lineDto),
    payments: payments.map((p) => ({ id: p.id, paidOn: p.paid_on, cents: p.cents, note: p.note })),
    missing: draft ? [...draft.missing, ...(isAgent(actor) || actor.name.trim() ? [] : (['signatory'] as const))] : [],
    postedBy: n.posted_by, fourthDayAfterPosting: n.posted_on && addDays(n.posted_on, 4), cancelledOn: n.cancelled_on, cancelReason: n.cancel_reason, replacesId: n.replaces_id, replacedById: next?.id ?? null, lateReason: n.late_reason, replacedPaidCents: replaced?.paid ?? 0,
    expected: draft?.expected ?? '', updatedAt: n.updated_at.toISOString(),
  };
}

/** Issues a locked draft on `issuedOn`: the route always says today, only the demo data has notices of an earlier day. */
export async function issueNotice(tx: Db, actor: Actor, n: Notice, { expected, lateReason }: z.output<typeof issueInput>, issuedOn: string): Promise<NoticeDetail> {
  const own = { organization_id: actor.organizationId };
  const c = await contentOf(tx, n);
  const missing: NoticeMissing[] = [...c.missing, ...(actor.name.trim() ? [] : (['signatory'] as const))];
  const extra = { missing, errors: missing.map((field) => ({ field, ...MISSING_TEXT[field] })) };
  if (missing.includes('rules')) throw refusal('rules_open', undefined, extra);
  if (missing.length) throw refusal('notice_incomplete', undefined, extra);
  if (c.expected !== expected) throw calculationChanged({ notice: await detail(tx, actor, n.id) });
  if (c.content.lines.some((l) => l.aroseOn > issuedOn)) throw new Problem(422, 'claim-future', 'An diesem Tag gab es noch nicht alle Ansprüche.');
  const late = c.content.lines.some((l) => l.lastDayToAssess !== null && l.lastDayToAssess < issuedOn);
  if (late && !lateReason) throw new Problem(422, 'assessment-late', 'Der letzte Tag der Festsetzung ist vorbei.', undefined, { errors: [{ field: 'lateReason', message: 'Schreib auf, warum Du trotzdem festsetzt.' }] });

  // The trigger gives the number, but the paper needs it before: hold the counter and read what comes next.
  const year = Number(issuedOn.slice(0, 4));
  await tx.insertInto('number_sequence').values({ ...own, kind: 'fee_notice', year, next_value: 1 }).onConflict((oc) => oc.doNothing()).execute();
  const { next_value } = await tx.selectFrom('number_sequence').select('next_value').where('organization_id', '=', own.organization_id).where('kind', '=', 'fee_notice').where('year', '=', year).forUpdate().executeTakeFirstOrThrow();
  const snapshot = draftSnapshot(c.content, actor, issuedOn, numberOf(year, next_value));
  const file = await storeFile(tx, actor, { purpose: 'notice', name: `Gebührenbescheid ${numberOf(year, next_value).replace('/', '-')}.pdf`, mimeType: 'application/pdf', bytes: await renderNotice(snapshot), graveId: n.grave_id, personId: n.debtor_person_id });
  const { number } = await tx.updateTable('fee_notice').set({ status: 'issued', issued_on: issuedOn, due_on: snapshot.dueOn, total_cents: snapshot.totalCents, snapshot: JSON.stringify(snapshot), file_id: file.id, late_reason: late ? lateReason! : null }).where('id', '=', n.id).returning('number').executeTakeFirstOrThrow();
  if (number !== next_value) throw new Error('the printed number is not the stored one');
  await audit(tx, actor.organizationId, actor, { action: 'fee_notice.issued', entityType: 'fee_notice', entityId: n.id, personId: n.debtor_person_id, diff: { number: [null, snapshot.number], totalCents: [null, snapshot.totalCents], issuedOn: [null, issuedOn], ...(late && { lateReason: [null, lateReason] }) } });
  return detail(tx, actor, n.id);
}

const sendPdf = (reply: FastifyReply, name: string, bytes: Buffer) => reply.header('content-type', 'application/pdf').header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(name)}`)
  .header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'").header('cache-control', 'private, no-store').send(bytes);

export const noticesRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  /** A notice for writing: rights first, then the locks on grave and notice. */
  async function lockNotice(tx: Db, actor: Actor, id: string): Promise<Notice> {
    const { grave_id } = await openRow(tx, actor, 'fee_notice', id, 'fees', 'write');
    await openRow(tx, actor, 'grave', grave_id, 'fees', 'write', { lock: true });
    return openRow(tx, actor, 'fee_notice', id, 'fees', 'write', { lock: true });
  }
  async function lockDraft(tx: Db, actor: Actor, id: string) {
    const n = await lockNotice(tx, actor, id);
    if (n.status !== 'draft') throw refusal('notice_fixed');
    return n;
  }
  async function assertDebtor(tx: Db, actor: Actor, personId: string) {
    const p = await tx.selectFrom('person').select('id').where('id', '=', personId).where('organization_id', '=', actor.organizationId).where('anonymised_at', 'is', null).executeTakeFirst();
    if (!p) throw notFound('Person');
  }

  // shortcut: without a filter this answers with every claim ever made; add a cursor when an operator has tens of thousands
  app.get('/fee-lines', { schema: { tags, summary: 'Ansprüche mit dem letzten Tag der Festsetzung', querystring: feeLineQuery, response: { 200: z.array(claim) } } }, async (req) => {
    const actor = requireActor(req);
    requirePermission(actor, 'fees', 'read');
    const { graveId, open } = req.query;
    let q = lineQuery(db, actor.organizationId);
    if (graveId) q = q.where('l.grave_id', '=', graveId);
    if (open !== undefined) q = q.where((eb) => { const is = eb.and([eb('l.notice_id', 'is', null), eb('l.dropped_on', 'is', null)]); return open ? is : eb.not(is); });
    return (await q.orderBy('l.arose_on').orderBy('l.id').execute()).map(claimDto);
  });

  app.post('/fee-lines', { schema: { tags, summary: 'Anspruch eintragen', body: feeLineInput, response: { 201: feeLine } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    requirePermission(actor, 'fees', 'write');
    const b = req.body;
    const row = await db.transaction().execute(async (tx) => {
      const g = await openRow(tx, actor, 'grave', b.graveId, 'fees', 'write', { lock: true });
      if (g.permanent_rest !== null) throw refusal('grave_permanent');
      const item = await openRow(tx, actor, 'tariff_item', b.tariffItemId, 'fees', 'write', { lock: true });
      const tariff = tariffOn(await tx.selectFrom('tariff').select(['id', 'valid_from']).where('statute_id', '=', g.statute_id).execute(), b.aroseOn);
      if (tariff?.id !== item.tariff_id) throw invalid('tariffItemId', 'Dieser Posten steht nicht in dem Tarif, der an diesem Tag galt.');
      const burial = b.burialId ? await openRow(tx, actor, 'burial', b.burialId, 'fees', 'write') : null;
      if (burial && burial.grave_id !== g.id) throw invalid('burialId', 'Diese Beisetzung gehört zu einem anderen Grab.');
      if ((item.grave_type_id && item.grave_type_id !== g.grave_type_id) || (item.burial_kind && burial?.kind && item.burial_kind !== burial.kind)) throw invalid('tariffItemId', 'Dieser Posten passt nicht zu dem Grab oder der Beisetzung.');
      if (b.places > g.places) throw invalid('places', 'So viele Stellen hat das Grab nicht.');
      const c = chargedFor(item.unit, b.places, b.months);
      const amount = lineAmount({ cents: item.cents, ...c });
      const l = await tx.insertInto('fee_line').values({
        organization_id: actor.organizationId, grave_id: g.id, burial_id: b.burialId, tariff_item_id: item.id, text: item.name, arose_on: b.aroseOn, ...c, unit_cents: item.cents, amount_cents: amount,
        steps: JSON.stringify([{ cents: item.cents, unit: item.unit, ...c, amount } satisfies NonNullable<NonNullable<BurialPlan['lines']>[number]['step']>]),
      }).returning('id').executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'fee_line.created', entityType: 'fee_line', entityId: l.id, diff: { text: [null, item.name], amountCents: [null, amount], aroseOn: [null, b.aroseOn] } });
      return lineQuery(tx, actor.organizationId).where('l.id', '=', l.id).executeTakeFirstOrThrow();
    });
    return reply.status(201).send(lineDto(row));
  });

  app.post('/fee-lines/:id/drop', { schema: { tags, summary: 'Anspruch fallen lassen', params: idParam, body: dropInput, response: { 200: claim } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return db.transaction().execute(async (tx) => {
      const l = await openRow(tx, actor, 'fee_line', req.params.id, 'fees', 'write', { lock: true });
      if (l.dropped_on || l.notice_id) throw new Problem(409, 'claim-taken', 'Dieser Anspruch ist nicht mehr offen.', 'Er steht auf einem Bescheid oder wurde schon fallen gelassen.');
      await tx.updateTable('fee_line').set({ dropped_on: await orgToday(tx, actor.organizationId), drop_reason: req.body.reason }).where('id', '=', l.id).execute();
      await audit(tx, actor.organizationId, actor, { action: 'fee_line.dropped', entityType: 'fee_line', entityId: l.id, diff: { reason: [null, req.body.reason], amountCents: [l.amount_cents, null] } });
      return claimDto(await lineQuery(tx, actor.organizationId).where('l.id', '=', l.id).executeTakeFirstOrThrow());
    });
  });

  app.post('/fee-lines/:id/recalculate', { schema: { tags, summary: 'Offenen Anspruch mit dem Tarif berechnen, der an seinem Tag galt', params: idParam, body: emptyBody, response: { 200: claim } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return db.transaction().execute(async (tx) => {
      const { grave_id } = await openRow(tx, actor, 'fee_line', req.params.id, 'fees', 'write');
      await openRow(tx, actor, 'grave', grave_id, 'fees', 'write', { lock: true });
      const l = await openRow(tx, actor, 'fee_line', req.params.id, 'fees', 'write', { lock: true });
      const on = l.notice_id && (await tx.selectFrom('fee_notice').select('status').where('id', '=', l.notice_id).executeTakeFirst())?.status;
      if (l.dropped_on || (on && on !== 'draft')) throw new Problem(409, 'claim-taken', 'Dieser Anspruch ist nicht mehr offen.', 'Er steht auf einem Bescheid oder wurde schon fallen gelassen.');
      if (!(await recalculate(tx, actor, l))) throw noItem();
      return claimDto(await lineQuery(tx, actor.organizationId).where('l.id', '=', l.id).executeTakeFirstOrThrow());
    });
  });

  app.get('/fee-notices', { schema: { tags, summary: 'Bescheide', querystring: noticeQuery, response: { 200: noticeList } } }, async (req) => {
    const actor = requireActor(req);
    requirePermission(actor, 'fees', 'read');
    const { status, unpaid, graveId, cursor, limit } = req.query;
    if (cursor && !z.uuid().safeParse(cursor).success) throw new Problem(400, 'validation', 'Die Eingaben sind nicht gültig.');
    let q = noticeQueryOf(db, actor.organizationId);
    if (status) q = q.where('n.status', '=', status);
    if (graveId) q = q.where('n.grave_id', '=', graveId);
    if (unpaid !== undefined) q = q.where('n.status', '=', 'issued').where(PAID, unpaid ? '<' : '>=', sql<number>`n.total_cents`);
    if (cursor) q = q.where('n.id', '<', cursor);
    // Ids grow with time: the newest first.
    const rows = await q.orderBy('n.id', 'desc').limit(limit + 1).execute();
    const page = rows.slice(0, limit);
    const people = await peopleByIds(db, actor, page.map((n) => n.debtor_person_id));
    return { items: page.map((n) => rowDto(n, people)), nextCursor: rows.length > limit ? page.at(-1)!.id : null };
  });

  app.post('/fee-notices', { schema: { tags, summary: 'Bescheid entwerfen', body: noticeInput, response: { 201: noticeDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePermission(actor, 'fees', 'write');
    const b = req.body;
    const made = await db.transaction().execute(async (tx) => {
      const g = await openRow(tx, actor, 'grave', b.graveId, 'fees', 'write', { lock: true });
      if (g.permanent_rest !== null) throw refusal('grave_permanent');
      await assertDebtor(tx, actor, b.debtorPersonId);
      const n = await tx.insertInto('fee_notice').values({ organization_id: actor.organizationId, grave_id: g.id, debtor_person_id: b.debtorPersonId, via_agent: isAgent(actor), created_by: actor.userId }).returningAll().executeTakeFirstOrThrow();
      await putLines(tx, n, b.lineIds);
      await audit(tx, actor.organizationId, actor, { action: 'fee_notice.created', entityType: 'fee_notice', entityId: n.id, personId: b.debtorPersonId, diff: { lineIds: [null, b.lineIds] } });
      return detail(tx, actor, n.id);
    });
    return reply.status(201).send(made);
  });

  app.get('/fee-notices/:id', { schema: { tags, summary: 'Ein Bescheid mit Posten und Zahlungen', params: idParam, response: { 200: noticeDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    const n = await openRow(db, actor, 'fee_notice', req.params.id, 'fees', 'read');
    setETag(reply, versionOf(n.updated_at));
    return detail(db, actor, n.id);
  });

  app.patch('/fee-notices/:id', { schema: { tags, summary: 'Entwurf ändern (If-Match); abweichende Beträge nur durch eine Person', params: idParam, body: noticePatch, response: { 200: noticeDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    const b = req.body;
    if (b.overrides) requirePerson(actor);
    const after = await db.transaction().execute(async (tx) => {
      const n = await lockDraft(tx, actor, req.params.id);
      assertIfMatch(req, versionOf(n.updated_at));
      const diff: Record<string, [unknown, unknown]> = {};
      if (b.debtorPersonId && b.debtorPersonId !== n.debtor_person_id) {
        await assertDebtor(tx, actor, b.debtorPersonId);
        diff.debtorPersonId = [n.debtor_person_id, b.debtorPersonId];
      }
      if (b.lineIds) {
        diff.lineIds = [(await linesOf(tx, actor.organizationId, n.id)).map((l) => l.id), b.lineIds];
        await putLines(tx, n, b.lineIds);
      }
      for (const o of b.overrides ?? []) {
        const l = await tx.selectFrom('fee_line').selectAll().where('id', '=', o.lineId).where('notice_id', '=', n.id).executeTakeFirst();
        if (!l) throw notFound('Anspruch');
        // The calculated amount again: no longer a deviation, so no reason either.
        const override_reason = o.amountCents === lineAmount({ cents: l.unit_cents!, places: l.places, months: l.months }) ? null : o.reason;
        await tx.updateTable('fee_line').set({ amount_cents: o.amountCents, override_reason }).where('id', '=', l.id).execute();
        diff[`amountCents.${l.id}`] = [l.amount_cents, o.amountCents];
        diff[`overrideReason.${l.id}`] = [l.override_reason, override_reason];
      }
      await tx.updateTable('fee_notice').set({ debtor_person_id: b.debtorPersonId ?? n.debtor_person_id, via_agent: n.via_agent || isAgent(actor) }).where('id', '=', n.id).execute();
      await audit(tx, actor.organizationId, actor, { action: 'fee_notice.updated', entityType: 'fee_notice', entityId: n.id, personId: b.debtorPersonId ?? n.debtor_person_id, diff });
      return detail(tx, actor, n.id);
    });
    setETag(reply, versionOf(new Date(after.updatedAt)));
    return after;
  });

  app.delete('/fee-notices/:id', { schema: { tags, summary: 'Entwurf löschen; die Ansprüche sind wieder offen', params: idParam, response: { 204: z.null() } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await db.transaction().execute(async (tx) => {
      const n = await lockDraft(tx, actor, req.params.id);
      await tx.updateTable('fee_line').set({ notice_id: null }).where('notice_id', '=', n.id).execute();
      await tx.deleteFrom('fee_notice').where('id', '=', n.id).execute();
      await audit(tx, actor.organizationId, actor, { action: 'fee_notice.deleted', entityType: 'fee_notice', entityId: n.id, personId: n.debtor_person_id });
    });
    return reply.status(204).send(null);
  });

  // Both papers name the debtor: they need persons:read like every other place with a name.
  app.get('/fee-notices/:id/preview.pdf', { schema: { tags, summary: 'Vorschau als PDF', params: idParam } }, async (req, reply) => {
    const actor = requireActor(req);
    const n = await openRow(db, actor, 'fee_notice', req.params.id, 'fees', 'read');
    if (!seesPeople(actor)) throw forbidden('persons:read');
    if (n.status !== 'draft') throw refusal('notice_fixed');
    const { content } = await contentOf(db, n);
    return sendPdf(reply, 'Entwurf.pdf', await renderNotice(draftSnapshot(content, actor, await orgToday(db, actor.organizationId)), { draft: true }));
  });

  app.post('/fee-notices/:id/issue', { schema: { tags, summary: 'Bescheid festsetzen', params: idParam, body: issueInput, response: { 200: noticeDetail } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return db.transaction().execute(async (tx) => issueNotice(tx, actor, await lockDraft(tx, actor, req.params.id), req.body, await orgToday(tx, actor.organizationId)));
  });

  app.get('/fee-notices/:id/notice.pdf', { schema: { tags, summary: 'Der festgesetzte Bescheid als PDF', params: idParam } }, async (req, reply) => {
    const actor = requireActor(req);
    const n = await openRow(db, actor, 'fee_notice', req.params.id, 'fees', 'read');
    if (!seesPeople(actor)) throw forbidden('persons:read');
    const f = n.file_id ? await db.selectFrom('file').select(['name', 'sha256']).where('id', '=', n.file_id).executeTakeFirst() : undefined;
    if (!f) throw notFound('Datei');
    return sendPdf(reply, f.name, await getBlob(f.sha256));
  });

  app.post('/fee-notices/:id/post', { schema: { tags, summary: 'Aufgabe zur Post eintragen', params: idParam, body: postInput, response: { 200: noticeDetail } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const { postedOn, postedBy } = req.body;
    return db.transaction().execute(async (tx) => {
      const n = await lockNotice(tx, actor, req.params.id);
      if (n.status !== 'issued') throw new Problem(409, 'notice-not-issued', 'Dieser Bescheid ist nicht festgesetzt.', 'Nur ein festgesetzter Bescheid geht zur Post und lässt sich aufheben.');
      if (n.posted_on) throw refusal('notice_fixed', 'Der Tag der Aufgabe zur Post ist schon eingetragen.');
      await notInFuture(tx, actor, 'postedOn', postedOn);
      if (postedOn < n.issued_on!) throw invalid('postedOn', 'Der Bescheid wurde erst danach festgesetzt.');
      await tx.updateTable('fee_notice').set({ posted_on: postedOn, posted_by: postedBy }).where('id', '=', n.id).execute();
      await audit(tx, actor.organizationId, actor, { action: 'fee_notice.posted', entityType: 'fee_notice', entityId: n.id, personId: n.debtor_person_id, diff: { postedOn: [null, postedOn], postedBy: [null, postedBy] } });
      return detail(tx, actor, n.id);
    });
  });

  app.post('/fee-notices/:id/cancel', { schema: { tags, summary: 'Bescheid aufheben, auf Wunsch mit neuem Entwurf', params: idParam, body: cancelInput, response: { 200: cancelResult } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await openRow(db, actor, 'fee_notice', req.params.id, 'fees', 'write');
    requireStepUp(actor);
    const { reason, replace } = req.body;
    return db.transaction().execute(async (tx) => {
      const n = await lockNotice(tx, actor, req.params.id);
      if (n.status !== 'issued') throw new Problem(409, 'notice-not-issued', 'Dieser Bescheid ist nicht festgesetzt.', 'Nur ein festgesetzter Bescheid geht zur Post und lässt sich aufheben.');
      await tx.updateTable('fee_notice').set({ status: 'cancelled', cancelled_on: await orgToday(tx, actor.organizationId), cancel_reason: reason }).where('id', '=', n.id).execute();
      const next = replace ? (await tx.insertInto('fee_notice').values({ organization_id: actor.organizationId, grave_id: n.grave_id, debtor_person_id: n.debtor_person_id, replaces_id: n.id, created_by: actor.userId }).returning('id').executeTakeFirstOrThrow()).id : null;
      // Without a replacement the claims are open again, so none is forgotten.
      await tx.updateTable('fee_line').set({ notice_id: next }).where('notice_id', '=', n.id).execute();
      await audit(tx, actor.organizationId, actor, { action: 'fee_notice.cancelled', entityType: 'fee_notice', entityId: n.id, personId: n.debtor_person_id, diff: { reason: [null, reason], replacedBy: [null, next] } });
      if (next) await audit(tx, actor.organizationId, actor, { action: 'fee_notice.created', entityType: 'fee_notice', entityId: next, personId: n.debtor_person_id, diff: { replaces: [null, n.id] } });
      return { notice: await detail(tx, actor, n.id), replacement: next ? await detail(tx, actor, next) : null };
    });
  });

  app.post('/fee-notices/:id/payments', { schema: { tags, summary: 'Zahlung eintragen', params: idParam, body: paymentInput, response: { 201: noticeDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const b = req.body;
    const after = await db.transaction().execute(async (tx) => {
      const n = await lockNotice(tx, actor, req.params.id);
      // A cancelled notice still takes entries: money that came in for it has to go back.
      if (n.status === 'draft') throw new Problem(409, 'notice-not-issued', 'Dieser Bescheid ist noch nicht festgesetzt.', 'Zahlungen gibt es erst danach.');
      await notInFuture(tx, actor, 'paidOn', b.paidOn);
      const { paid } = await tx.selectFrom('payment').select(sql<number>`coalesce(sum(cents), 0)::int`.as('paid')).where('notice_id', '=', n.id).executeTakeFirstOrThrow();
      if (paid + b.cents < 0) throw invalid('cents', 'So viel ist auf diesen Bescheid nicht eingegangen.');
      const p = await tx.insertInto('payment').values({ organization_id: actor.organizationId, notice_id: n.id, paid_on: b.paidOn, cents: b.cents, note: b.note, created_by: actor.userId }).returning('id').executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'payment.created', entityType: 'payment', entityId: p.id, personId: n.debtor_person_id, diff: { cents: [null, b.cents], paidOn: [null, b.paidOn] } });
      return detail(tx, actor, n.id);
    });
    return reply.status(201).send(after);
  });
};

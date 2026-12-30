import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { sql, type Selectable } from 'kysely';
import { z } from 'zod';
import { addDays, addMonthsKeepDay, minDate } from '../../../shared/dates.ts';
import { idParam, inlineQuery } from '../../../shared/friedhof/common.ts';
import { marker, markerCheck, markerCheckInput, markerInput, markerPatch, markerPhoto, markerQuery, type Marker, type MarkerCheck } from '../../../shared/friedhof/markers.ts';
import { versionOf } from '../../../shared/version.ts';
import { audit, diffOf } from '../../audit.ts';
import { requireActor } from '../../auth/session.ts';
import type { Db } from '../../db.ts';
import { getBlob } from '../../files/store.ts';
import { openRow } from '../../friedhof/access.ts';
import { storeFile } from '../../friedhof/files.ts';
import { readUpload } from '../../friedhof/images.ts';
import { refusal } from '../../friedhof/refusals.ts';
import type { MarkerCheckTable, MarkerTable } from '../../friedhof/tables.ts';
import { assertIfMatch, setETag } from '../../http/concurrency.ts';
import { notFound, Problem } from '../../http/problem.ts';
import { acceptRawBytes, bytesOf, sendFile, uploadName } from '../../http/upload.ts';
import { checkListPdf } from '../../pdf/friedhof/checkList.ts';
import { assertCanAdd } from '../../limits.ts';
import { requirePermission, requirePerson } from '../../policy.ts';
import { orgToday } from '../../tenant.ts';

/** Gravestones and stability checks (design.md §2, lane l5). The result is what the tester says; the app never calls a stone safe. */
const tags = ['checks'];
type CheckRow = Selectable<MarkerCheckTable>;
/** Checks are due once a year; a defect is due on its deadline, and without one from the day it was found. */
const CHECK_MONTHS = 12;
const SOON_DAYS = 30;

const checkDto = (c: CheckRow): MarkerCheck => ({ id: c.id, checkedOn: c.checked_on, tester: c.tester, method: c.method, result: c.result, finding: c.finding, action: c.action, fixUntil: c.fix_until, hasPhoto: !!c.file_id });
function dueOn(c: CheckRow | undefined) {
  if (!c) return null;
  const next = addMonthsKeepDay(c.checked_on, CHECK_MONTHS);
  return c.result === 'ok' ? next : minDate(c.fix_until ?? c.checked_on, next);
}
const markerColumns = (m: z.infer<typeof markerPatch>): Partial<Omit<Selectable<MarkerTable>, 'id'>> => Object.fromEntries(Object.entries({
  description: m.description, height_cm: m.heightCm, permit_on: m.permitOn, permit_reference: m.permitReference, origin_proof: m.originProof, removed_on: m.removedOn,
}).filter(([, v]) => v !== undefined));

/** Stones in the order somebody walks: cemetery, field, grave number, with 2 before 10. */
async function markersOf(db: Db, organizationId: string, f: { id?: string; cemeteryId?: string; graveId?: string }): Promise<Marker[]> {
  const rows = await db.selectFrom('marker as m').innerJoin('grave as g', 'g.id', 'm.grave_id').innerJoin('cemetery as c', 'c.id', 'g.cemetery_id').leftJoin('section as s', 's.id', 'g.section_id')
    .selectAll('m').select(['g.number', 'g.cemetery_id', 'c.name as cemetery', 's.name as section']).where('m.organization_id', '=', organizationId)
    .$if(!!f.id, (q) => q.where('m.id', '=', f.id!)).$if(!!f.cemeteryId, (q) => q.where('g.cemetery_id', '=', f.cemeteryId!)).$if(!!f.graveId, (q) => q.where('m.grave_id', '=', f.graveId!))
    // A stone that was taken away stays on the page of its grave, but nobody walks to it.
    .$if(!f.id && !f.graveId, (q) => q.where('m.removed_on', 'is', null)).execute();
  const last = new Map((await db.selectFrom('marker_check').distinctOn('marker_id').selectAll().where(sql<boolean>`marker_id = any(${rows.map((r) => r.id)}::uuid[])`).orderBy('marker_id').orderBy('checked_on', 'desc').orderBy('id', 'desc').execute()).map((c) => [c.marker_id, c]));
  const order = new Intl.Collator('de', { numeric: true }).compare;
  return rows.sort((a, b) => order(a.cemetery, b.cemetery) || order(a.section ?? '', b.section ?? '') || order(a.number, b.number) || order(a.id, b.id)).map((m) => {
    const check = last.get(m.id);
    return {
      id: m.id, grave: { id: m.grave_id, number: m.number }, cemeteryId: m.cemetery_id, sectionName: m.section, description: m.description, heightCm: m.height_cm, permitOn: m.permit_on, permitReference: m.permit_reference,
      originProof: m.origin_proof, removedOn: m.removed_on, lastCheck: check ? checkDto(check) : null, dueOn: m.removed_on ? null : dueOn(check), updatedAt: m.updated_at.toISOString(),
    };
  });
}

export const markersRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  acceptRawBytes(app);

  app.get('/markers', { schema: { tags, summary: 'Grabmale in der Reihenfolge des Rundgangs', querystring: markerQuery, response: { 200: z.array(marker) } } }, async (req) => {
    const actor = requireActor(req);
    requirePermission(actor, 'checks', 'read');
    const { due, ...where } = req.query;
    const list = await markersOf(db, actor.organizationId, where);
    if (!due) return list;
    const soon = addDays(await orgToday(db, actor.organizationId), SOON_DAYS);
    return list.filter((m) => !m.removedOn && (!m.dueOn || m.dueOn <= soon));
  });

  app.post('/graves/:id/markers', { schema: { tags, summary: 'Grabmal eintragen', params: idParam, body: markerInput, response: { 201: marker } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const grave = await openRow(db, actor, 'grave', req.params.id, 'checks', 'write');
    const created = await db.transaction().execute(async (tx) => {
      const row = await tx.insertInto('marker').values({ ...markerColumns(req.body), description: req.body.description, organization_id: actor.organizationId, grave_id: grave.id }).returningAll().executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'marker.created', entityType: 'marker', entityId: row.id, diff: { description: [null, row.description] } });
      return (await markersOf(tx, actor.organizationId, { id: row.id }))[0]!;
    });
    setETag(reply, versionOf(new Date(created.updatedAt)));
    return reply.status(201).send(created);
  });

  app.patch('/markers/:id', { schema: { tags, summary: 'Grabmal ändern (If-Match)', params: idParam, body: markerPatch, response: { 200: marker } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const changed = await db.transaction().execute(async (tx) => {
      const before = await openRow(tx, actor, 'marker', req.params.id, 'checks', 'write', { lock: true });
      assertIfMatch(req, versionOf(before.updated_at));
      const change = markerColumns(req.body);
      if (change.removed_on && change.removed_on > (await orgToday(tx, actor.organizationId))) throw refusal('future_day');
      const diff = diffOf(before, change);
      if (Object.keys(diff).length) {
        await tx.updateTable('marker').set(change).where('id', '=', before.id).execute();
        await audit(tx, actor.organizationId, actor, { action: 'marker.updated', entityType: 'marker', entityId: before.id, diff });
      }
      return (await markersOf(tx, actor.organizationId, { id: before.id }))[0]!;
    });
    setETag(reply, versionOf(new Date(changed.updatedAt)));
    return changed;
  });

  app.get('/markers/:id/checks', { schema: { tags, summary: 'Prüfungen eines Grabmals', params: idParam, response: { 200: z.array(markerCheck) } } }, async (req) => {
    const actor = requireActor(req);
    const row = await openRow(db, actor, 'marker', req.params.id, 'checks', 'read');
    return (await db.selectFrom('marker_check').selectAll().where('marker_id', '=', row.id).orderBy('checked_on', 'desc').orderBy('id', 'desc').execute()).map(checkDto);
  });

  app.post('/markers/:id/photo', { schema: { tags, summary: 'Foto zu einer Prüfung hochladen (Body: JPEG, PNG oder WebP als application/octet-stream)', params: idParam, consumes: ['application/octet-stream'], response: { 201: markerPhoto } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const row = await openRow(db, actor, 'marker', req.params.id, 'checks', 'write');
    // Without the place and the device a phone writes into its pictures.
    const photo = readUpload(bytesOf(req.body), ['image/jpeg', 'image/png', 'image/webp']);
    const name = uploadName(req, 'Foto');
    const file = await db.transaction().execute(async (tx) => {
      await assertCanAdd(tx, actor.organizationId, 'file', photo.bytes.length);
      return storeFile(tx, actor, { purpose: 'check', name, ...photo, graveId: row.grave_id });
    });
    return reply.status(201).send({ fileId: file.id });
  });

  app.post('/markers/:id/checks', { schema: { tags, summary: 'Prüfung festhalten', params: idParam, body: markerCheckInput, response: { 201: markerCheck } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const c = req.body;
    const row = await db.transaction().execute(async (tx) => {
      const m = await openRow(tx, actor, 'marker', req.params.id, 'checks', 'write', { lock: true });
      if (m.removed_on) throw new Problem(409, 'marker-removed', 'Dieses Grabmal ist entfernt.', 'Trag zuerst ein, dass es wieder steht.');
      if (c.checkedOn > (await orgToday(tx, actor.organizationId))) throw refusal('future_day');
      if (c.fixUntil && c.fixUntil < c.checkedOn) throw new Problem(422, 'validation', 'Die Eingaben sind nicht gültig.', undefined, { errors: [{ field: 'fixUntil', message: 'Die Frist liegt vor der Prüfung.' }] });
      if (c.fileId && !(await tx.selectFrom('file').select('id').where('id', '=', c.fileId).where('organization_id', '=', actor.organizationId).where('grave_id', '=', m.grave_id).where('purpose', '=', 'check').executeTakeFirst())) throw notFound('Datei');
      const saved = await tx.insertInto('marker_check').values({
        organization_id: actor.organizationId, marker_id: m.id, checked_on: c.checkedOn, tester: c.tester, method: c.method, result: c.result, finding: c.finding, action: c.action,
        // Without a defect there is nothing to repair by a day.
        fix_until: c.result === 'ok' ? null : c.fixUntil, file_id: c.fileId, created_by: actor.userId,
      }).returningAll().executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'marker_check.created', entityType: 'marker_check', entityId: saved.id, diff: { result: [null, saved.result], checked_on: [null, saved.checked_on], fix_until: [null, saved.fix_until] } });
      return saved;
    });
    return reply.status(201).send(checkDto(row));
  });

  app.get('/marker-checks/:id/photo', { schema: { tags, summary: 'Foto einer Prüfung', params: idParam, querystring: inlineQuery } }, async (req, reply) => {
    const actor = requireActor(req);
    const check = await openRow(db, actor, 'marker_check', req.params.id, 'checks', 'read');
    const file = check.file_id ? await db.selectFrom('file').select(['name', 'mime_type', 'sha256']).where('id', '=', check.file_id).executeTakeFirst() : undefined;
    if (!file) throw notFound('Datei');
    return sendFile(reply, file, await getBlob(file.sha256), req.query.inline);
  });

  app.get('/cemeteries/:id/check-list.pdf', { schema: { tags, summary: 'Prüfliste für den Rundgang als PDF', params: idParam } }, async (req, reply) => {
    const actor = requireActor(req);
    const cemetery = await openRow(db, actor, 'cemetery', req.params.id, 'checks', 'read');
    const pdf = await checkListPdf({ cemetery: cemetery.name, day: await orgToday(db, actor.organizationId), markers: await markersOf(db, actor.organizationId, { cemeteryId: cemetery.id }) }, req.uiLang);
    return sendFile(reply, { name: `Standsicherheit ${cemetery.name}.pdf`, mime_type: 'application/pdf' }, pdf, true);
  });
};

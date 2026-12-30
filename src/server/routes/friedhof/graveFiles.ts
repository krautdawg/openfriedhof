import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { sql, type Selectable } from 'kysely';
import { z } from 'zod';
import { idParam, inlineQuery, type GraveFilePurpose } from '../../../shared/friedhof/common.ts';
import { graveFile, graveFileQuery } from '../../../shared/friedhof/graves.ts';
import { requireActor } from '../../auth/session.ts';
import { audit } from '../../audit.ts';
import type { Db, FileTable } from '../../db.ts';
import { deleteChain, deletionBlocker, lockChain } from '../../files/chain.ts';
import { getBlob } from '../../files/store.ts';
import { openRow, sealedUntil, seesPeople, seesRestricted } from '../../friedhof/access.ts';
import { storeFile } from '../../friedhof/files.ts';
import { readUpload } from '../../friedhof/images.ts';
import { notFound, Problem } from '../../http/problem.ts';
import { acceptRawBytes, bytesOf, sendFile, uploadName } from '../../http/upload.ts';
import { assertCanAdd } from '../../limits.ts';
import { can, requirePerson, type Actor } from '../../policy.ts';
import { orgToday } from '../../tenant.ts';

/** Papers and photos of a grave (design.md §2, lane l1). */
const tags = ['graves'];
const fileParams = z.object({ id: z.uuid(), fileId: z.uuid() });

export const graveFileDto = (f: Selectable<FileTable>) => ({ id: f.id, purpose: f.purpose as GraveFilePurpose, name: f.name, mimeType: f.mime_type, sizeBytes: Number(f.size_bytes), burialId: f.burial_id, stepId: f.grave_step_id, createdAt: f.created_at.toISOString() });

/** The files of a grave this reader may see: each paper needs the right of its own module, those of a restricted entry the management. */
async function filesOf(db: Db, actor: Actor, graveId: string) {
  const sealed = (await sealedUntil(db, actor, [graveId])).get(graveId) ?? null;
  const purposes: GraveFilePurpose[] = ['grave', ...(seesPeople(actor) ? (['letter'] as const) : []), ...(seesPeople(actor) && can(actor, 'fees', 'read') ? (['notice'] as const) : []), ...(can(actor, 'checks', 'read') ? (['check'] as const) : [])];
  return db.selectFrom('file as f').leftJoin('burial as b', 'b.id', 'f.burial_id').selectAll('f').where('f.grave_id', '=', graveId).where('f.organization_id', '=', actor.organizationId).where('f.superseded_at', 'is', null).where('f.purpose', 'in', purposes)
    .$if(!seesRestricted(actor), (x) => x.where('b.restricted_at', 'is', null))
    // Letters and notices name the holder; the day that counts is that of the step or the notice, else the upload.
    .$if(sealed !== null, (x) => x.where((eb) => eb.or([eb('f.purpose', 'not in', ['letter', 'notice']), sql<boolean>`coalesce((select done_on from grave_step where id = f.grave_step_id), (select issued_on from fee_notice where file_id = f.id), f.created_at::date) > ${sealed}`])));
}

export const graveFilesRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  acceptRawBytes(app);

  app.get('/graves/:id/files', { schema: { tags, summary: 'Dateien und Fotos am Grab', params: idParam, response: { 200: z.array(graveFile) } } }, async (req) => {
    const actor = requireActor(req);
    const g = await openRow(db, actor, 'grave', req.params.id, 'graves', 'read');
    return (await (await filesOf(db, actor, g.id)).orderBy('f.created_at', 'desc').execute()).map(graveFileDto);
  });

  app.post('/graves/:id/files', { schema: { tags, summary: 'Datei oder Foto hochladen (Body: PDF, JPEG, PNG oder WebP als application/octet-stream, Name im Header X-File-Name)', params: idParam, querystring: graveFileQuery, consumes: ['application/octet-stream'], response: { 201: graveFile } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const g = await openRow(db, actor, 'grave', req.params.id, 'graves', 'write');
    const { burialId, stepId } = req.query;
    if (burialId && !(await db.selectFrom('burial').select('id').where('id', '=', burialId).where('grave_id', '=', g.id).executeTakeFirst())) throw notFound('Beisetzung');
    if (stepId && !(await db.selectFrom('grave_step').select('id').where('id', '=', stepId).where('grave_id', '=', g.id).executeTakeFirst())) throw notFound('Schritt');
    const name = uploadName(req, undefined);
    const file = readUpload(bytesOf(req.body));
    const row = await db.transaction().execute(async (tx) => {
      await assertCanAdd(tx, actor.organizationId, 'file', file.bytes.length);
      return storeFile(tx, actor, { purpose: 'grave', name, ...file, graveId: g.id, burialId, graveStepId: stepId });
    });
    reply.status(201);
    return graveFileDto(row);
  });

  app.get('/graves/:id/files/:fileId', { schema: { tags, summary: 'Die Datei; Bescheide nur mit Leserecht auf Gebühren', params: fileParams, querystring: inlineQuery } }, async (req, reply) => {
    const actor = requireActor(req);
    const g = await openRow(db, actor, 'grave', req.params.id, 'graves', 'read');
    const f = await (await filesOf(db, actor, g.id)).where('f.id', '=', req.params.fileId).executeTakeFirst();
    if (!f) throw notFound('Datei');
    return sendFile(reply, f, await getBlob(f.sha256), req.query.inline);
  });

  app.delete('/graves/:id/files/:fileId', { schema: { tags, summary: 'Hochgeladene Datei löschen', params: fileParams, response: { 204: z.null() } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const g = await openRow(db, actor, 'grave', req.params.id, 'graves', 'write');
    const today = await orgToday(db, actor.organizationId);
    await db.transaction().execute(async (tx) => {
      const f = await (await filesOf(tx, actor, g.id)).where('f.id', '=', req.params.fileId).executeTakeFirst();
      const chain = f && (await lockChain(tx, f.id));
      if (!chain) throw notFound('Datei');
      if (f.purpose !== 'grave') throw new Problem(409, 'file-kept', 'Diese Datei gehört zu einem Vorgang.', 'Briefe, Bescheide und Prüfungen bleiben als Nachweis.');
      const blocker = deletionBlocker(chain, today);
      if (blocker) throw new Problem(409, 'retention', blocker);
      await deleteChain(tx, chain);
      await audit(tx, actor.organizationId, actor, { action: 'grave_file.deleted', entityType: 'grave_file', entityId: f.id, diff: { purpose: [f.purpose, null] } });
    });
    reply.status(204);
    return null;
  });
};

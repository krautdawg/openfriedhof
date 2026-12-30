import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { sql } from 'kysely';
import { z } from 'zod';
import { idParam, inlineQuery } from '../../../shared/friedhof/common.ts';
import { cemetery, cemeteryDetail, cemeteryInput, cemeteryPatch, graveFile, section, sectionInput, sectionPatch, type Cemetery } from '../../../shared/friedhof/graves.ts';
import type { GraveState } from '../../../shared/friedhof/status.ts';
import { requireActor } from '../../auth/session.ts';
import { audit, diffOf } from '../../audit.ts';
import type { Db } from '../../db.ts';
import { dropFile, getBlob } from '../../files/store.ts';
import { openRow } from '../../friedhof/access.ts';
import { factsOf, plannedBurials } from '../../friedhof/facts.ts';
import { storeFile } from '../../friedhof/files.ts';
import { readUpload } from '../../friedhof/images.ts';
import { assertIfMatch, setETag, versionOf } from '../../http/concurrency.ts';
import { Problem } from '../../http/problem.ts';
import { acceptRawBytes, bytesOf, sendFile, uploadName } from '../../http/upload.ts';
import { assertCanAdd } from '../../limits.ts';
import { requirePermission, requirePerson } from '../../policy.ts';
import { graveFileDto } from './graveFiles.ts';

/** Cemeteries, sections and the plan file (design.md §2, lane l1). */
const tags = ['graves'];
const COLUMNS = { name: 'name', street: 'street', postalCode: 'postal_code', city: 'city', statuteId: 'statute_id', registerYearly: 'register_yearly', registerFirst: 'register_first', closedOn: 'closed_on' } as const;

async function cemeteriesOf(db: Db, organizationId: string, id?: string): Promise<Cemetery[]> {
  const rows = await db.selectFrom('cemetery as c').innerJoin('statute as s', 's.id', 'c.statute_id').selectAll('c').select('s.name as statute_name')
    .where('c.organization_id', '=', organizationId).$if(!!id, (q) => q.where('c.id', '=', id!)).orderBy('c.name').execute();
  const states = new Map<string, Partial<Record<GraveState, number>>>();
  const facts = await factsOf(db, organizationId, { cemeteryId: id });
  const total = new Map<string, number>();
  const planned = await plannedBurials(db, organizationId, [...facts.values()].filter((f) => f.status.state === 'free').map((f) => f.grave_id));
  for (const f of facts.values()) {
    total.set(f.cemetery_id, (total.get(f.cemetery_id) ?? 0) + 1);
    // Like the list: a grave with a planned burial is not counted as free.
    if (planned.has(f.grave_id)) continue;
    const of = states.get(f.cemetery_id) ?? {};
    of[f.status.state] = (of[f.status.state] ?? 0) + 1;
    states.set(f.cemetery_id, of);
  }
  return rows.map((c) => {
    const of = states.get(c.id) ?? {};
    return {
      id: c.id, name: c.name, street: c.street, postalCode: c.postal_code, city: c.city, statuteId: c.statute_id, statuteName: c.statute_name, registerYearly: c.register_yearly, registerFirst: c.register_first,
      closedOn: c.closed_on, updatedAt: c.updated_at.toISOString(), graves: total.get(c.id) ?? 0, states: of,
    };
  });
}
const sectionsOf = (db: Db, cemeteryId: string, id?: string) => db.selectFrom('section').where('cemetery_id', '=', cemeteryId).$if(!!id, (q) => q.where('id', '=', id!)).orderBy('name')
  .select(['id', 'name', 'closed_on as closedOn', sql<number>`(select count(*)::int from grave where section_id = section.id)`.as('graves')]).execute();
const planOf = (db: Db, cemeteryId: string) => db.selectFrom('file').selectAll().where('cemetery_id', '=', cemeteryId).where('purpose', '=', 'plan').where('superseded_at', 'is', null).orderBy('created_at', 'desc').limit(1).executeTakeFirst();
const numbered = async (db: Db, cemeteryId: string) => !!(await db.selectFrom('burial').select('id').where('cemetery_id', '=', cemeteryId).where('register_no', 'is not', null).limit(1).executeTakeFirst());

async function detailOf(db: Db, organizationId: string, id: string) {
  const [[c], sections, plan, registerLocked] = await Promise.all([cemeteriesOf(db, organizationId, id), sectionsOf(db, id), planOf(db, id), numbered(db, id)]);
  return { ...c!, sections, planFileId: plan?.id ?? null, registerLocked, statuteLocked: c!.graves > 0 };
}

export const cemeteriesRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  acceptRawBytes(app);

  app.get('/cemeteries', { schema: { tags, summary: 'Friedhöfe mit Zahl der Gräber je Zustand', response: { 200: z.array(cemetery) } } }, async (req) => {
    const actor = requireActor(req);
    requirePermission(actor, 'graves', 'read');
    return cemeteriesOf(db, actor.organizationId);
  });

  app.post('/cemeteries', { schema: { tags, summary: 'Friedhof anlegen', body: cemeteryInput, response: { 201: cemeteryDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    requirePermission(actor, 'settings', 'write');
    const b = req.body;
    await openRow(db, actor, 'statute', b.statuteId, 'settings', 'write');
    const id = await db.transaction().execute(async (tx) => {
      await assertCanAdd(tx, actor.organizationId, 'cemetery');
      const c = await tx.insertInto('cemetery').values({ organization_id: actor.organizationId, statute_id: b.statuteId, name: b.name, street: b.street, postal_code: b.postalCode, city: b.city, register_yearly: b.registerYearly, register_first: b.registerFirst }).returning(['id', 'name']).executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'cemetery.created', entityType: 'cemetery', entityId: c.id, diff: { name: [null, c.name] } });
      return c.id;
    });
    reply.status(201);
    return detailOf(db, actor.organizationId, id);
  });

  app.get('/cemeteries/:id', { schema: { tags, summary: 'Ein Friedhof mit Feldern', params: idParam, response: { 200: cemeteryDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    const c = await openRow(db, actor, 'cemetery', req.params.id, 'graves', 'read');
    setETag(reply, versionOf(c.updated_at));
    return detailOf(db, actor.organizationId, c.id);
  });

  app.patch('/cemeteries/:id', { schema: { tags, summary: 'Friedhof ändern (If-Match)', params: idParam, body: cemeteryPatch, response: { 200: cemeteryDetail } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await db.transaction().execute(async (tx) => {
      // The lock also holds back a burial that wants the first number, and a grave that would tie the statute.
      const before = await openRow(tx, actor, 'cemetery', req.params.id, 'settings', 'write', { lock: true });
      assertIfMatch(req, versionOf(before.updated_at));
      const values: Record<string, unknown> = {};
      for (const [api, col] of Object.entries(COLUMNS)) if (req.body[api as keyof typeof COLUMNS] !== undefined) values[col] = req.body[api as keyof typeof COLUMNS];
      const diff = diffOf(before as Record<string, unknown>, values);
      if (!Object.keys(diff).length) return;
      if (diff.statute_id) {
        await openRow(tx, actor, 'statute', req.body.statuteId!, 'settings', 'write');
        if (await tx.selectFrom('grave').select('id').where('cemetery_id', '=', before.id).limit(1).executeTakeFirst()) throw new Problem(409, 'statute-locked', 'Auf diesem Friedhof gibt es schon Gräber.', 'Die Satzung steht dann fest. Ändere ihre Regeln unter Einstellungen → Satzung.');
      }
      if ((diff.register_yearly || diff.register_first) && (await numbered(tx, before.id))) throw new Problem(409, 'register-locked', 'Es gibt schon eine Registernummer.', 'Die Zählung des Registers steht ab der ersten Nummer fest.');
      await tx.updateTable('cemetery').set({ ...values, updated_at: new Date() }).where('id', '=', before.id).execute();
      await audit(tx, actor.organizationId, actor, { action: 'cemetery.updated', entityType: 'cemetery', entityId: before.id, diff });
    });
    return detailOf(db, actor.organizationId, req.params.id);
  });

  app.post('/cemeteries/:id/sections', { schema: { tags, summary: 'Feld anlegen', params: idParam, body: sectionInput, response: { 201: section } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const c = await openRow(db, actor, 'cemetery', req.params.id, 'graves', 'write');
    const x = await db.transaction().execute(async (tx) => {
      const x = await tx.insertInto('section').values({ organization_id: actor.organizationId, cemetery_id: c.id, name: req.body.name }).returningAll().executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'section.created', entityType: 'section', entityId: x.id, diff: { name: [null, x.name] } });
      return x;
    });
    reply.status(201);
    return { id: x.id, name: x.name, closedOn: x.closed_on, graves: 0 };
  });

  app.patch('/sections/:id', { schema: { tags, summary: 'Feld ändern', params: idParam, body: sectionPatch, response: { 200: section } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const before = await db.transaction().execute(async (tx) => {
      const before = await openRow(tx, actor, 'section', req.params.id, 'graves', 'write', { lock: true });
      const values = { ...(req.body.name !== undefined && { name: req.body.name }), ...(req.body.closedOn !== undefined && { closed_on: req.body.closedOn }) };
      const diff = diffOf(before as Record<string, unknown>, values);
      if (Object.keys(diff).length) {
        await tx.updateTable('section').set(values).where('id', '=', before.id).execute();
        await audit(tx, actor.organizationId, actor, { action: 'section.updated', entityType: 'section', entityId: before.id, diff });
      }
      return before;
    });
    return (await sectionsOf(db, before.cemetery_id, before.id))[0]!;
  });

  app.put('/cemeteries/:id/plan', { schema: { tags, summary: 'Plan hochladen (Body: PDF, PNG oder JPEG als application/octet-stream, Name im Header X-File-Name)', params: idParam, consumes: ['application/octet-stream'], response: { 200: graveFile } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await openRow(db, actor, 'cemetery', req.params.id, 'graves', 'write');
    const name = uploadName(req, undefined);
    const file = readUpload(bytesOf(req.body), ['application/pdf', 'image/png', 'image/jpeg']);
    return db.transaction().execute(async (tx) => {
      const c = await openRow(tx, actor, 'cemetery', req.params.id, 'graves', 'write', { lock: true });
      await assertCanAdd(tx, actor.organizationId, 'file', file.bytes.length);
      const old = await planOf(tx, c.id);
      if (old) await dropFile(tx, old.id);
      return graveFileDto(await storeFile(tx, actor, { purpose: 'plan', name, ...file, cemeteryId: c.id }));
    });
  });

  app.get('/cemeteries/:id/plan', { schema: { tags, summary: 'Der Plan als Datei', params: idParam, querystring: inlineQuery } }, async (req, reply) => {
    const actor = requireActor(req);
    const c = await openRow(db, actor, 'cemetery', req.params.id, 'graves', 'read');
    const plan = await planOf(db, c.id);
    if (!plan) throw new Problem(404, 'not-found', 'Ein Plan ist hier noch nicht gespeichert.');
    return sendFile(reply, plan, await getBlob(plan.sha256), req.query.inline);
  });
};

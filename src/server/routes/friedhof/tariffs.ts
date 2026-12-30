import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { sql, type Selectable } from 'kysely';
import { z } from 'zod';
import { emptyBody, idParam } from '../../../shared/friedhof/common.ts';
import { tariffDetail, tariffInput, tariffItem, tariffItemInput, tariffItemPatch, tariffPatch, recalculated, tariffRow, type TariffDetail, type TariffItem } from '../../../shared/friedhof/notices.ts';
import { audit, diffOf } from '../../audit.ts';
import { requireActor } from '../../auth/session.ts';
import type { Db } from '../../db.ts';
import { openRow } from '../../friedhof/access.ts';
import { recalculate, waitingFor } from '../../friedhof/claims.ts';
import { refusal } from '../../friedhof/refusals.ts';
import type { TariffItemTable } from '../../friedhof/tables.ts';
import { assertIfMatch, setETag, versionOf } from '../../http/concurrency.ts';
import { Problem } from '../../http/problem.ts';
import { requirePermission, requirePerson } from '../../policy.ts';

/** Fee schedules (design.md §2, lane l4): one row per version. A claim keeps the item it was charged with, so a used item never changes. */
const tags = ['fees'];

const USED = sql<boolean>`exists (select from fee_line l where l.tariff_item_id = tariff_item.id)`;
const itemDto = (i: Selectable<TariffItemTable>, used: boolean): TariffItem => ({ id: i.id, code: i.code, name: i.name, purpose: i.purpose, graveTypeId: i.grave_type_id, burialKind: i.burial_kind, unit: i.unit, cents: i.cents, publicFee: i.public_fee, taxText: i.tax_text, sort: i.sort, used });

/** Versions of all statutes, the newest first. */
async function details(db: Db, organizationId: string, id?: string): Promise<TariffDetail[]> {
  const rows = await db.selectFrom('tariff as t').innerJoin('statute as s', 's.id', 't.statute_id').selectAll('t').select('s.name as statute_name').where('t.organization_id', '=', organizationId)
    .$if(!!id, (q) => q.where('t.id', '=', id!)).orderBy('s.name').orderBy('t.valid_from', 'desc').execute();
  const items = await db.selectFrom('tariff_item').selectAll().select(USED.as('used')).where('organization_id', '=', organizationId).$if(!!id, (q) => q.where('tariff_id', '=', id!)).orderBy('sort').orderBy('code').execute();
  const waiting = new Map<string, number>();
  for (const t of rows) waiting.set(t.id, (await waitingFor(db, organizationId, t.id).execute()).length);
  return rows.map((t) => {
    const own = items.filter((i) => i.tariff_id === t.id).map((i) => itemDto(i, i.used));
    return { id: t.id, name: t.name, legalBasis: t.legal_basis, validFrom: t.valid_from, statuteId: t.statute_id, statuteName: t.statute_name, items: own, used: own.some((i) => i.used), updatedAt: t.updated_at.toISOString(), claims: waiting.get(t.id)! };
  });
}

/** A price for one grave type counts only under the rules this type belongs to. */
async function assertGraveType(tx: Db, statuteId: string, graveTypeId: string | null | undefined) {
  if (!graveTypeId) return;
  const type = await tx.selectFrom('grave_type').select('id').where('id', '=', graveTypeId).where('statute_id', '=', statuteId).executeTakeFirst();
  if (!type) throw new Problem(422, 'grave-type-foreign', 'Diese Grabart gehört nicht zur Satzung des Tarifs.');
}

const columns = (b: z.infer<typeof tariffItemPatch>) => Object.fromEntries(Object.entries({
  code: b.code, name: b.name, purpose: b.purpose, grave_type_id: b.graveTypeId, burial_kind: b.burialKind, unit: b.unit, cents: b.cents, public_fee: b.publicFee, tax_text: b.taxText, sort: b.sort,
}).filter(([, v]) => v !== undefined));

export const tariffsRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  app.get('/tariffs', { schema: { tags, summary: 'Tarife, alle Fassungen', response: { 200: z.array(tariffRow) } } }, async (req) => {
    const actor = requireActor(req);
    requirePermission(actor, 'fees', 'read');
    return (await details(db, actor.organizationId)).map((t) => ({ ...t, items: t.items.length }));
  });

  app.post('/tariffs', { schema: { tags, summary: 'Fassung eines Tarifs anlegen', body: tariffInput, response: { 201: tariffDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    requirePermission(actor, 'settings', 'write');
    const b = req.body;
    const id = await db.transaction().execute(async (tx) => {
      const own = { organization_id: actor.organizationId };
      await openRow(tx, actor, 'statute', b.statuteId, 'settings', 'write');
      const source = b.copyOf ? await openRow(tx, actor, 'tariff', b.copyOf, 'settings', 'write') : null;
      if (source && source.statute_id !== b.statuteId) throw new Problem(422, 'tariff-foreign', 'Kopieren geht nur innerhalb einer Satzung.', 'Die Preise hängen an ihren Grabarten.');
      const row = await tx.insertInto('tariff').values({ ...own, statute_id: b.statuteId, name: b.name, legal_basis: b.legalBasis, valid_from: b.validFrom }).returning('id').executeTakeFirstOrThrow();
      if (source) {
        await tx.insertInto('tariff_item').columns(['organization_id', 'tariff_id', 'code', 'name', 'purpose', 'grave_type_id', 'burial_kind', 'unit', 'cents', 'public_fee', 'tax_text', 'sort'])
          .expression((eb) => eb.selectFrom('tariff_item').select(['organization_id', sql<string>`${row.id}::uuid`.as('tariff_id'), 'code', 'name', 'purpose', 'grave_type_id', 'burial_kind', 'unit', 'cents', 'public_fee', 'tax_text', 'sort']).where('tariff_id', '=', source.id)).execute();
      }
      await audit(tx, actor.organizationId, actor, { action: 'tariff.created', entityType: 'tariff', entityId: row.id, diff: { name: [null, b.name], validFrom: [null, b.validFrom], copyOf: [null, b.copyOf] } });
      return row.id;
    });
    return reply.status(201).send((await details(db, actor.organizationId, id))[0]!);
  });

  app.get('/tariffs/:id', { schema: { tags, summary: 'Ein Tarif mit Posten', params: idParam, response: { 200: tariffDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    const t = await openRow(db, actor, 'tariff', req.params.id, 'fees', 'read');
    setETag(reply, versionOf(t.updated_at));
    return (await details(db, actor.organizationId, t.id))[0]!;
  });

  app.patch('/tariffs/:id', { schema: { tags, summary: 'Tarif ändern (If-Match)', params: idParam, body: tariffPatch, response: { 200: tariffDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const b = req.body;
    const updated = await db.transaction().execute(async (tx) => {
      const t = await openRow(tx, actor, 'tariff', req.params.id, 'settings', 'write', { lock: true });
      assertIfMatch(req, versionOf(t.updated_at));
      const diff = diffOf(t as Record<string, unknown>, { name: b.name, legal_basis: b.legalBasis, valid_from: b.validFrom });
      if (diff.valid_from && (await details(tx, actor.organizationId, t.id))[0]!.used) throw refusal('tariff_in_use', 'Der Stichtag bleibt. Leg eine neue Fassung des Tarifs an.');
      if (!Object.keys(diff).length) return t;
      const row = await tx.updateTable('tariff').set(Object.fromEntries(Object.entries(diff).map(([k, [, v]]) => [k, v]))).where('id', '=', t.id).returningAll().executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'tariff.updated', entityType: 'tariff', entityId: t.id, diff });
      return row;
    });
    setETag(reply, versionOf(updated.updated_at));
    return (await details(db, actor.organizationId, updated.id))[0]!;
  });

  app.post('/tariffs/:id/recalculate', { schema: { tags, summary: 'Offene Ansprüche, für die diese Fassung gilt, neu berechnen', params: idParam, body: emptyBody, response: { 200: recalculated } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return db.transaction().execute(async (tx) => {
      const t = await openRow(tx, actor, 'tariff', req.params.id, 'fees', 'write');
      let changed = 0;
      const lines = await waitingFor(tx, actor.organizationId, t.id).forUpdate('l').execute();
      for (const l of lines) if (await recalculate(tx, actor, l)) changed++;
      return { changed, left: lines.length - changed };
    });
  });

  app.post('/tariffs/:id/items', { schema: { tags, summary: 'Posten anlegen', params: idParam, body: tariffItemInput, response: { 201: tariffItem } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const row = await db.transaction().execute(async (tx) => {
      const t = await openRow(tx, actor, 'tariff', req.params.id, 'settings', 'write');
      await assertGraveType(tx, t.statute_id, req.body.graveTypeId);
      const i = await tx.insertInto('tariff_item').values({ organization_id: actor.organizationId, tariff_id: t.id, ...columns(req.body) } as never).returningAll().executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'tariff_item.created', entityType: 'tariff_item', entityId: i.id, diff: { code: [null, i.code], cents: [null, i.cents] } });
      return i;
    });
    return reply.status(201).send(itemDto(row, false));
  });

  /** An item with the right to change it, refused once a claim used it (the trigger refuses it too). */
  async function unusedItem(tx: Db, actor: ReturnType<typeof requireActor>, id: string) {
    const i = await openRow(tx, actor, 'tariff_item', id, 'settings', 'write', { lock: true });
    if (await tx.selectFrom('fee_line').select('id').where('tariff_item_id', '=', i.id).limit(1).executeTakeFirst()) throw refusal('tariff_in_use');
    return i;
  }

  app.patch('/tariff-items/:id', { schema: { tags, summary: 'Posten ändern, solange er nicht berechnet wurde', params: idParam, body: tariffItemPatch, response: { 200: tariffItem } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return db.transaction().execute(async (tx) => {
      const i = await unusedItem(tx, actor, req.params.id);
      const diff = diffOf(i as unknown as Record<string, unknown>, columns(req.body));
      if (!Object.keys(diff).length) return itemDto(i, false);
      if (diff.grave_type_id) await assertGraveType(tx, (await openRow(tx, actor, 'tariff', i.tariff_id, 'settings', 'write')).statute_id, req.body.graveTypeId);
      const row = await tx.updateTable('tariff_item').set(columns(req.body)).where('id', '=', i.id).returningAll().executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'tariff_item.updated', entityType: 'tariff_item', entityId: i.id, diff });
      return itemDto(row, false);
    });
  });

  app.delete('/tariff-items/:id', { schema: { tags, summary: 'Posten löschen, solange er nicht berechnet wurde', params: idParam, response: { 204: z.null() } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await db.transaction().execute(async (tx) => {
      const i = await unusedItem(tx, actor, req.params.id);
      await tx.deleteFrom('tariff_item').where('id', '=', i.id).execute();
      await audit(tx, actor.organizationId, actor, { action: 'tariff_item.deleted', entityType: 'tariff_item', entityId: i.id, diff: { code: [i.code, null], name: [i.name, null], cents: [i.cents, null] } });
    });
    return reply.status(204).send(null);
  });
};

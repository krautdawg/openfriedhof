import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { Selectable } from 'kysely';
import { z } from 'zod';
import { emptyBody, TEXT_KEYS, type TextKey } from '../../../shared/friedhof/common.ts';
import { EXAMPLES, isExample, PLACEHOLDERS, textInput, textTemplate, unknownPlaceholders, type TextTemplate } from '../../../shared/friedhof/texts.ts';
import { audit } from '../../audit.ts';
import { requireActor } from '../../auth/session.ts';
import { Problem } from '../../http/problem.ts';
import type { TextTemplateTable } from '../../friedhof/tables.ts';
import { requirePermission, requirePerson } from '../../policy.ts';

/** The operator's own texts (design.md §2, lane l4). Without a row the shipped example shows; it counts for nothing until a person adopts a text. */
const tags = ['graves'];
const keyParams = z.object({ key: z.enum(TEXT_KEYS) });

const dto = (key: TextKey, r?: Selectable<TextTemplateTable>): TextTemplate => ({
  key, body: r?.body ?? EXAMPLES[key], example: EXAMPLES[key], adoptedAt: r?.adopted_at?.toISOString() ?? null, placeholders: [...PLACEHOLDERS[key]], updatedAt: r?.updated_at.toISOString() ?? null,
});

export const templatesRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  app.get('/text-templates', { schema: { tags, summary: 'Eigene Texte und Beispiele', response: { 200: z.array(textTemplate) } } }, async (req) => {
    const actor = requireActor(req);
    requirePermission(actor, 'graves', 'read');
    const rows = await db.selectFrom('text_template').selectAll().where('organization_id', '=', actor.organizationId).execute();
    return TEXT_KEYS.map((key) => dto(key, rows.find((r) => r.key === key)));
  });

  app.put('/text-templates/:key', { schema: { tags, summary: 'Text ändern; er gilt erst nach der Übernahme', params: keyParams, body: textInput, response: { 200: textTemplate } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    requirePermission(actor, 'settings', 'write');
    const { key } = req.params;
    const { body } = req.body;
    const unknown = unknownPlaceholders(key, body);
    if (unknown.length) throw new Problem(422, 'unknown-placeholder', 'Diesen Platzhalter kennt der Text nicht.', `Unbekannt: ${unknown.map((p) => `{${p}}`).join(', ')}`);
    return db.transaction().execute(async (tx) => {
      const before = await tx.selectFrom('text_template').select('body').where('organization_id', '=', actor.organizationId).where('key', '=', key).forUpdate().executeTakeFirst();
      const row = await tx.insertInto('text_template').values({ organization_id: actor.organizationId, key, body })
        .onConflict((oc) => oc.columns(['organization_id', 'key']).doUpdateSet({ body, adopted_at: null, adopted_by: null })).returningAll().executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'text_template.updated', entityType: 'text_template', entityId: row.id, diff: { [key]: [before?.body ?? null, body] } });
      return dto(key, row);
    });
  });

  app.post('/text-templates/:key/adopt', { schema: { tags, summary: 'Text übernehmen', params: keyParams, body: emptyBody, response: { 200: textTemplate } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    requirePermission(actor, 'settings', 'write');
    const { key } = req.params;
    return db.transaction().execute(async (tx) => {
      const own = await tx.selectFrom('text_template').selectAll().where('organization_id', '=', actor.organizationId).where('key', '=', key).forUpdate().executeTakeFirst();
      // Every example fails isExample, so there is a row to adopt behind this line.
      if (!own || isExample(own.body)) throw new Problem(422, 'text-is-example', 'Dieser Text ist noch ein Beispiel.', 'Schreib Deinen eigenen Text: ohne das Wort „Beispiel“ am Anfang und ohne Lücken in eckigen Klammern.');
      const row = await tx.updateTable('text_template').set({ adopted_at: new Date(), adopted_by: actor.userId }).where('id', '=', own.id).returningAll().executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'text_template.adopted', entityType: 'text_template', entityId: row.id, diff: { [key]: [null, row.body] } });
      return dto(key, row);
    });
  });
};

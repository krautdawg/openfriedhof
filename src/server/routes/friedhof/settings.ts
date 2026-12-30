import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { agentSwitch, friedhofSettings, friedhofSettingsPatch, type FriedhofSettings } from '../../../shared/friedhof/settings.ts';
import { audit } from '../../audit.ts';
import { requireActor } from '../../auth/session.ts';
import type { Db } from '../../db.ts';
import { requireAdmin } from '../../friedhof/access.ts';
import { assertIfMatch, setETag, versionOf } from '../../http/concurrency.ts';
import { requirePermission, requirePerson, requireStepUp, type Actor } from '../../policy.ts';

const tags = ['graves'];

/** The row of the organisation, created with the database defaults on first use. */
async function settingsRow(tx: Db, organizationId: string, lock = false) {
  await tx.insertInto('friedhof_settings').values({ organization_id: organizationId }).onConflict((oc) => oc.doNothing()).execute();
  const q = tx.selectFrom('friedhof_settings').selectAll().where('organization_id', '=', organizationId);
  return (lock ? q.forUpdate() : q).executeTakeFirstOrThrow();
}
type Row = Awaited<ReturnType<typeof settingsRow>>;
const dto = async (db: Db, r: Row): Promise<FriedhofSettings> => ({
  regime: r.regime, authority: r.authority, restWord: r.rest_word, religionEnabled: r.religion_enabled, digestMail: r.digest_mail,
  agentsEnabledAt: r.agents_enabled_at?.toISOString() ?? null,
  lastDigestAt: (await db.selectFrom('digest_sent').select((eb) => eb.fn.max('sent_at').as('at')).where('organization_id', '=', r.organization_id).executeTakeFirst())?.at?.toISOString() ?? null, updatedAt: r.updated_at.toISOString(),
});

export const settingsRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  app.get('/friedhof/settings', { schema: { tags, summary: 'Einstellungen des Friedhofs', response: { 200: friedhofSettings } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePermission(actor, 'graves', 'read');
    const r = await settingsRow(db, actor.organizationId);
    setETag(reply, versionOf(r.updated_at));
    return dto(db, r);
  });

  /** Writes changed columns with their audit entry; null when nothing changed. */
  const change = (actor: Actor, set: Partial<Pick<Row, 'regime' | 'authority' | 'rest_word' | 'religion_enabled' | 'digest_mail' | 'agents_enabled_at' | 'agents_enabled_by'>>, action: string, check: (r: Row) => void = () => {}) =>
    db.transaction().execute(async (tx) => {
      const before = await settingsRow(tx, actor.organizationId, true);
      check(before);
      const diff = Object.fromEntries(Object.entries(set).filter(([k, v]) => k !== 'agents_enabled_by' && before[k as keyof Row] !== v).map(([k, v]) => [k, [before[k as keyof Row], v] as [unknown, unknown]]));
      if (!Object.keys(diff).length) return before;
      const after = await tx.updateTable('friedhof_settings').set(set).where('organization_id', '=', actor.organizationId).returningAll().executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action, entityType: 'friedhof_settings', entityId: actor.organizationId, diff });
      return after;
    });

  app.patch('/friedhof/settings', { schema: { tags, summary: 'Einstellungen des Friedhofs ändern (If-Match)', body: friedhofSettingsPatch, response: { 200: friedhofSettings } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    requirePermission(actor, 'settings', 'write');
    const b = req.body;
    const r = await change(actor, {
      ...(b.regime !== undefined && { regime: b.regime }), ...(b.authority !== undefined && { authority: b.authority }), ...(b.restWord !== undefined && { rest_word: b.restWord }),
      ...(b.religionEnabled !== undefined && { religion_enabled: b.religionEnabled }), ...(b.digestMail !== undefined && { digest_mail: b.digestMail }),
    }, 'friedhof_settings.updated', (row) => assertIfMatch(req, versionOf(row.updated_at)));
    setETag(reply, versionOf(r.updated_at));
    return dto(db, r);
  });

  app.put('/friedhof/agents', { schema: { tags, summary: 'Zugriff für Agenten und API-Schlüssel ein- oder ausschalten', body: agentSwitch, response: { 200: friedhofSettings } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    requireAdmin(actor);
    requireStepUp(actor);
    const { enabled } = req.body;
    const { agents_enabled_at: since } = await settingsRow(db, actor.organizationId);
    // Switched on twice keeps the first day.
    return dto(db, await change(actor, { agents_enabled_at: enabled ? (since ?? new Date()) : null, agents_enabled_by: enabled ? actor.userId : null }, enabled ? 'friedhof_agents.enabled' : 'friedhof_agents.disabled'));
  });
};

import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { Selectable } from 'kysely';
import { z } from 'zod';
import { idParam, type SourceOf } from '../../../shared/friedhof/common.ts';
import { belowMinimumOf, confirmInput, graveType, graveTypeInput, graveTypePatch, NEEDED_RULES, PRESETS, restRule, restRuleInput, RULE_GROUPS, startValues, statuteDetail, statuteInput, statutePatch, statutePreset, statuteRow, type StatuteRules } from '../../../shared/friedhof/law.ts';
import { requireActor } from '../../auth/session.ts';
import { audit, diffOf } from '../../audit.ts';
import type { Db } from '../../db.ts';
import { openRow } from '../../friedhof/access.ts';
import type { StatuteRow } from '../../friedhof/facts.ts';
import { refusal } from '../../friedhof/refusals.ts';
import type { GraveTypeTable, RestRuleTable } from '../../friedhof/tables.ts';
import { assertIfMatch, setETag, versionOf } from '../../http/concurrency.ts';
import { Problem } from '../../http/problem.ts';
import { msg } from '../../lang/index.ts';
import { requirePermission, requirePerson, requireStepUp, type Actor } from '../../policy.ts';

/** Statutes, grave types and rest periods (design.md §2, lane l1). */
const tags = ['graves'];

const RULE_COLUMNS = {
  restEndRule: 'rest_end_rule', extensionEnd: 'extension_end', extensionRound: 'extension_round', extensionMinYears: 'extension_min_years', extensionMaxYears: 'extension_max_years',
  noticeMonths: 'notice_months', announceBy: 'announce_by', clearingMonths: 'clearing_months', successorMonths: 'successor_months', restrictMonths: 'restrict_months',
  waitHours: 'wait_hours', waitFrom: 'wait_from', latestValue: 'latest_value', latestUnit: 'latest_unit', latestFrom: 'latest_from', latestKind: 'latest_kind', latestSkipsWeekend: 'latest_skips_weekend',
  ashesValue: 'ashes_value', ashesUnit: 'ashes_unit', ashesKind: 'ashes_kind', feeArisesOn: 'fee_arises_on', paymentDays: 'payment_days', assessYears: 'assess_years', collectYears: 'collect_years', noticeKeepYears: 'notice_keep_years',
  checklist: 'checklist',
} as const satisfies Record<keyof StatuteRules, keyof StatuteRow>;
type Rule = keyof StatuteRules;
const RULES = Object.keys(RULE_COLUMNS) as Rule[];
const TYPE_COLUMNS = { name: 'name', hasRight: 'has_right', extendable: 'extendable', rightYears: 'right_years', places: 'places', coffinsPerPlace: 'coffins_per_place', urnsPerPlace: 'urns_per_place', anonymous: 'anonymous' } as const;

/** Column names and values of a body, for insert, update and audit. */
const columnsOf = (map: Record<string, string>, body: object): Record<string, unknown> => Object.fromEntries(Object.entries(body).filter(([k, v]) => k in map && v !== undefined).map(([k, v]) => [map[k]!, v]));
const rowDto = (s: StatuteRow) => ({ id: s.id, name: s.name, land: s.land, frame: s.frame, confirmedAt: s.confirmed_at?.toISOString() ?? null, updatedAt: s.updated_at.toISOString() });
const typeDto = (t: Selectable<GraveTypeTable>) => ({ id: t.id, name: t.name, hasRight: t.has_right, extendable: t.extendable, rightYears: t.right_years, places: t.places, coffinsPerPlace: t.coffins_per_place, urnsPerPlace: t.urns_per_place, anonymous: t.anonymous, archivedAt: t.archived_at?.toISOString() ?? null, updatedAt: t.updated_at.toISOString() });
const restDto = (r: Selectable<RestRuleTable>) => ({ id: r.id, graveTypeId: r.grave_type_id, kind: r.kind, ageBelow: r.age_below, years: r.years, validFrom: r.valid_from, source: r.source });

async function detailOf(db: Db, s: StatuteRow) {
  const [types, rest] = await Promise.all([
    db.selectFrom('grave_type').selectAll().where('statute_id', '=', s.id).orderBy('name').execute(),
    db.selectFrom('rest_rule').selectAll().where('statute_id', '=', s.id).orderBy('kind').orderBy('age_below', (o) => o.desc().nullsFirst()).orderBy('created_at').execute(),
  ]);
  return {
    ...rowDto(s),
    rules: Object.fromEntries(RULES.map((k) => [k, s[RULE_COLUMNS[k]]])) as unknown as StatuteRules,
    sources: Object.fromEntries(RULES.flatMap((k) => (s.sources[RULE_COLUMNS[k]] ? [[k, s.sources[RULE_COLUMNS[k]]!]] : []))),
    graveTypes: types.map(typeDto), restRules: rest.map(restDto),
    missing: [...NEEDED_RULES.filter((k) => s[RULE_COLUMNS[k]] === null), ...(types.some((t) => !t.archived_at) ? [] : ['graveTypes']), ...(rest.length ? [] : ['restRules'])],
    belowMinimum: belowMinimumOf(s.land, s.frame, s.wait_hours, rest.map(restDto)), minimumSource: s.minimum_source,
  };
}

/** Whoever changes a rule has to confirm the statute again; locks the statute, so a confirmation cannot slip in between. */
async function changeRules<T>(db: Db, actor: Actor, statuteId: string, run: (tx: Db) => Promise<T>): Promise<T> {
  return db.transaction().execute(async (tx) => {
    await openRow(tx, actor, 'statute', statuteId, 'settings', 'write', { lock: true });
    const result = await run(tx);
    await tx.updateTable('statute').set({ confirmed_at: null, confirmed_by: null, updated_at: new Date() }).where('id', '=', statuteId).execute();
    return result;
  });
}

function assertTypeFits(t: { has_right: boolean; extendable: boolean; coffins_per_place: number; urns_per_place: number }) {
  if (t.extendable && !t.has_right) throw new Problem(422, 'grave-type-rules', 'Diese Angaben passen nicht zusammen.', 'Verlängern lässt sich nur eine Grabart mit Nutzungsrecht.');
  if (t.coffins_per_place + t.urns_per_place === 0) throw new Problem(422, 'grave-type-rules', 'Diese Angaben passen nicht zusammen.', 'Eine Grabart braucht Platz für mindestens einen Sarg oder eine Urne.');
}

export const statutesRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  app.get('/statute-presets', { schema: { tags, summary: 'Vorgaben der Länder und Kirchen mit Fundstelle', response: { 200: z.array(statutePreset) } } }, async (req) => {
    const actor = requireActor(req);
    requirePermission(actor, 'graves', 'read');
    return PRESETS.map((p) => ({ ...p, notes: p.notes.map((k) => msg(req.uiLang, `graves.note.${k}`)) }));
  });

  app.get('/statutes', { schema: { tags, summary: 'Satzungen', response: { 200: z.array(statuteRow) } } }, async (req) => {
    const actor = requireActor(req);
    requirePermission(actor, 'graves', 'read');
    return (await db.selectFrom('statute').selectAll().where('organization_id', '=', actor.organizationId).orderBy('name').execute()).map(rowDto);
  });

  app.post('/statutes', { schema: { tags, summary: 'Satzung anlegen, gefüllt aus den Vorgaben', body: statuteInput, response: { 201: statuteDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    requirePermission(actor, 'settings', 'write');
    const start = startValues(req.body.land, req.body.frame);
    const sources = Object.fromEntries(Object.entries(start.sources).map(([k, v]) => [RULE_COLUMNS[k as Rule], v]));
    const row = await db.transaction().execute(async (tx) => {
      const s = await tx.insertInto('statute').values({ organization_id: actor.organizationId, ...req.body, ...columnsOf(RULE_COLUMNS, start.rules), sources: JSON.stringify(sources) }).returningAll().executeTakeFirstOrThrow();
      if (start.rest.length) await tx.insertInto('rest_rule').values(start.rest.map((r) => ({ organization_id: actor.organizationId, statute_id: s.id, kind: r.kind, age_below: r.ageBelow, years: r.years, source: r.source }))).execute();
      await audit(tx, actor.organizationId, actor, { action: 'statute.created', entityType: 'statute', entityId: s.id, diff: { name: [null, s.name], land: [null, s.land], frame: [null, s.frame] } });
      return s;
    });
    reply.status(201);
    return detailOf(db, row);
  });

  app.get('/statutes/:id', { schema: { tags, summary: 'Eine Satzung mit Regeln, Grabarten und Ruhezeiten', params: idParam, response: { 200: statuteDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    const s = await openRow(db, actor, 'statute', req.params.id, 'graves', 'read');
    setETag(reply, versionOf(s.updated_at));
    return detailOf(db, s);
  });

  app.patch('/statutes/:id', { schema: { tags, summary: 'Regeln ändern (If-Match); die Bestätigung fällt weg', params: idParam, body: statutePatch, response: { 200: statuteDetail } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const row = await db.transaction().execute(async (tx) => {
      const before = await openRow(tx, actor, 'statute', req.params.id, 'settings', 'write', { lock: true });
      assertIfMatch(req, versionOf(before.updated_at));
      const { name, ...rules } = req.body;
      const values: Record<string, unknown> = { ...(name !== undefined && { name }), ...columnsOf(RULE_COLUMNS, rules) };
      const after = { ...before, ...values } as StatuteRow;
      if (RULE_GROUPS.some((g) => new Set(g.map((k) => after[RULE_COLUMNS[k]] === null)).size > 1)) throw new Problem(422, 'statute-rules', 'Zu dieser Angabe gehört noch etwas.', 'Wartezeit, Bestattungsfrist und Aschefrist gelten nur vollständig, mit Zahl, Einheit und Beginn. Füll alles aus oder leer alles.');
      if (after.extension_min_years !== null && after.extension_max_years !== null && after.extension_max_years < after.extension_min_years) throw new Problem(422, 'statute-rules', 'Die längste Verlängerung ist kürzer als die kürzeste.');
      // The checklist is a list of tasks, not a rule: changing it or the name keeps the confirmation.
      const changed = RULES.filter((k) => k !== 'checklist' && rules[k] !== undefined && rules[k] !== before[RULE_COLUMNS[k]]);
      if (changed.length) {
        const preset = startValues(before.land, before.frame);
        const own: SourceOf = { origin: 'own', cite: null, url: null, readOn: null };
        const sources = { ...before.sources };
        for (const k of changed) {
          if (rules[k] === null) delete sources[RULE_COLUMNS[k]];
          else sources[RULE_COLUMNS[k]] = rules[k] === preset.rules[k] ? preset.sources[k]! : own;
        }
        Object.assign(values, { sources: JSON.stringify(sources), confirmed_at: null, confirmed_by: null });
      }
      const { sources: _json, ...forDiff } = values;
      const diff = diffOf(before as unknown as Record<string, unknown>, forDiff);
      if (rules.checklist && JSON.stringify(rules.checklist) === JSON.stringify(before.checklist)) delete diff.checklist;
      if (!Object.keys(diff).length) return before;
      const s = await tx.updateTable('statute').set({ ...values, updated_at: new Date() }).where('id', '=', before.id).returningAll().executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'statute.updated', entityType: 'statute', entityId: s.id, diff });
      return s;
    });
    return detailOf(db, row);
  });

  app.post('/statutes/:id/confirm', { schema: { tags, summary: 'Regeln bestätigen; was kürzer ist als das Gesetz, nur mit Fundstelle', params: idParam, body: confirmInput, response: { 200: statuteDetail } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await openRow(db, actor, 'statute', req.params.id, 'settings', 'write');
    requireStepUp(actor);
    return db.transaction().execute(async (tx) => {
      const before = await openRow(tx, actor, 'statute', req.params.id, 'settings', 'write', { lock: true });
      const { missing, belowMinimum } = await detailOf(tx, before);
      if (missing.length) throw refusal('statute_incomplete', msg(req.uiLang, 'graves.missing', { list: missing.map((k) => msg(req.uiLang, `graves.rule.${k as (typeof NEEDED_RULES)[number]}`)).join(', ') }), { missing });
      if (before.confirmed_at) return detailOf(tx, before);
      const minimum_source = belowMinimum.length ? (req.body.minimumSource ?? null) : null;
      if (belowMinimum.length && !minimum_source) throw new Problem(422, 'below-minimum', 'Eine Frist ist kürzer, als das Gesetz erlaubt.', undefined, { belowMinimum, errors: [{ field: 'minimumSource', message: 'Nenn die Fundstelle, die das erlaubt, oder ändere die Frist.' }] });
      const s = await tx.updateTable('statute').set({ minimum_source, confirmed_at: new Date(), confirmed_by: actor.userId, updated_at: new Date() }).where('id', '=', before.id).returningAll().executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'statute.confirmed', entityType: 'statute', entityId: s.id, ...(minimum_source && { diff: { minimumSource: [before.minimum_source, minimum_source], belowMinimum: [null, belowMinimum] } }) });
      return detailOf(tx, s);
    });
  });

  app.post('/statutes/:id/grave-types', { schema: { tags, summary: 'Grabart anlegen', params: idParam, body: graveTypeInput, response: { 201: graveType } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const row = await changeRules(db, actor, req.params.id, async (tx) => {
      const values = columnsOf(TYPE_COLUMNS, req.body) as never as Omit<Selectable<GraveTypeTable>, 'id'>;
      assertTypeFits(values);
      const t = await tx.insertInto('grave_type').values({ ...values, organization_id: actor.organizationId, statute_id: req.params.id }).returningAll().executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'grave_type.created', entityType: 'grave_type', entityId: t.id, diff: { name: [null, t.name] } });
      return t;
    });
    reply.status(201);
    return typeDto(row);
  });

  app.patch('/grave-types/:id', { schema: { tags, summary: 'Grabart ändern (If-Match)', params: idParam, body: graveTypePatch, response: { 200: graveType } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const { statute_id } = await openRow(db, actor, 'grave_type', req.params.id, 'settings', 'write');
    const row = await changeRules(db, actor, statute_id, async (tx) => {
      const before = await openRow(tx, actor, 'grave_type', req.params.id, 'settings', 'write', { lock: true });
      assertIfMatch(req, versionOf(before.updated_at));
      const { archived, ...fields } = req.body;
      const values = { ...columnsOf(TYPE_COLUMNS, fields), ...(archived !== undefined && archived !== !!before.archived_at && { archived_at: archived ? new Date() : null }) };
      const after = { ...before, ...values };
      assertTypeFits(after);
      if (after.has_right !== before.has_right && (await tx.selectFrom('grave').select('id').where('grave_type_id', '=', before.id).limit(1).executeTakeFirst())) throw new Problem(409, 'grave-type-in-use', 'Es gibt schon Gräber dieser Art.', 'Ob eine Grabart ein Nutzungsrecht hat, steht dann fest. Leg eine neue Grabart an.');
      const t = await tx.updateTable('grave_type').set({ ...values, updated_at: new Date() }).where('id', '=', before.id).returningAll().executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'grave_type.updated', entityType: 'grave_type', entityId: t.id, diff: diffOf(before as Record<string, unknown>, values) });
      return t;
    });
    return typeDto(row);
  });

  app.post('/statutes/:id/rest-rules', { schema: { tags, summary: 'Ruhezeit eintragen', params: idParam, body: restRuleInput, response: { 201: restRule } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const b = req.body;
    const row = await changeRules(db, actor, req.params.id, async (tx) => {
      if (b.graveTypeId && (await openRow(tx, actor, 'grave_type', b.graveTypeId, 'settings', 'write')).statute_id !== req.params.id) throw new Problem(422, 'grave-type-foreign', 'Diese Grabart gehört nicht zu dieser Satzung.');
      const r = await tx.insertInto('rest_rule').values({ organization_id: actor.organizationId, statute_id: req.params.id, grave_type_id: b.graveTypeId, kind: b.kind, age_below: b.ageBelow, years: b.years, valid_from: b.validFrom, source: b.source }).returningAll().executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'rest_rule.created', entityType: 'rest_rule', entityId: r.id, diff: { kind: [null, r.kind], ageBelow: [null, r.age_below], years: [null, r.years], validFrom: [null, r.valid_from], source: [null, r.source] } });
      return r;
    });
    reply.status(201);
    return restDto(row);
  });

  app.delete('/rest-rules/:id', { schema: { tags, summary: 'Ruhezeit löschen; eingetragene Beisetzungen behalten ihre Jahre', params: idParam, response: { 204: z.null() } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const { statute_id } = await openRow(db, actor, 'rest_rule', req.params.id, 'settings', 'write');
    await changeRules(db, actor, statute_id, async (tx) => {
      const r = await openRow(tx, actor, 'rest_rule', req.params.id, 'settings', 'write', { lock: true });
      await tx.deleteFrom('rest_rule').where('id', '=', r.id).execute();
      await audit(tx, actor.organizationId, actor, { action: 'rest_rule.deleted', entityType: 'rest_rule', entityId: r.id, diff: { kind: [r.kind, null], ageBelow: [r.age_below, null], years: [r.years, null], source: [r.source, null] } });
    });
    reply.status(204);
    return null;
  });
};

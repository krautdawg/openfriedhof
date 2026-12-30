import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { sql } from 'kysely';
import { z } from 'zod';
import { idParam } from '../../../shared/friedhof/common.ts';
import { restUntil } from '../../../shared/friedhof/clocks.ts';
import { graveCardInput, graveDetail, graveInput, graveList, gravePatch, graveQuery, type GraveRow } from '../../../shared/friedhof/graves.ts';
import { requireActor } from '../../auth/session.ts';
import { audit, diffOf } from '../../audit.ts';
import type { Db } from '../../db.ts';
import { hiddenBurialFields, openRow, peopleByIds, seesRestricted } from '../../friedhof/access.ts';
import { factsOf, plannedBurials, type GraveFacts } from '../../friedhof/facts.ts';
import { restRuleFor } from '../../friedhof/plan.ts';
import { refusal } from '../../friedhof/refusals.ts';
import { writeRight } from '../../friedhof/rightsWrite.ts';
import { findGraves } from '../../friedhof/search.ts';
import { assertIfMatch, setETag, versionOf } from '../../http/concurrency.ts';
import { Problem } from '../../http/problem.ts';
import { requirePermission, requirePerson, type Actor } from '../../policy.ts';
import { orgToday } from '../../tenant.ts';

/** Graves: list, card entry, one grave (design.md §2, lane l1). */
const tags = ['graves'];
const COLUMNS = { number: 'number', typeId: 'grave_type_id', places: 'places', sectionId: 'section_id', blockedReason: 'blocked_reason', reservedNote: 'reserved_note', reservedUntil: 'reserved_until', permanentRest: 'permanent_rest', occupancyKnown: 'occupancy_known', note: 'note' } as const;

const nameOf = (b: { first_names: string | null; last_name: string | null }) => [b.first_names, b.last_name].filter(Boolean).join(' ');

/** Facts with the people of the open right, unless it is restricted for this reader. */
const shownRight = (actor: Actor, f: GraveFacts | undefined) => (f?.right_restricted && !seesRestricted(actor) ? undefined : f);

/** Rows of the list in the order of `ids`. */
async function rowsOf(db: Db, actor: Actor, ids: string[], facts: Map<string, GraveFacts>): Promise<GraveRow[]> {
  if (!ids.length) return [];
  const [graves, resting, people, planned] = await Promise.all([
    db.selectFrom('grave as g').innerJoin('cemetery as c', 'c.id', 'g.cemetery_id').innerJoin('grave_type as t', 't.id', 'g.grave_type_id').leftJoin('section as x', 'x.id', 'g.section_id')
      .select(['g.id', 'g.number', 'g.cemetery_id', 'c.name as cemetery_name', 'g.section_id', 'x.name as section_name', 'g.grave_type_id', 't.name as type_name', 'g.places', 'g.former_numbers']).where('g.id', 'in', ids).execute(),
    db.selectFrom('burial').select(['grave_id', 'first_names', 'last_name', 'restricted_at', sql<string | null>`coalesce(first_buried_on, buried_on)`.as('since')])
      .where('grave_id', 'in', ids).where('status', '=', 'registered').where('removed_on', 'is', null).where('cleared_on', 'is', null).orderBy('buried_on').orderBy('id').execute(),
    peopleByIds(db, actor, ids.map((id) => shownRight(actor, facts.get(id))?.holder_person_id)),
    plannedBurials(db, actor.organizationId, ids),
  ]);
  const byId = new Map(graves.map((g) => [g.id, g]));
  return ids.flatMap((id) => {
    const g = byId.get(id);
    const f = facts.get(id);
    // Deleted between the two reads.
    if (!g || !f) return [];
    const here = resting.filter((b) => b.grave_id === id);
    const since = here.map((b) => b.since);
    return [{
      id, number: g.number, formerNumbers: g.former_numbers, cemeteryId: g.cemetery_id, cemeteryName: g.cemetery_name, sectionId: g.section_id, sectionName: g.section_name, typeId: g.grave_type_id, typeName: g.type_name, places: g.places,
      status: f.status, rightFrom: f.starts_on, restFrom: since.includes(null) ? null : ([...since].sort()[0] ?? null),
      deceased: here.filter((b) => !b.restricted_at || seesRestricted(actor)).map(nameOf), holder: people.get(f.holder_person_id ?? '') ?? null,
      plannedBurial: planned.has(id) ? { on: planned.get(id)! } : null,
    }];
  });
}

/** Whether nothing hangs on a grave: then, and only then, it can go. */
const unused = async (db: Db, graveId: string) => (await sql<{ unused: boolean }>`select not (exists (select from burial where grave_id = ${graveId}) or exists (select from usage_right where grave_id = ${graveId})
  or exists (select from grave_step where grave_id = ${graveId}) or exists (select from fee_line where grave_id = ${graveId}) or exists (select from fee_notice where grave_id = ${graveId})
  or exists (select from marker where grave_id = ${graveId}) or exists (select from file where grave_id = ${graveId})) as unused`.execute(db)).rows[0]!.unused;

async function detailOf(db: Db, actor: Actor, id: string) {
  const facts = await factsOf(db, actor.organizationId, { graveIds: [id] });
  const f = facts.get(id)!;
  const [[row], g, burials, people, deletable] = await Promise.all([
    rowsOf(db, actor, [id], facts),
    db.selectFrom('grave as g').innerJoin('grave_type as t', 't.id', 'g.grave_type_id').selectAll('g').select('t.anonymous').where('g.id', '=', id).executeTakeFirstOrThrow(),
    db.selectFrom('burial').selectAll().where('grave_id', '=', id).orderBy('buried_on', (o) => o.asc().nullsFirst()).orderBy('id').execute(),
    peopleByIds(db, actor, [shownRight(actor, f)?.successor_person_id]),
    unused(db, id),
  ]);
  return {
    ...row!, hasRight: f.has_right, anonymous: g.anonymous, occupancyKnown: g.occupancy_known, permanentRest: g.permanent_rest, blockedReason: g.blocked_reason, reservedNote: g.reserved_note, reservedUntil: g.reserved_until, note: hiddenBurialFields(actor).has('note') ? null : g.note,
    rightId: f.right_id, successor: people.get(f.successor_person_id ?? '') ?? null, addressUnknownSince: row!.holder && f.address_unknown_since,
    burials: burials.map((b) => ({
      id: b.id, status: b.status, origin: b.origin, name: b.restricted_at && !seesRestricted(actor) ? null : nameOf(b) || null, kind: b.kind, placeNo: b.place_no, buriedOn: b.buried_on, buriedText: b.buried_text, restUntil: b.rest_until,
      registerNo: b.register_no === null ? b.legacy_no : b.register_year ? `${b.register_year}/${b.register_no}` : String(b.register_no), removedOn: b.removed_on, clearedOn: b.cleared_on,
    })),
    updatedAt: g.updated_at.toISOString(), deletable,
  };
}

/** The type must belong to the statute of the cemetery and be in use, the section to the cemetery. */
async function assertFits(tx: Db, actor: Actor, c: { id: string; statute_id: string }, g: { typeId?: string; sectionId?: string | null }) {
  const type = g.typeId ? await openRow(tx, actor, 'grave_type', g.typeId, 'graves', 'write') : undefined;
  if (type && type.statute_id !== c.statute_id) throw new Problem(422, 'grave-type-foreign', 'Diese Grabart gehört nicht zu dieser Satzung.');
  if (type?.archived_at) throw new Problem(422, 'grave-type-archived', 'Diese Grabart ist nicht mehr in Gebrauch.');
  if (g.sectionId && (await openRow(tx, actor, 'section', g.sectionId, 'graves', 'write')).cemetery_id !== c.id) throw new Problem(422, 'section-foreign', 'Dieses Feld gehört zu einem anderen Friedhof.');
  return type;
}

async function insertGrave(tx: Db, actor: Actor, b: z.infer<typeof graveInput>) {
  // Locked: the statute of the cemetery stays as it is until the grave is there.
  const c = await openRow(tx, actor, 'cemetery', b.cemeteryId, 'graves', 'write', { lock: true });
  const type = (await assertFits(tx, actor, c, b))!;
  const g = await tx.insertInto('grave').values({ organization_id: actor.organizationId, cemetery_id: c.id, statute_id: c.statute_id, section_id: b.sectionId, number: b.number, grave_type_id: type.id, places: b.places ?? type.places, occupancy_known: b.occupancyKnown }).returningAll().executeTakeFirstOrThrow();
  await audit(tx, actor.organizationId, actor, { action: 'grave.created', entityType: 'grave', entityId: g.id, diff: { number: [null, g.number] } });
  return { grave: g, type };
}

/** "Beispiel, Erna" and "Erna Beispiel"; "Lindenweg 3, 00000 Beispielhausen". What does not split stays whole. */
function holderOf(name: string, address: string | null) {
  const comma = name.indexOf(',');
  const space = name.lastIndexOf(' ');
  const [last, first] = comma > 0 ? [name.slice(0, comma), name.slice(comma + 1)] : [name.slice(space + 1), name.slice(0, Math.max(space, 0))];
  const place = /^(.*?)[,;\s]*\b(\d{5})\s+(\S.*)$/.exec(address ?? '');
  const text = (s: string | undefined) => s?.trim() || null;
  return { last_name: last.trim(), first_name: text(first), street: place ? text(place[1]) : address, postal_code: text(place?.[2]), city: text(place?.[3]) };
}

/** A holder is the same person only when name and address are equal, like in the import. */
async function holderId(tx: Db, actor: Actor, name: string, address: string | null): Promise<string> {
  requirePermission(actor, 'persons', 'write');
  const p = holderOf(name, address);
  if (address) {
    let q = tx.selectFrom('person').select('id').where('organization_id', '=', actor.organizationId).where('status', '=', 'active').where('anonymised_at', 'is', null);
    for (const [col, v] of Object.entries(p)) q = q.where(sql<boolean>`${sql.ref(col)} is not distinct from ${v}`);
    const same = await q.orderBy('created_at').limit(1).executeTakeFirst();
    if (same) return same.id;
  }
  const row = await tx.insertInto('person').values({ organization_id: actor.organizationId, kind: 'natural', ...p }).returning('id').executeTakeFirstOrThrow();
  await audit(tx, actor.organizationId, actor, { action: 'person.created', entityType: 'person', entityId: row.id, diff: { name: [null, [p.first_name, p.last_name].filter(Boolean).join(' ')] } });
  return row.id;
}

export const gravesRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  app.get('/graves', { schema: { tags, summary: 'Gräber suchen und filtern', querystring: graveQuery, response: { 200: graveList } } }, async (req) => {
    const actor = requireActor(req);
    requirePermission(actor, 'graves', 'read');
    const { ids, facts, nextCursor, total } = await findGraves(db, actor, req.query);
    return { items: await rowsOf(db, actor, ids, facts), nextCursor, total };
  });

  app.post('/graves', { schema: { tags, summary: 'Grab anlegen', body: graveInput, response: { 201: graveDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    requirePermission(actor, 'graves', 'write');
    const { grave } = await db.transaction().execute((tx) => insertGrave(tx, actor, req.body));
    reply.status(201);
    return detailOf(db, actor, grave.id);
  });

  app.post('/graves/cards', { schema: { tags, summary: 'Karteikarte abschreiben: Grab, Recht und frühere Beisetzungen', body: graveCardInput, response: { 201: graveDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    requirePermission(actor, 'graves', 'write');
    const b = req.body;
    if (b.rightEndsOn && b.rightEndsText) throw new Problem(422, 'card', 'Das Ende steht als Datum und als Text da.', 'Nur eines von beiden.');
    if (b.burials.some((x) => x.buriedOn && x.buriedText)) throw new Problem(422, 'card', 'Der Tag steht als Datum und als Text da.', 'Nur eines von beiden.');
    if (b.holderAddress && !b.holderName) throw new Problem(422, 'card', 'Zur Anschrift fehlt der Name.');
    const today = await orgToday(db, actor.organizationId);
    if (b.burials.some((x) => x.buriedOn && x.buriedOn > today)) throw refusal('future_day', 'Eine Beisetzung auf der Karte liegt in der Zukunft.');
    const id = await db.transaction().execute(async (tx) => {
      const { grave, type } = await insertGrave(tx, actor, b);
      if (!type.has_right && (b.rightEndsOn || b.rightEndsText)) throw new Problem(422, 'card', 'Diese Grabart hat kein Nutzungsrecht mit eigenem Ende.', 'Lass das Ende leer. Das Grab endet mit der Ruhezeit.');
      if (b.burials.some((x) => (x.placeNo ?? 1) > grave.places)) throw refusal('place_missing');
      const statute = await tx.selectFrom('statute').select('rest_end_rule').where('id', '=', grave.statute_id).executeTakeFirstOrThrow();
      const rules = await tx.selectFrom('rest_rule').selectAll().where('statute_id', '=', grave.statute_id).execute();
      for (const x of b.burials) {
        // A card without day or kind keeps an unknown rest period: the grave stays unclear, never free.
        const rule = x.buriedOn && x.kind && statute.rest_end_rule ? restRuleFor(rules, { graveTypeId: type.id, kind: x.kind, age: null, day: x.buriedOn }) : null;
        const row = await tx.insertInto('burial').values({
          organization_id: actor.organizationId, cemetery_id: grave.cemetery_id, grave_id: grave.id, place_no: x.placeNo, status: 'registered', origin: 'import', last_name: x.lastName, first_names: x.firstNames, kind: x.kind, buried_on: x.buriedOn, buried_text: x.buriedText,
          ...(rule && { rest_years: rule.years, rest_until: restUntil(x.buriedOn!, rule.years, statute.rest_end_rule!), rest_source: rule.source }),
        }).returning('id').executeTakeFirstOrThrow();
        await audit(tx, actor.organizationId, actor, { action: 'burial.created', entityType: 'burial', entityId: row.id, diff: { grave: [null, grave.number] } });
      }
      if (b.holderName || b.rightEndsOn || b.rightEndsText) {
        await writeRight(tx, actor, { kind: 'taken_over', graveId: grave.id, holderId: b.holderName ? await holderId(tx, actor, b.holderName, b.holderAddress) : null, startsOn: null, endsOn: b.rightEndsOn, endsText: b.rightEndsText, happenedOn: today });
      }
      return grave.id;
    });
    reply.status(201);
    return detailOf(db, actor, id);
  });

  app.get('/graves/:id', { schema: { tags, summary: 'Ein Grab mit Zustand, Beisetzungen und Recht', params: idParam, response: { 200: graveDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    const g = await openRow(db, actor, 'grave', req.params.id, 'graves', 'read');
    setETag(reply, versionOf(g.updated_at));
    return detailOf(db, actor, g.id);
  });

  app.patch('/graves/:id', { schema: { tags, summary: 'Grab ändern (If-Match)', params: idParam, body: gravePatch, response: { 200: graveDetail } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await db.transaction().execute(async (tx) => {
      const before = await openRow(tx, actor, 'grave', req.params.id, 'graves', 'write', { lock: true });
      if (req.body.note !== undefined && hiddenBurialFields(actor).has('note')) throw new Problem(403, 'forbidden', 'Dafür fehlt Dir die Berechtigung.');
      assertIfMatch(req, versionOf(before.updated_at));
      const values: Record<string, unknown> = {};
      for (const [api, col] of Object.entries(COLUMNS)) if (req.body[api as keyof typeof COLUMNS] !== undefined) values[col] = req.body[api as keyof typeof COLUMNS];
      // Without a reservation there is no last day of it.
      if (values.reserved_note === null) values.reserved_until = null;
      const reservation = { ...before, ...values };
      if ((reservation.reserved_note === null) !== (reservation.reserved_until === null)) {
        const missing = reservation.reserved_until === null ? { field: 'reservedUntil', message: 'Bis wann gilt die Vormerkung?' } : { field: 'reservedNote', message: 'Für wen ist das Grab vorgemerkt?' };
        throw refusal('reservation_end', undefined, { errors: [missing] });
      }
      const diff = diffOf(before as Record<string, unknown>, values, new Set(['note']));
      if (!Object.keys(diff).length) return;
      // The old number stays findable; a number that came back is no former one.
      if (diff.number) values.former_numbers = [...new Set([...before.former_numbers, before.number])].filter((n) => n !== req.body.number);
      await assertFits(tx, actor, { id: before.cemetery_id, statute_id: before.statute_id }, { ...(diff.grave_type_id && { typeId: req.body.typeId }), ...(diff.section_id && { sectionId: req.body.sectionId }) });
      if (diff.grave_type_id) {
        const types = await tx.selectFrom('grave_type').select('has_right').where('id', 'in', [before.grave_type_id, req.body.typeId!]).execute();
        const open = await tx.selectFrom('usage_right').select('id').where('grave_id', '=', before.id).where('closed_on', 'is', null).executeTakeFirst();
        if (open && new Set(types.map((t) => t.has_right)).size > 1) throw refusal('grave_type_right_open');
      }
      if (diff.places) {
        const { n } = await tx.selectFrom('burial').select(sql<number>`coalesce(max(place_no), 0)::int`.as('n')).where('grave_id', '=', before.id).where('removed_on', 'is', null).where('cleared_on', 'is', null).executeTakeFirstOrThrow();
        if (n > req.body.places!) throw new Problem(409, 'places-in-use', 'Auf einer dieser Stellen ruht noch jemand.', `Das Grab braucht mindestens ${n} Stellen.`);
      }
      await tx.updateTable('grave').set({ ...values, updated_at: new Date() }).where('id', '=', before.id).execute();
      await audit(tx, actor.organizationId, actor, { action: 'grave.updated', entityType: 'grave', entityId: before.id, diff });
    });
    return detailOf(db, actor, req.params.id);
  });

  app.delete('/graves/:id', { schema: { tags, summary: 'Unbenutztes Grab löschen', params: idParam, response: { 204: z.null() } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await db.transaction().execute(async (tx) => {
      const g = await openRow(tx, actor, 'grave', req.params.id, 'graves', 'write', { lock: true });
      if (!(await unused(tx, g.id))) throw new Problem(409, 'grave-in-use', 'Dieses Grab lässt sich nicht löschen.', 'An ihm hängen Einträge: Beisetzung, Recht, Schritt, Gebühr, Grabmal oder Datei.');
      await tx.deleteFrom('grave').where('id', '=', g.id).execute();
      await audit(tx, actor.organizationId, actor, { action: 'grave.deleted', entityType: 'grave', entityId: g.id, diff: { number: [g.number, null] } });
    });
    reply.status(204);
    return null;
  });
};

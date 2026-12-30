import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { sql } from 'kysely';
import { z } from 'zod';
import type { ImportProblem } from '../../../shared/friedhof/common.ts';
import { emptyBody, idParam } from '../../../shared/friedhof/common.ts';
import { ABOUT_PEOPLE, importCommitInput, importDetail, importMapping, importRow, importRowList, importRowPatch, importRowQuery, importRun, importUploadQuery, type ImportDetail, type ImportRun } from '../../../shared/friedhof/imports.ts';
import { requireActor } from '../../auth/session.ts';
import type { Db } from '../../db.ts';
import { hiddenBurialFields, openRow, sealedUntil, seesPeople } from '../../friedhof/access.ts';
import { factsOf } from '../../friedhof/facts.ts';
import { hasError, mappingOf, planOf, type RunMapping, type RunPlan, type RunRow } from '../../friedhof/import/plan.ts';
import { commit, patchRow, preview, remap, undo } from '../../friedhof/import/run.ts';
import { acceptRawBytes, bytesOf, uploadName } from '../../http/upload.ts';
import { requirePermission, requirePerson, requireStepUp, type Actor } from '../../policy.ts';

/** Reading a list of graves or burials (design.md §2 and §4, lane l5). */
const tags = ['graves'];
const rowParams = z.object({ id: z.uuid(), rowNo: z.coerce.number().int().min(1) });
const PAGE = 50;
const MAX_GROUPS = 60;

const runDto = (r: RunRow): ImportRun => ({
  id: r.id, cemeteryId: r.cemetery_id, layout: r.layout, fileName: r.file_name, status: r.status, counts: r.counts ?? {},
  createdAt: r.created_at.toISOString(), committedAt: r.committed_at?.toISOString() ?? null, undoneAt: r.undone_at?.toISOString() ?? null,
});

/** Which columns of the file this reader may see: holders need persons:read, notes and birth dates what the role allows, and a column nobody mapped can hold anything, religion and infection included: nothing hidden, or not at all. */
function visibleColumns(actor: Actor, m: RunMapping) {
  const hidden = hiddenBurialFields(actor);
  return (header: string | null) => {
    if (header === null) return true;
    const field = Object.hasOwn(m.columns, header) ? m.columns[header]! : '';
    if (!field) return seesPeople(actor) && !hidden.size;
    return !((field.startsWith('holder') && !seesPeople(actor)) || (/^(note|occupancy)$/.test(field) && hidden.has('note')) || (field.endsWith('birthDate') && hidden.has('birth_date')));
  };
}
const visibleProblems = (actor: Actor, see: (h: string | null) => boolean, list: ImportProblem[]) => list.filter((p) => seesPeople(actor) || !ABOUT_PEOPLE.includes(p.code)).map((p) => (see(p.column) ? p : { ...p, text: '' }));

async function detail(db: Db, actor: Actor, run: RunRow, plan?: RunPlan): Promise<ImportDetail> {
  const m = mappingOf(run);
  const see = visibleColumns(actor, m);
  plan ??= run.status === 'preview' ? await planOf(db, run, seesPeople(actor)) : undefined;
  const rows = plan?.rows ?? (await db.selectFrom('import_row').select(['skip', 'problems']).where('run_id', '=', run.id).orderBy('row_no').execute());
  const groups = new Map<string, ImportDetail['problems'][number]>();
  for (const r of rows) {
    // A row left out because of its errors still counts; one the person left out does not.
    if (r.skip && !hasError(r)) continue;
    for (const p of visibleProblems(actor, see, r.problems)) {
      // One group per unknown word: each needs its own grave type.
      const key = `${p.code} ${p.code === 'type_unknown' ? p.text : ''}`;
      const g = groups.get(key) ?? { level: p.level, code: p.code, count: 0, example: p.text };
      g.count++;
      groups.set(key, g);
    }
  }
  const same = await db.selectFrom('import_run').select('id').where('organization_id', '=', run.organization_id).where('sha256', '=', run.sha256).where('id', '<>', run.id).where('status', '=', 'committed')
    .where(sql<boolean>`mapping->>'sheet' is not distinct from ${m.sheet}`).orderBy('committed_at', 'desc').executeTakeFirst();
  return {
    ...runDto(run), counts: plan?.counts ?? run.counts ?? {}, header: m.header, mapping: { columns: m.columns, typeMap: m.typeMap, graveTypeDefault: m.graveTypeDefault }, sheets: m.sheets, sheet: m.sheet, droppedColumns: m.dropped,
    sameAs: same?.id ?? null, problems: [...groups.values()].sort((a, b) => a.level.localeCompare(b.level) || b.count - a.count).slice(0, MAX_GROUPS), expected: plan?.expected ?? '',
  };
}

const rowDto = (actor: Actor, r: Omit<z.infer<typeof importRow>, 'cells'>, raw: Record<string, string>, see: (h: string | null) => boolean) => ({
  rowNo: r.rowNo, skip: r.skip, status: r.status, graveId: r.graveId, cells: Object.fromEntries(Object.entries(raw).filter(([h]) => see(h))), problems: visibleProblems(actor, see, r.problems),
});

export const importsRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  acceptRawBytes(app);
  /** The run locked for a change, with the right and the organisation checked. */
  const change = (actor: Actor, id: string, work: (tx: Db, run: RunRow) => Promise<RunRow>) =>
    db.transaction().execute(async (tx) => detail(tx, actor, await work(tx, await openRow(tx, actor, 'import_run', id, 'graves', 'write', { lock: true }))));

  app.get('/imports', { schema: { tags, summary: 'Eingelesene Listen', querystring: z.object({ cemeteryId: z.uuid().optional() }), response: { 200: z.array(importRun) } } }, async (req) => {
    const actor = requireActor(req);
    requirePermission(actor, 'graves', 'read');
    const { cemeteryId } = req.query;
    const rows = await db.selectFrom('import_run').selectAll().where('organization_id', '=', actor.organizationId).$if(!!cemeteryId, (q) => q.where('cemetery_id', '=', cemeteryId!)).orderBy('created_at', 'desc').limit(200).execute();
    return rows.map(runDto);
  });

  app.post('/cemeteries/:id/imports', { schema: { tags, summary: 'Liste einlesen (Body: CSV, XLSX oder ODS als application/octet-stream, Name im Header X-File-Name)', params: idParam, querystring: importUploadQuery, consumes: ['application/octet-stream'], response: { 201: importDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const cemetery = await openRow(db, actor, 'cemetery', req.params.id, 'graves', 'write');
    const input = { ...req.query, bytes: bytesOf(req.body), fileName: uploadName(req, undefined) };
    reply.status(201);
    return db.transaction().execute(async (tx) => detail(tx, actor, await preview(tx, actor, cemetery, input)));
  });

  app.get('/imports/:id', { schema: { tags, summary: 'Ein Lauf mit Zuordnung und Hinweisen', params: idParam, response: { 200: importDetail } } }, async (req) => {
    const actor = requireActor(req);
    return detail(db, actor, await openRow(db, actor, 'import_run', req.params.id, 'graves', 'read'));
  });

  app.put('/imports/:id/mapping', { schema: { tags, summary: 'Spalten zuordnen', params: idParam, body: importMapping, response: { 200: importDetail } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return change(actor, req.params.id, (tx, run) => remap(tx, actor, run, req.body));
  });

  app.get('/imports/:id/rows', { schema: { tags, summary: 'Zeilen mit Hinweisen und dem Zustand, der daraus wird', params: idParam, querystring: importRowQuery, response: { 200: importRowList } } }, async (req) => {
    const actor = requireActor(req);
    const run = await openRow(db, actor, 'import_run', req.params.id, 'graves', 'read');
    const { level, cursor = 0 } = req.query;
    const see = visibleColumns(actor, mappingOf(run));
    let items: z.infer<typeof importRow>[];
    if (run.status === 'preview') {
      // shortcut: the whole list is checked again for each page (measured: tests/friedhof/import/large.test.ts); store the result per row if lists grow.
      const { rows } = await planOf(db, run, seesPeople(actor));
      items = rows.filter((r) => r.rowNo > cursor && (!level || r.problems.some((p) => p.level === level))).slice(0, PAGE + 1).map((r) => rowDto(actor, { ...r, graveId: null }, r.raw, see));
    } else {
      const rows = await db.selectFrom('import_row').selectAll().where('run_id', '=', run.id).where('row_no', '>', cursor).$if(!!level, (q) => q.where(sql<boolean>`problems @> ${JSON.stringify([{ level }])}::jsonb`)).orderBy('row_no').limit(PAGE + 1).execute();
      const graveIds = rows.map((r) => r.grave_id).filter((id) => id !== null);
      const facts = await factsOf(db, run.organization_id, { graveIds });
      // Ended entries that were restricted since: their names are for the management only.
      const closed = await sealedUntil(db, actor, graveIds);
      items = rows.map((r) => rowDto(actor, { rowNo: r.row_no, skip: r.skip, problems: r.problems, graveId: r.grave_id, status: facts.get(r.grave_id ?? '')?.status ?? null }, closed.has(r.grave_id ?? '') ? {} : r.raw, see));
    }
    return { items: items.slice(0, PAGE), nextCursor: items.length > PAGE ? items[PAGE - 1]!.rowNo : null };
  });

  app.patch('/imports/:id/rows/:rowNo', { schema: { tags, summary: 'Zeile auslassen oder berichtigen', params: rowParams, body: importRowPatch, response: { 200: importRow } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const { id, rowNo } = req.params;
    return db.transaction().execute(async (tx) => {
      const run = await openRow(tx, actor, 'import_run', id, 'graves', 'write', { lock: true });
      await patchRow(tx, actor, run, rowNo, req.body);
      const r = (await planOf(tx, run, seesPeople(actor))).rows.find((x) => x.rowNo === rowNo)!;
      return rowDto(actor, { ...r, graveId: null }, r.raw, visibleColumns(actor, mappingOf(run)));
    });
  });

  app.post('/imports/:id/commit', { schema: { tags, summary: 'Liste übernehmen', params: idParam, body: importCommitInput, response: { 200: importDetail } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await openRow(db, actor, 'import_run', req.params.id, 'graves', 'write');
    requireStepUp(actor);
    return change(actor, req.params.id, (tx, run) => commit(tx, actor, run, req.body.expected, req.body.skipErrors));
  });

  app.post('/imports/:id/undo', { schema: { tags, summary: 'Übernahme rückgängig machen', params: idParam, body: emptyBody, response: { 200: importDetail } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await openRow(db, actor, 'import_run', req.params.id, 'graves', 'write');
    requireStepUp(actor);
    return change(actor, req.params.id, (tx, run) => undo(tx, actor, run));
  });
};

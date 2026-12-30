import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../../src/server/config.ts';
import { IDEMPOTENT_ROUTES } from '../../src/server/http/idempotency.ts';
import { AGENT_HIDDEN_PATHS, AGENT_WRITES, PRODUCT_TAGS } from '../../src/server/policy.ts';
import { names } from '../agents/helpers.ts';
import { enrollTotp, reset, testApp, userWithRole } from '../helpers.ts';
import { addExampleGraves, addRegister, addTariff, agentTokens, draftBurial, friedhofOrg, setAgents } from './fixtures.ts';

/**
 * Attack suite of the cemetery routes: every route of the OpenAPI document with a valid request, as another organisation,
 * as each role, without a fresh confirmation, and as an agent with the switch off and on. RIGHTS is the table of
 * design.md §2 (right, then P = person, S = fresh confirmation, H = hidden from agents, A = an agent may write, I =
 * idempotency key). A new route needs a line there, and one in BODIES if it takes a body.
 */
config.rateLimitPerMinute = 1_000_000;
config.filesDir = await mkdtemp(join(tmpdir(), 'of-attack-'));
const ctx = await testApp();
afterAll(() => ctx.close());

const RIGHTS: Record<string, string> = {
  getFriedhofSettings: 'graves:read',
  patchFriedhofSettings: 'settings:write P',
  putFriedhofAgents: 'admin PS',
  getStatutePresets: 'graves:read',
  getStatutes: 'graves:read',
  postStatutes: 'settings:write PI',
  getStatutesId: 'graves:read',
  patchStatutesId: 'settings:write P',
  postStatutesIdConfirm: 'settings:write PS',
  postStatutesIdGraveTypes: 'settings:write PI',
  patchGraveTypesId: 'settings:write P',
  postStatutesIdRestRules: 'settings:write PI',
  deleteRestRulesId: 'settings:write P',
  getCemeteries: 'graves:read',
  postCemeteries: 'settings:write PI',
  getCemeteriesId: 'graves:read',
  patchCemeteriesId: 'settings:write P',
  postCemeteriesIdSections: 'graves:write PI',
  patchSectionsId: 'graves:write P',
  putCemeteriesIdPlan: 'graves:write PH',
  getCemeteriesIdPlan: 'graves:read H',
  getGraves: 'graves:read',
  postGraves: 'graves:write PI',
  postGravesCards: 'graves:write PI',
  getGravesId: 'graves:read',
  patchGravesId: 'graves:write P',
  deleteGravesId: 'graves:write P',
  getGravesIdFiles: 'graves:read',
  postGravesIdFiles: 'graves:write PH',
  getGravesIdFilesFileId: 'graves:read H',
  deleteGravesIdFilesFileId: 'graves:write P',
  getBurials: 'graves:read',
  postBurials: 'graves:write AI',
  getBurialsId: 'graves:read',
  patchBurialsId: 'graves:write A',
  deleteBurialsId: 'graves:write P',
  postBurialsIdRegister: 'graves:write P',
  postBurialsIdCorrect: 'graves:write P',
  postBurialsIdMove: 'graves:write PS',
  putBurialsIdChecklist: 'graves:write P',
  getBurialsIdConfirmationPdf: 'graves:read H',
  getCemeteriesIdRegisterPdf: 'graves:write H',
  getCemeteriesIdRegisterCsv: 'graves:write H',
  getCemeteriesIdGraveDirectoryPdf: 'graves:write H',
  getCemeteriesIdGraveDirectoryCsv: 'graves:write H',
  getGravesIdRights: 'graves:read',
  postGravesIdRights: 'graves:write PI',
  getRightsIdExtension: 'graves:read',
  postRightsIdExtend: 'graves:write PI',
  postRightsIdTransfer: 'graves:write P',
  putRightsIdSuccessor: 'graves:write P',
  postRightsIdCorrect: 'graves:write P',
  postRightsIdClose: 'graves:write PS',
  getRightsIdCertificatePdf: 'persons:read H',
  putPersonsIdHolderInfo: 'persons:write P',
  getDeadlines: 'graves:read',
  getGravesIdSteps: 'graves:read',
  postGravesIdSteps: 'graves:write PI',
  postGravesIdLetters: 'graves:write PI',
  getGravesIdLettersPreviewPdf: 'graves:read H',
  getGravesIdClearing: 'graves:read',
  postGravesIdClear: 'graves:write PS',
  postGravesIdRestrict: 'admin PS',
  getTariffs: 'fees:read',
  postTariffs: 'settings:write PI',
  getTariffsId: 'fees:read',
  patchTariffsId: 'settings:write P',
  postTariffsIdRecalculate: 'fees:write P',
  postTariffsIdItems: 'settings:write PI',
  patchTariffItemsId: 'settings:write P',
  deleteTariffItemsId: 'settings:write P',
  getFeeLines: 'fees:read',
  postFeeLines: 'fees:write PI',
  postFeeLinesIdDrop: 'fees:write P',
  postFeeLinesIdRecalculate: 'fees:write P',
  getFeeNotices: 'fees:read',
  postFeeNotices: 'fees:write AI',
  getFeeNoticesId: 'fees:read',
  patchFeeNoticesId: 'fees:write A',
  deleteFeeNoticesId: 'fees:write P',
  getFeeNoticesIdPreviewPdf: 'fees:read H',
  postFeeNoticesIdIssue: 'fees:write P',
  getFeeNoticesIdNoticePdf: 'fees:read H',
  postFeeNoticesIdPost: 'fees:write P',
  postFeeNoticesIdCancel: 'fees:write PS',
  postFeeNoticesIdPayments: 'fees:write PI',
  getTextTemplates: 'graves:read',
  putTextTemplatesKey: 'settings:write P',
  postTextTemplatesKeyAdopt: 'settings:write P',
  getImports: 'graves:read',
  postCemeteriesIdImports: 'graves:write PH',
  getImportsId: 'graves:read',
  putImportsIdMapping: 'graves:write P',
  getImportsIdRows: 'graves:read',
  patchImportsIdRowsRowNo: 'graves:write P',
  postImportsIdCommit: 'graves:write PS',
  postImportsIdUndo: 'graves:write PS',
  getMarkers: 'checks:read',
  postGravesIdMarkers: 'checks:write PI',
  patchMarkersId: 'checks:write P',
  getMarkersIdChecks: 'checks:read',
  postMarkersIdPhoto: 'checks:write PH',
  postMarkersIdChecks: 'checks:write PI',
  getMarkerChecksIdPhoto: 'checks:read H',
  getCemeteriesIdCheckListPdf: 'checks:read H',
};
const right = (op: string) => { const [need, marks = ''] = RIGHTS[op]!.split(' '); return { need: need!, marks }; };

const ID = '00000000-0000-4000-8000-000000000001';
const DAY = '2026-03-10';
const HASH = 'a'.repeat(64);
/** A valid body per operation; operations without a line get `{}`. */
const BODIES: Record<string, unknown> = {
  patchFriedhofSettings: { digestMail: true },
  putFriedhofAgents: { enabled: true, understood: true },
  postStatutes: { name: 'Angriff', land: 'BB', frame: 'none' },
  patchStatutesId: { noticeMonths: 6 },
  postStatutesIdGraveTypes: { name: 'Angriff', hasRight: true, extendable: true, rightYears: 20, places: 1, coffinsPerPlace: 1, urnsPerPlace: 2, anonymous: false },
  patchGraveTypesId: { name: 'Angriff' },
  postStatutesIdRestRules: { graveTypeId: null, kind: 'urn', ageBelow: 6, years: 10, validFrom: null, source: '§ 1 Angriff' },
  postCemeteries: { name: 'Angriff', statuteId: ID },
  patchCemeteriesId: { name: 'Angriff' },
  postCemeteriesIdSections: { name: 'Angriff' },
  patchSectionsId: { name: 'Angriff' },
  postGraves: { cemeteryId: ID, number: 'X/1', typeId: ID },
  postGravesCards: { cemeteryId: ID, number: 'X/2', typeId: ID },
  patchGravesId: { note: 'Angriff' },
  postBurials: { cemeteryId: ID, lastName: 'Angriff' },
  patchBurialsId: { lastName: 'Angriff' },
  postBurialsIdRegister: { expected: HASH },
  postBurialsIdCorrect: { reason: 'Angriff', changes: { lastName: 'Angriff' } },
  postBurialsIdMove: { removedOn: DAY, authority: 'Angriff', reference: '1', decidedOn: DAY, destination: 'Anderswo' },
  putBurialsIdChecklist: { items: [] },
  postGravesIdRights: { holderPersonId: ID, startsOn: DAY },
  postRightsIdExtend: { years: 5, expected: HASH },
  postRightsIdTransfer: { personId: ID, consentOn: DAY, reason: 'Angriff' },
  putRightsIdSuccessor: { personId: ID },
  postRightsIdCorrect: { reason: 'Angriff', endsOn: '2090-01-01' },
  postRightsIdClose: { closedOn: DAY, kind: 'waived', reason: 'Angriff' },
  putPersonsIdHolderInfo: { addressUnknownSince: null, diedOn: null, note: 'Angriff' },
  postGravesIdSteps: { kind: 'sign', doneOn: DAY },
  postGravesIdLetters: { kind: 'right_ending', doneOn: DAY },
  postGravesIdClear: { doneOn: DAY, expected: HASH },
  postTariffs: { statuteId: ID, name: 'Angriff', legalBasis: 'Angriff', validFrom: DAY },
  patchTariffsId: { name: 'Angriff' },
  postTariffsIdItems: { code: 'X', name: 'Angriff', purpose: 'other', unit: 'once', cents: 1 },
  patchTariffItemsId: { name: 'Angriff' },
  postFeeLines: { graveId: ID, tariffItemId: ID, aroseOn: DAY },
  postFeeLinesIdDrop: { reason: 'Angriff' },
  postFeeNotices: { graveId: ID, debtorPersonId: ID, lineIds: [ID] },
  patchFeeNoticesId: { lineIds: [ID] },
  postFeeNoticesIdIssue: { expected: HASH },
  postFeeNoticesIdPost: { postedOn: DAY, postedBy: 'Angriff' },
  postFeeNoticesIdCancel: { reason: 'Angriff' },
  postFeeNoticesIdPayments: { paidOn: DAY, cents: 1 },
  putTextTemplatesKey: { body: 'Angriff' },
  putImportsIdMapping: { columns: {}, typeMap: {}, graveTypeDefault: null },
  patchImportsIdRowsRowNo: { skip: true },
  postImportsIdCommit: { expected: HASH },
  postGravesIdMarkers: { description: 'Angriff' },
  patchMarkersId: { description: 'Angriff' },
  postMarkersIdChecks: { checkedOn: DAY, tester: 'Angriff', method: 'Druckprobe', result: 'ok' },
};
const QUERY: Record<string, string> = { getRightsIdExtension: '?years=5', getGravesIdLettersPreviewPdf: '?kind=right_ending', postCemeteriesIdImports: '?layout=graves' };
/** Holders in the example; their dead share the last name, so first names and the street tell them apart. */
const HOLDERS = /Erna|Jörg|Hanna|Ilse|Rolf|Lindenweg|Am Anger|Dorfstr|Kirchgasse/;

interface Route { op: string; method: string; path: string; raw: boolean }
interface Answer { status: number; type: string; body: string }
let routes: Route[];
/** Real ids by first path segment: `/graves/{id}` gets a grave, `/rights/{id}` a right. */
let ids: Record<string, string>;
let o: Awaited<ReturnType<typeof friedhofOrg>>;
let tokens: { agent: string; apiKey: string };

beforeAll(async () => {
  await reset(ctx.db);
  o = await friedhofOrg(ctx);
  const { db } = ctx;
  const own = { organization_id: o.organizationId };
  const r = await addRegister(db, o.organizationId);
  const { graves, holders } = await addExampleGraves(db, r);
  const { tariffId, items } = await addTariff(db, r);
  const grave = graves['A/01/01'];
  const one = async (q: { executeTakeFirstOrThrow: () => Promise<{ id: string }> }) => (await q.executeTakeFirstOrThrow()).id;
  const marker = await one(db.insertInto('marker').values({ ...own, grave_id: grave, description: 'Stein' }).returning('id'));
  ids = {
    statutes: r.statuteId, cemeteries: r.cemeteryId, graves: grave, persons: holders.Beispiel, tariffs: tariffId, 'tariff-items': items.P1!, 'grave-types': r.types.wahl, markers: marker,
    sections: await one(db.insertInto('section').values({ ...own, cemetery_id: r.cemeteryId, name: 'A' }).returning('id')),
    'rest-rules': await one(db.selectFrom('rest_rule').select('id').where('kind', '=', 'urn')),
    burials: await draftBurial(db, r, grave, { first_names: 'Frieda', religion: 'GEHEIM-Religion', infectious: true, holder_person_id: holders.Probe, client_person_id: holders.Muster }),
    rights: await one(db.selectFrom('usage_right').select('id').where('grave_id', '=', grave)),
    'fee-notices': await one(db.insertInto('fee_notice').values({ ...own, grave_id: grave, debtor_person_id: holders.Beispiel }).returning('id')),
    'fee-lines': await one(db.insertInto('fee_line').values({ ...own, grave_id: grave, tariff_item_id: items.B1!, text: 'Beisetzung', arose_on: DAY, unit_cents: 15_000, amount_cents: 15_000 }).returning('id')),
    imports: await one(db.insertInto('import_run').values({ ...own, cemetery_id: r.cemeteryId, layout: 'graves', file_name: 'x.csv', sha256: HASH }).returning('id')),
    'marker-checks': await one(db.insertInto('marker_check').values({ ...own, marker_id: marker, checked_on: DAY, tester: 'Ruth Probe', method: 'Druckprobe', result: 'ok' }).returning('id')),
  };
  tokens = await agentTokens(o);
  const doc = ctx.app.swagger() as unknown as { paths: Record<string, Record<string, { operationId: string; tags?: string[] }>> };
  routes = Object.entries(doc.paths).flatMap(([path, ops]) => Object.entries(ops).filter(([, op]) => PRODUCT_TAGS.some((t) => op.tags?.includes(t))).map(([method, op]) => ({ op: op.operationId, method: method.toUpperCase(), path: path.replace('/api/v1', ''), raw: method !== 'get' && /\/(plan|imports|files|photo)$/.test(path) })));
});

async function hit(r: Route, auth: Record<string, string>): Promise<Answer> {
  const url = `/api/v1${r.path}`.replace('{id}', ids[r.path.split('/')[1]!] ?? ID).replace('{key}', 'remedy').replace('{rowNo}', '1').replace(/\{\w+\}/g, ID) + (QUERY[r.op] ?? '');
  const res = await ctx.app.inject({
    method: r.method as 'POST',
    url,
    headers: { ...auth, 'if-match': '*', ...(r.method === 'POST' ? { 'idempotency-key': crypto.randomUUID() } : {}), ...(r.raw ? { 'content-type': 'application/octet-stream', 'x-file-name': 'angriff.pdf' } : {}) },
    ...(r.method === 'GET' ? {} : { payload: r.raw ? Buffer.from('%PDF-1.4 angriff') : ((BODIES[r.op] ?? {}) as object) }),
  });
  return { status: res.statusCode, type: res.statusCode >= 400 ? String(res.json().type).split('/').at(-1)! : '', body: res.body };
}
/** `operation → status type` for every route whose answer is not the expected one. */
async function unexpected(auth: Record<string, string> | (() => Promise<Record<string, string>>), ok: (r: Route, a: Answer) => boolean, only: (r: Route) => boolean = () => true) {
  const out: string[] = [];
  for (const r of routes.filter(only)) {
    const a = await hit(r, typeof auth === 'function' ? await auth() : auth);
    if (!ok(r, a)) out.push(`${r.op} → ${a.status} ${a.type}`);
  }
  return out;
}
const writes = (r: Route) => r.method !== 'GET';
const cookie = (who: keyof (typeof o)['cookies']) => ({ cookie: o.cookies[who] });

describe('the routes', () => {
  it('are exactly those of the design, with their marks', () => {
    expect(routes.map((r) => r.op).sort()).toEqual(Object.keys(RIGHTS).sort());
    const marked = (mark: string) => Object.keys(RIGHTS).filter((op) => right(op).marks.includes(mark)).sort();
    const of = (test: (r: Route) => boolean) => routes.filter(test).map((r) => r.op).sort();
    expect(of((r) => r.method === 'POST' && `/api/v1${r.path.replace(/\{(\w+)\}/g, ':$1')}` in IDEMPOTENT_ROUTES)).toEqual(marked('I'));
    expect([...AGENT_WRITES].sort()).toEqual(marked('A'));
    // A listing shares its path with an upload; the upload itself is closed to agents as a write.
    expect(of((r) => AGENT_HIDDEN_PATHS.test(r.path) || r.op === 'postGravesIdFiles').filter((op) => op !== 'deleteGravesIdFilesFileId')).toEqual(marked('H'));
    expect([...Object.keys(BODIES), ...Object.keys(QUERY)].filter((op) => !(op in RIGHTS))).toEqual([]);
  });
});

describe('attacks on a register', () => {
  it('visitors reach nothing', async () => {
    expect(await unexpected({}, (_, a) => a.status === 401)).toEqual([]);
  });

  it('another organisation finds nothing, whatever its rights', async () => {
    const { createOrganization } = await import('../../src/server/routes/auth.ts');
    const { hashPassword } = await import('../../src/server/auth/password.ts');
    const passwordHash = await hashPassword('ein-sehr-langes-passwort');
    await ctx.db.transaction().execute((tx) => createOrganization(tx, { name: 'Andere Organisation', isDemo: false, hostname: null, admin: { email: 'fremd@example.org', name: 'Fremde Leitung', passwordHash } }));
    const login = await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: 'fremd@example.org', password: 'ein-sehr-langes-passwort' } });
    const foreign = String(login.headers['set-cookie']).split(';')[0]!;
    await enrollTotp(ctx.app, foreign);
    // 404 on each: a 400 would mean the request never reached the check, so BODIES needs a line.
    expect(await unexpected({ cookie: foreign }, (_, a) => a.status === 404, (r) => r.path.includes('{id}'))).toEqual([]);
    expect(await unexpected({ cookie: foreign }, (_, a) => !HOLDERS.test(a.body) && !a.body.includes(ids.graves!), (r) => !writes(r) && !r.path.includes('{id}'))).toEqual([]);
  });

  it('every role reaches what its rights allow, and nothing else', async () => {
    const roles = (await o.as('owner').get('/roles')).body as { name: string; permissions: Record<string, string> }[];
    const rank = { none: 0, read: 1, write: 2 } as Record<string, number>;
    for (const [who, name] of [['staff', 'Friedhofsverwaltung'], ['reader', 'Lesezugriff'], ['ground', 'Friedhofsarbeit']] as const) {
      const { permissions } = roles.find((x) => x.name === name)!;
      const allowed = (r: Route) => { const [module, level] = right(r.op).need.split(':'); return module !== 'admin' && rank[permissions[module!] ?? 'none']! >= rank[level!]!; };
      expect(await unexpected(cookie(who), (_, a) => a.status === 403, (r) => !allowed(r)), name).toEqual([]);
      expect(await unexpected(cookie(who), (_, a) => a.type !== 'forbidden', (r) => allowed(r) && !writes(r)), name).toEqual([]);
    }
    await o.as('owner').post('/roles', { name: 'Ablage', permissions: { documents: 'write', communication: 'write' } });
    const other = await userWithRole(ctx.app, o.cookies.owner, 'Ablage', 'ablage@example.org');
    expect(await unexpected({ cookie: other }, (_, a) => a.status === 403)).toEqual([]);
  });

  it('the people on the ground never see a holder, and hidden fields stay hidden', async () => {
    expect(await unexpected(cookie('ground'), (_, a) => !HOLDERS.test(a.body), (r) => !writes(r))).toEqual([]);
    expect(await unexpected(cookie('reader'), (_, a) => !a.body.includes('GEHEIM-Religion'), (r) => !writes(r))).toEqual([]);
  });

  it('fees without persons: amounts, but no debtor', async () => {
    const admin = o.as('owner');
    expect((await admin.post('/roles', { name: 'Kasse', permissions: { graves: 'read', fees: 'read' }, restrictedFields: [] })).status).toBe(201);
    const kasse = { cookie: await userWithRole(ctx.app, o.cookies.owner, 'Kasse', 'kasse@example.org') };
    expect(await unexpected(kasse, (_, a) => !HOLDERS.test(a.body), (r) => !writes(r))).toEqual([]);
  });

  it('critical actions ask for a fresh confirmation', async () => {
    await ctx.db.updateTable('session').set({ mfa_at: new Date(Date.now() - 3_600_000) }).execute();
    try {
      const critical = (r: Route) => right(r.op).marks.includes('S');
      expect(await unexpected(cookie('owner'), (_, a) => a.type === 'step-up-required', critical)).toEqual([]);
      expect(await unexpected(cookie('owner'), (_, a) => a.type !== 'step-up-required', (r) => !critical(r) && !writes(r))).toEqual([]);
    } finally {
      await ctx.db.updateTable('session').set({ mfa_at: new Date() }).execute();
    }
  });
});

describe('agents and API keys', () => {
  let calls = 0;
  /** A personal token takes a limited number of calls a minute, and that stays so here: a fresh one every 40 calls. */
  const agent = async () => {
    if (++calls % 40 === 0) tokens = await agentTokens(o);
    return { authorization: `Bearer ${tokens.agent}` };
  };
  const both = () => [agent, async () => ({ authorization: `Bearer ${tokens.apiKey}` })];

  it('switched off: every route of the register and the people behind it are closed', async () => {
    await setAgents(ctx.db, o.organizationId, false);
    for (const auth of both()) {
      expect(await unexpected(auth, (_, a) => a.type === 'agents-disabled')).toEqual([]);
      for (const url of ['/persons', '/tasks', '/audit-events', '/overview/counts']) expect((await ctx.app.inject({ url: `/api/v1${url}`, headers: await auth() })).json().type, url).toMatch(/agents-disabled$/);
    }
  });

  it('switched on: reads and the drafts pass, everything else needs the person', async () => {
    await setAgents(ctx.db, o.organizationId, true);
    for (const auth of both()) {
      expect(await unexpected(auth, (_, a) => a.type === 'person-required', (r) => writes(r) && !AGENT_WRITES.includes(r.op))).toEqual([]);
      expect(await unexpected(auth, (_, a) => a.status !== 403 && !a.body.includes('GEHEIM-Religion'), (r) => !writes(r) || AGENT_WRITES.includes(r.op))).toEqual([]);
      expect((await ctx.app.inject({ method: 'PATCH', url: '/api/v1/organization', headers: { ...(await auth()), 'if-match': '*' }, payload: {} })).json().type).toMatch(/person-required$/);
      expect((await ctx.app.inject({ url: '/api/v1/organization', headers: await auth() })).statusCode).toBe(200);
    }
  });

  it('an agent is offered no tool it could not use', async () => {
    tokens = await agentTokens(o);
    const tools = await names(ctx.app, tokens.agent);
    expect(tools.filter((t) => /^(post|patch|put|delete)/.test(t)).sort()).toEqual([...AGENT_WRITES].sort());
    expect(tools).toEqual(expect.arrayContaining(['getDeadlines', 'getGravesId', 'getBurialsId']));
    expect(tools.filter((t) => t in RIGHTS && right(t).marks.includes('H'))).toEqual([]);
    expect(tools.filter((t) => /Export|Anonymise|Content$/.test(t))).toEqual([]);
  });
});

it('no route is a stub or falls over, whatever the management sends', async () => {
  expect(await unexpected(cookie('owner'), (_, a) => a.status < 500)).toEqual([]);
});

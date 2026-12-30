import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../../src/server/config.ts';
import { storeFile } from '../../src/server/friedhof/files.ts';
import { pruneImports } from '../../src/server/friedhof/gdpr.ts';
import { readUpload } from '../../src/server/friedhof/images.ts';
import { writeRight } from '../../src/server/friedhof/rightsWrite.ts';
import { loadGrants, type Actor } from '../../src/server/policy.ts';
import { PROBLEM_TEXTS } from '../../src/server/lang/catalog/problems.ts';
import { REFUSALS } from '../../src/server/friedhof/refusals.ts';
import { client, reset, testApp } from '../helpers.ts';
import { addGrave, addPerson, addRegister, addRight, addTariff, agentTokens, draftBurial, friedhofOrg, registered, setAgents, type Register } from './fixtures.ts';

/** The pieces every lane builds on: uploads, files, rights, settings, erasure. */
config.filesDir = await mkdtemp(join(tmpdir(), 'of-files-'));
const ctx = await testApp();
afterAll(() => ctx.close());
const { db } = ctx;

let o: Awaited<ReturnType<typeof friedhofOrg>>;
let r: Register;
let actor: Actor;
beforeEach(async () => {
  await reset(db);
  o = await friedhofOrg(ctx);
  r = await addRegister(db, o.organizationId);
  actor = { kind: 'user', id: o.users.owner, userId: o.users.owner, organizationId: o.organizationId, name: 'Erika', grants: await loadGrants(db, o.users.owner) };
});

describe('readUpload', () => {
  const seg = (marker: number, body: Buffer) => Buffer.concat([Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255]), body]);
  const exif = Buffer.concat([Buffer.from('Exif\0\0II*\0\x08\0\0\0\x02\0', 'latin1'), Buffer.from([0x12, 1, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0]), Buffer.from([0x25, 0x88, 4, 0, 1, 0, 0, 0, 38, 0, 0, 0]), Buffer.from('GPS 52.5 13.4')]);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, Buffer.from('JFIF\0\x01\x02')), seg(0xe1, exif), seg(0xfe, Buffer.from('Kamera von Rolf')), seg(0xdb, Buffer.alloc(3)), seg(0xda, Buffer.from([1])), Buffer.from([7, 0xff, 0, 8, 0xff, 0xd0, 9, 0xff, 0xd9]), Buffer.from('MotionPhoto')]);

  it('keeps the picture and which way is up, not where it was taken', () => {
    const out = readUpload(jpeg);
    expect(out.mimeType).toBe('image/jpeg');
    const s = out.bytes.toString('latin1');
    for (const gone of ['GPS', 'Kamera', 'MotionPhoto']) expect(s).not.toContain(gone);
    expect(s).toContain('JFIF');
    expect(out.bytes.subarray(-9)).toEqual(Buffer.from([7, 0xff, 0, 8, 0xff, 0xd0, 9, 0xff, 0xd9]));
    // Orientation 6 survives, and cleaning twice changes nothing.
    expect(s.indexOf('Exif')).toBe(6);
    expect(readUpload(out.bytes).bytes).toEqual(out.bytes);
  });

  it('drops the texts of a PNG and refuses a huge or damaged one', () => {
    const chunk = (type: string, body: Buffer) => { const h = Buffer.alloc(4); h.writeUInt32BE(body.length); return Buffer.concat([h, Buffer.from(type), body, Buffer.alloc(4)]); };
    const png = (width: number) => { const size = Buffer.alloc(13); size.writeUInt32BE(width); size.writeUInt32BE(10, 4); return Buffer.concat([Buffer.from('\u0089PNG\r\n\u001a\n', 'latin1'), chunk('IHDR', size), chunk('tEXt', Buffer.from('Author Rolf')), chunk('IDAT', Buffer.from('bild')), chunk('IEND', Buffer.alloc(0))]); };
    const out = readUpload(png(10)).bytes.toString('latin1');
    expect(out).toContain('bild');
    expect(out).not.toContain('Rolf');
    expect(() => readUpload(png(6_000_000))).toThrow(expect.objectContaining({ status: 413 }));
    expect(() => readUpload(png(10).subarray(0, 60))).toThrow(expect.objectContaining({ status: 422 }));
  });

  it('goes by the bytes, not by the name, and by what is allowed here', () => {
    expect(readUpload(Buffer.from('%PDF-1.7 x')).mimeType).toBe('application/pdf');
    expect(() => readUpload(Buffer.from('<html><script>'))).toThrow(expect.objectContaining({ status: 415 }));
    expect(() => readUpload(jpeg, ['application/pdf'])).toThrow(expect.objectContaining({ status: 415 }));
  });
});

describe('writeRight', () => {
  const history = (id: string) => db.selectFrom('usage_right_event').select(['kind', 'new_ends_on', 'new_holder_id']).where('right_id', '=', id).orderBy('id').execute();

  it('writes every change with its history line', async () => {
    const [erna, hanna] = [await addPerson(db, o.organizationId, 'Beispiel', 'Erna'), await addPerson(db, o.organizationId, 'Probe', 'Hanna')];
    const graveId = await addGrave(db, r, 'A/1', 'wahl');
    const change = (c: Parameters<typeof writeRight>[2]) => db.transaction().execute((tx) => writeRight(tx, actor, c));
    const { right } = await change({ kind: 'granted', graveId, holderId: erna, startsOn: '2026-01-01', endsOn: '2055-12-31', happenedOn: '2026-01-01' });
    await change({ kind: 'extended', rightId: right.id, endsOn: '2060-12-31', happenedOn: '2026-02-01', calculation: { months: 60 } });
    await change({ kind: 'transferred', rightId: right.id, holderId: hanna, happenedOn: '2026-03-01' });
    await change({ kind: 'corrected', rightId: right.id, endsOn: '2059-12-31', reason: 'Zahlendreher', happenedOn: '2026-04-01' });
    await change({ kind: 'closed', rightId: right.id, closedReason: 'waived', reason: 'zurückgegeben', happenedOn: '2026-05-01' });
    expect(await history(right.id)).toEqual([
      { kind: 'granted', new_ends_on: '2055-12-31', new_holder_id: erna }, { kind: 'extended', new_ends_on: '2060-12-31', new_holder_id: erna }, { kind: 'transferred', new_ends_on: '2060-12-31', new_holder_id: hanna },
      { kind: 'corrected', new_ends_on: '2059-12-31', new_holder_id: hanna }, { kind: 'closed', new_ends_on: '2059-12-31', new_holder_id: hanna },
    ]);
    // A closed right is over: nothing changes it any more.
    await expect(change({ kind: 'extended', rightId: right.id, endsOn: '2070-01-01', happenedOn: '2026-06-01' })).rejects.toMatchObject({ status: 404 });
    expect((await db.selectFrom('audit_event').select('action').where('entity_type', '=', 'usage_right').orderBy('id').execute()).map((a) => a.action)).toEqual(['right.granted', 'right.extended', 'right.transferred', 'right.corrected', 'right.closed']);
  });
});

describe('settings', () => {
  it('lets the Leitung change them, with a version and an audit entry', async () => {
    const first = await o.as('staff').get('/friedhof/settings');
    expect(first.body).toMatchObject({ regime: 'open', restWord: 'Ruhezeit', religionEnabled: false, digestMail: true, agentsEnabledAt: null });
    expect((await o.as('staff').patch('/friedhof/settings', { regime: 'gdpr' })).status).toBe(403);
    const changed = await o.as('owner').patch('/friedhof/settings', { regime: 'dsg_ekd', authority: ' ' });
    expect(changed.body).toMatchObject({ regime: 'dsg_ekd', authority: null });
    const stale = await ctx.app.inject({ method: 'PATCH', url: '/api/v1/friedhof/settings', headers: { cookie: o.cookies.owner, 'if-match': String(first.headers.etag) }, payload: { regime: 'kdg' } });
    expect(stale.statusCode).toBe(412);
    expect((await db.selectFrom('audit_event').select('diff').where('action', '=', 'friedhof_settings.updated').execute())).toEqual([{ diff: { regime: ['open', 'dsg_ekd'] } }]);
  });

  it('switches agents on and off, by the Leitung only and with a fresh confirmation', async () => {
    const { agent, apiKey } = await agentTokens(o);
    const asked = async () => Promise.all([agent, apiKey].map(async (token) => (await client(ctx.app, { token }).get('/persons')).status));
    expect(await asked()).toEqual([403, 403]);
    expect((await o.as('staff').put('/friedhof/agents', { enabled: true, understood: true })).status).toBe(403);
    expect((await o.as('owner').put('/friedhof/agents', { enabled: true })).status).toBe(400);
    expect((await o.as('owner').put('/friedhof/agents', { enabled: true, understood: true })).body.agentsEnabledAt).toBeTruthy();
    expect(await asked()).toEqual([200, 200]);
    // An agent can neither keep the door open nor write a person.
    expect((await client(ctx.app, { token: agent }).put('/friedhof/agents', { enabled: true, understood: true })).body.type).toMatch(/person-required$/);
    expect((await client(ctx.app, { token: agent }).post('/persons', { lastName: 'Neu' })).body.type).toMatch(/person-required$/);
    await db.updateTable('session').set({ mfa_at: new Date(Date.now() - 3_600_000) }).execute();
    expect((await o.as('owner').put('/friedhof/agents', { enabled: false, understood: true })).body.type).toMatch(/step-up-required$/);
    await setAgents(db, o.organizationId, false);
    expect(await asked()).toEqual([403, 403]);
  });
});

describe('erasure', () => {
  const erase = (id: string) => o.as('owner').post(`/persons/${id}/anonymise`, {});

  it('waits for open rights, drafts and notices, then removes the person from papers and lists', async () => {
    const rolf = await addPerson(db, o.organizationId, 'Fiktiv', 'Rolf');
    const grave = await addGrave(db, r, 'E/1', 'gemein');
    const right = await addRight(db, r, await addGrave(db, r, 'E/2', 'wahl'), { holder_person_id: rolf, ends_on: '2040-01-01' });
    const burial = await draftBurial(db, r, grave, { client_person_id: rolf, client_relation: 'Sohn' });
    await db.insertInto('holder_info').values({ person_id: rolf, organization_id: o.organizationId, note: 'Brief kam zurück' }).execute();
    const step = await db.insertInto('grave_step').values({ organization_id: o.organizationId, grave_id: grave, kind: 'letter', done_on: '2020-02-01', text: 'Sehr geehrter Herr Fiktiv', person_id: rolf }).returning('id').executeTakeFirstOrThrow();
    const pdf = { mimeType: 'application/pdf', bytes: Buffer.from('%PDF-1.7 Fiktiv'), graveId: grave };
    const letter = await db.transaction().execute((tx) => storeFile(tx, actor, { ...pdf, purpose: 'letter', name: 'Brief.pdf', graveStepId: step.id }));
    const paper = await db.transaction().execute((tx) => storeFile(tx, actor, { ...pdf, purpose: 'notice', name: 'Bescheid.pdf', personId: rolf }));
    const { items } = await addTariff(db, r);
    const notice = (await db.insertInto('fee_notice').values({ organization_id: o.organizationId, grave_id: grave, debtor_person_id: rolf }).returning('id').executeTakeFirstOrThrow()).id;
    await db.insertInto('fee_line').values({ organization_id: o.organizationId, grave_id: grave, notice_id: notice, tariff_item_id: items.B1!, text: 'Beisetzung', arose_on: '2010-01-01', unit_cents: 15_000, amount_cents: 15_000 }).execute();
    const run = (await db.insertInto('import_run').values({ organization_id: o.organizationId, cemetery_id: r.cemeteryId, layout: 'graves', file_name: 'alt.csv', sha256: 'c'.repeat(64), status: 'committed', committed_at: new Date() }).returning('id').executeTakeFirstOrThrow()).id;
    await db.insertInto('import_row').values({ organization_id: o.organizationId, run_id: run, row_no: 1, raw: JSON.stringify({ Name: 'Rolf Fiktiv' }) }).execute();

    expect((await erase(rolf)).body.blockers).toHaveLength(3); // right, burial draft, notice draft
    await db.updateTable('fee_notice').set({ status: 'issued', issued_on: '2010-01-05', due_on: '2010-02-05', total_cents: 15_000, file_id: paper.id, snapshot: JSON.stringify({ debtor: 'Rolf Fiktiv' }) }).where('id', '=', notice).execute();
    await db.updateTable('burial').set(registered(20, '2050-01-01')).where('id', '=', burial).execute();
    await db.transaction().execute((tx) => writeRight(tx, actor, { kind: 'closed', rightId: right, closedReason: 'waived', reason: 'zurückgegeben', happenedOn: '2020-01-01' }));
    expect((await erase(rolf)).body.blockers).toEqual(['Ein Gebührenbescheid ist noch nicht bezahlt.']);
    await db.insertInto('payment').values({ organization_id: o.organizationId, notice_id: notice, paid_on: '2010-02-01', cents: 15_000, note: 'von Rolf' }).execute();

    const report = await o.as('owner').get(`/persons/${rolf}/export`);
    expect(report.status).toBe(200);
    expect((await erase(rolf)).status).toBe(200);
    const left = await sql<{ t: string }>`select string_agg(x::text, ' ') as t from (
      select to_jsonb(n) as x from fee_notice n union all select to_jsonb(p) from payment p union all select to_jsonb(s) from grave_step s union all select to_jsonb(h) from holder_info h
      union all select to_jsonb(i) from import_row i union all select to_jsonb(b) from burial b union all select to_jsonb(f) from file f) q`.execute(db);
    for (const gone of ['Rolf', 'Fiktiv', 'Sohn', 'Brief kam', letter.id, paper.id]) expect(left.rows[0]!.t).not.toContain(gone);
    // Number, day and sum stay.
    expect(await db.selectFrom('fee_notice').select(['year', 'number', 'total_cents', 'snapshot']).execute()).toEqual([{ year: 2010, number: 1, total_cents: 15_000, snapshot: { erased: true } }]);
  });

  it('leaves the name nowhere: reasons, lists still being read, and what a reservation once said', async () => {
    const rolf = await addPerson(db, o.organizationId, 'Fiktiv', 'Rolf');
    const as = o.as('owner');
    const grave = await addGrave(db, r, 'E/2', 'wahl');
    const right = await addRight(db, r, grave, { holder_person_id: rolf, ends_on: '2040-01-01' });
    expect((await as.post(`/rights/${right}/correct`, { reason: 'Rolf Fiktiv hat eine Urkunde gebracht', endsOn: '2039-01-01' })).status).toBe(200);
    await db.transaction().execute((tx) => writeRight(tx, actor, { kind: 'closed', rightId: right, closedReason: 'waived', reason: 'Herr Fiktiv verzichtet', happenedOn: '2020-01-01' }));
    const kept = await addGrave(db, r, 'E/3', 'wahl');
    const reserve = (reservedNote: string) => as.patch(`/graves/${kept}`, { reservedNote, reservedUntil: '2099-01-01' });
    expect((await reserve('für Familie Fiktiv')).status).toBe(200);
    const preview = async (name: string, raw: object) => {
      const { id } = await db.insertInto('import_run').values({ organization_id: o.organizationId, cemetery_id: r.cemeteryId, layout: 'graves', file_name: name, sha256: name.repeat(64) }).returning('id').executeTakeFirstOrThrow();
      await db.insertInto('import_row').values({ organization_id: o.organizationId, run_id: id, row_no: 1, raw: JSON.stringify(raw) }).execute();
    };
    await preview('a', { Name: 'Fiktiv, Rolf' });
    await preview('b', { Name: 'Fiktivmann, Ida' });

    // Free text may mean someone else, so a person decides about it.
    const { hints, blockers } = (await as.get(`/persons/${rolf}/privacy`)).body;
    expect({ hints, blockers }).toEqual({ hints: ['Eine Vormerkung nennt diesen Namen: Grab E/3. Ist die Person gemeint, ändere zuerst dort den Text.'], blockers: [] });
    expect((await reserve('für eine Familie')).status).toBe(200);
    expect((await as.get(`/persons/${rolf}/privacy`)).body.hints).toEqual([]);
    expect((await erase(rolf)).status).toBe(200);

    const { rows: tables } = await sql<{ t: string }>`select table_name as t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`.execute(db);
    const found: string[] = [];
    for (const { t } of tables) if ((await sql<{ n: number }>`select count(*)::int as n from ${sql.table(t)} x where to_jsonb(x)::text ~* '\\mFiktiv\\M'`.execute(db)).rows[0]!.n) found.push(t);
    expect(found).toEqual([]);
    expect((await db.selectFrom('import_run').select('file_name').execute()).map((x) => x.file_name)).toEqual(['b']);
  });

  it('throws read lists away in time', async () => {
    const run = async (status: 'preview' | 'committed', days: number, sha: string) => {
      const at = new Date(Date.now() - days * 86_400_000);
      const id = (await db.insertInto('import_run').values({ organization_id: o.organizationId, cemetery_id: r.cemeteryId, layout: 'graves', file_name: sha, sha256: sha.repeat(64), status, committed_at: status === 'committed' ? at : null, updated_at: at }).returning('id').executeTakeFirstOrThrow()).id;
      await db.insertInto('import_row').values({ organization_id: o.organizationId, run_id: id, row_no: 1, raw: '{}' }).execute();
    };
    await run('preview', 13, 'a');
    await run('preview', 15, 'b');
    await run('committed', 89, 'c');
    await run('committed', 91, 'd');
    await pruneImports(db);
    expect((await db.selectFrom('import_run').select('file_name').orderBy('file_name').execute()).map((x) => x.file_name)).toEqual(['a', 'c', 'd']);
    expect((await db.selectFrom('import_row').innerJoin('import_run', 'import_run.id', 'run_id').select('file_name').orderBy('file_name').execute()).map((x) => x.file_name)).toEqual(['a', 'c']);
  });
});

it('has an English text for every refusal of the database', () => {
  const known = new Set(PROBLEM_TEXTS.map(([de]) => de));
  // The one server error (`right_history`) uses the text of the chassis.
  expect(Object.values(REFUSALS).flatMap(([, ...texts]) => texts).filter((t) => !known.has(t))).toEqual([]);
});

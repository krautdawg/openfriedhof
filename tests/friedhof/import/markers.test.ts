import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, expect, it } from 'vitest';
import { config } from '../../../src/server/config.ts';
import { extensions } from '../../../src/server/extensions.ts';
import { Problem } from '../../../src/server/http/problem.ts';
import { addDays, addMonthsKeepDay } from '../../../src/shared/dates.ts';
import type { Marker } from '../../../src/shared/friedhof/markers.ts';
import { versionOf } from '../../../src/shared/version.ts';
import { orgToday } from '../../../src/server/tenant.ts';
import { reset, testApp } from '../../helpers.ts';
import { addExampleGraves, addGrave, addRegister, friedhofOrg, type Register } from '../fixtures.ts';

config.filesDir = await mkdtemp(join(tmpdir(), 'of-markers-'));
const ctx = await testApp();
afterAll(() => ctx.close());
let o: Awaited<ReturnType<typeof friedhofOrg>>;
let r: Register;
let today: string;
beforeEach(async () => {
  await reset(ctx.db);
  o = await friedhofOrg(ctx);
  r = await addRegister(ctx.db, o.organizationId);
  today = await orgToday(ctx.db, o.organizationId);
});
const stone = async (graveId: string, description = 'Stehender Stein, Granit') => {
  const res = await o.as('ground').post(`/graves/${graveId}/markers`, { description, heightCm: 110 });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Marker;
};
const check = (id: string, more: object = {}) => o.as('ground').post(`/markers/${id}/checks`, { checkedOn: today, tester: 'Ruth Probe', method: 'Druckprobe von Hand', result: 'ok', ...more });
const list = async (query = '') => (await o.as('ground').get(`/markers${query}`)).body as Marker[];
/** The smallest picture `readUpload` takes: one white pixel. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64');
const photo = (id: string) => ctx.app.inject({ method: 'POST', url: `/api/v1/markers/${id}/photo`, headers: { cookie: o.cookies.ground, 'content-type': 'application/octet-stream', 'x-file-name': 'stein.png' }, payload: PNG });

it('lists the stones in walking order: field, then 2 before 10', async () => {
  const field = async (name: string) => (await ctx.db.insertInto('section').values({ organization_id: o.organizationId, cemetery_id: r.cemeteryId, name }).returning('id').executeTakeFirstOrThrow()).id;
  const [b, a] = [await field('Feld B'), await field('Feld A')];
  for (const [number, section_id] of [['B/1', b], ['A/10', a], ['A/2', a], ['A/1', a]] as const) await stone(await addGrave(ctx.db, r, number, 'wahl', { section_id }));
  expect((await list()).map((m) => m.grave.number)).toEqual(['A/1', 'A/2', 'A/10', 'B/1']);
});

it('is due before the first check, a year after one without a defect, and on the deadline of a defect', async () => {
  const m = await stone(await addGrave(ctx.db, r, 'A/1', 'wahl'));
  expect(m).toMatchObject({ lastCheck: null, dueOn: null });
  expect(await list('?due=true')).toHaveLength(1);
  expect((await check(m.id)).body).toMatchObject({ result: 'ok', tester: 'Ruth Probe', method: 'Druckprobe von Hand', checkedOn: today, hasPhoto: false });
  expect((await list())[0]!.dueOn).toBe(addMonthsKeepDay(today, 12));
  expect(await list('?due=true')).toHaveLength(0);
  const fixUntil = addDays(today, 14);
  expect((await check(m.id, { result: 'defect', finding: 'Stein wackelt', fixUntil })).status).toBe(201);
  expect((await list('?due=true')).map((x) => x.dueOn)).toEqual([fixUntil]);
  // Without a deadline it stays due from the day it was found.
  await check(m.id, { result: 'danger', finding: 'Stein kippt', action: 'Umgelegt' });
  expect((await list('?due=true')).map((x) => x.dueOn)).toEqual([today]);
  // Checked again without a defect: the deadline is gone, the record stays.
  await check(m.id);
  expect((await list())[0]).toMatchObject({ dueOn: addMonthsKeepDay(today, 12), lastCheck: { result: 'ok' } });
  expect(((await o.as('ground').get(`/markers/${m.id}/checks`)).body as { result: string }[]).map((c) => c.result)).toEqual(['ok', 'danger', 'defect', 'ok']);
  await expect(ctx.db.updateTable('marker_check').set({ result: 'ok' }).execute()).rejects.toThrow();
});

it('refuses a check that says too little, lies in the future, or is about a stone that is gone', async () => {
  const m = await stone(await addGrave(ctx.db, r, 'A/1', 'wahl'));
  for (const bad of [{ result: 'defect' }, { result: 'danger', finding: 'kippt' }, { tester: '' }, { method: '' }]) expect((await check(m.id, bad)).status, JSON.stringify(bad)).toBe(400);
  expect((await check(m.id, { checkedOn: addDays(today, 1) })).body.type).toContain('future-day');
  expect((await check(m.id, { result: 'defect', finding: 'x', fixUntil: addDays(today, -1) })).status).toBe(422);
  const patch = (body: object, version: string) => ctx.app.inject({ method: 'PATCH', url: `/api/v1/markers/${m.id}`, headers: { cookie: o.cookies.ground, 'if-match': `"${version}"` }, payload: body });
  const gone = await patch({ removedOn: today, originProof: 'Bescheinigung vom 03.02.2020' }, versionOf(new Date(m.updatedAt)));
  expect(gone.json()).toMatchObject({ removedOn: today, originProof: 'Bescheinigung vom 03.02.2020', dueOn: null });
  expect((await patch({ removedOn: null }, versionOf(new Date(m.updatedAt)))).statusCode).toBe(412);
  expect((await check(m.id)).body.type).toContain('marker-removed');
  expect(await list()).toHaveLength(0);
  expect(await list(`?graveId=${m.grave.id}`)).toHaveLength(1);
});

it('keeps a photo with the check, and takes only one of the same grave', async () => {
  const [a, b] = [await stone(await addGrave(ctx.db, r, 'A/1', 'wahl')), await stone(await addGrave(ctx.db, r, 'A/2', 'wahl'))];
  const up = await photo(a.id);
  expect(up.statusCode, up.body).toBe(201);
  const { fileId } = up.json() as { fileId: string };
  expect((await check(b.id, { fileId })).status).toBe(404);
  const saved = (await check(a.id, { fileId })).body as { id: string; hasPhoto: boolean };
  expect(saved.hasPhoto).toBe(true);
  const back = await ctx.app.inject({ url: `/api/v1/marker-checks/${saved.id}/photo?inline=true`, headers: { cookie: o.cookies.ground } });
  expect([back.statusCode, back.headers['content-type']]).toEqual([200, 'image/png']);
  expect((await o.as('ground').get(`/marker-checks/${((await check(a.id)).body as { id: string }).id}/photo`)).status).toBe(404);
});

it('stores no photo when a fork says the storage is full', async () => {
  const m = await stone(await addGrave(ctx.db, r, 'A/1', 'wahl'));
  const asked: unknown[] = [];
  extensions.push({ name: 'full', limits: { assertCanAdd: async ({ what, bytes }) => { asked.push([what, bytes! > 0]); throw new Problem(402, 'plan-limit', 'Voll.'); } } });
  try {
    expect((await photo(m.id)).statusCode).toBe(402);
  } finally {
    extensions.length = 0;
  }
  expect(asked).toEqual([['file', true]]);
  expect(await ctx.db.selectFrom('file').select('id').execute()).toEqual([]);
});

it('prints the list, in the language of the request, and shows no names of people', async () => {
  const { graves } = await addExampleGraves(ctx.db, r);
  for (const id of Object.values(graves)) await stone(id);
  for (const [cookie, lang] of [[o.cookies.ground, 'de'], [`${o.cookies.ground}; ui_lang=en`, 'en']] as const) {
    const res = await ctx.app.inject({ url: `/api/v1/cemeteries/${r.cemeteryId}/check-list.pdf`, headers: { cookie } });
    expect([res.statusCode, res.headers['content-type'], res.rawPayload.toString('latin1', 0, 5)], lang).toEqual([200, 'application/pdf', '%PDF-']);
  }
  expect(JSON.stringify(await list())).not.toMatch(/Beispiel,|Erna|Otto|Müster/);
});

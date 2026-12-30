import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../../../src/server/config.ts';
import { storeFile } from '../../../src/server/friedhof/files.ts';
import { extensions } from '../../../src/server/extensions.ts';
import type { Actor } from '../../../src/server/policy.ts';
import { nextNumber, readDay, type Cemetery, type GraveDetail, type GraveRow } from '../../../src/shared/friedhof/graves.ts';
import { reset, testApp } from '../../helpers.ts';
import { addExampleGraves, addGrave, addOldBurial, addRegister, draftBurial, friedhofOrg, registered, type Register } from '../fixtures.ts';

config.filesDir = await mkdtemp(join(tmpdir(), 'of-graves-'));
const ctx = await testApp();
afterAll(() => ctx.close());
let o: Awaited<ReturnType<typeof friedhofOrg>>;
let r: Register;
beforeEach(async () => {
  await reset(ctx.db);
  o = await friedhofOrg(ctx);
  r = await addRegister(ctx.db, o.organizationId);
});
type Who = Parameters<typeof o.as>[0];
const list = async (query: string, who: Who = 'staff') => (await o.as(who).get(`/graves?${query}`)).body as { items: GraveRow[]; total: number; nextCursor: string | null };
const numbers = async (query: string, who?: Who) => (await list(query, who)).items.map((g) => g.number);
const put = (method: 'PUT' | 'POST', url: string, payload: Buffer | string, who: Who = 'staff') => ctx.app.inject({ method, url: `/api/v1${url}`, headers: { cookie: o.cookies[who], 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent('Übersicht.pdf') }, payload });
const PDF = '%PDF-1.4 Beispiel';

describe('cemeteries', () => {
  it('count the graves per state and lock what is in use', async () => {
    await addExampleGraves(ctx.db, r);
    const c = ((await o.as('reader').get('/cemeteries')).body as Cemetery[])[0]!;
    expect(c.graves).toBe(8);
    expect(c.states).toMatchObject({ unclear: 1, free: 1 });
    const other = await addRegister(ctx.db, o.organizationId);
    expect((await o.as('owner').patch(`/cemeteries/${c.id}`, { statuteId: other.statuteId })).status).toBe(409);
    expect((await o.as('owner').patch(`/cemeteries/${c.id}`, { registerFirst: 240 })).body).toMatchObject({ registerFirst: 240, registerLocked: false, statuteLocked: true });
  });

  it('keep the numbering from the first register number on', async () => {
    const g = await addGrave(ctx.db, r, 'R/1', 'reihe', { places: 1 });
    await draftBurial(ctx.db, r, g, { kind: 'coffin', ...registered(25, '2060-01-01') });
    expect((await o.as('owner').patch(`/cemeteries/${r.cemeteryId}`, { registerYearly: true })).status).toBe(409);
    expect((await o.as('owner').patch(`/cemeteries/${r.cemeteryId}`, { name: 'Alter Friedhof' })).body).toMatchObject({ name: 'Alter Friedhof', registerLocked: true });
  });

  it('ask the plan before another cemetery', async () => {
    const limit = { name: 'limit', limits: { assertCanAdd: () => Promise.reject(Object.assign(new Error('voll'), { statusCode: 402 })) } };
    extensions.push(limit as never);
    try {
      expect((await o.as('owner').post('/cemeteries', { name: 'Zweiter', statuteId: r.statuteId })).status).toBeGreaterThanOrEqual(400);
      expect((await o.as('owner').get('/cemeteries')).body).toHaveLength(1);
    } finally {
      extensions.splice(extensions.indexOf(limit as never), 1);
    }
    expect((await o.as('owner').post('/cemeteries', { name: 'Zweiter', statuteId: r.statuteId })).status).toBe(201);
  });

  it('hold sections and one plan, as PDF or picture', async () => {
    const x = (await o.as('staff').post(`/cemeteries/${r.cemeteryId}/sections`, { name: 'Feld A' })).body as { id: string };
    expect((await o.as('staff').post(`/cemeteries/${r.cemeteryId}/sections`, { name: 'Feld A' })).status).toBe(409);
    expect((await o.as('staff').patch(`/sections/${x.id}`, { closedOn: '2026-01-01' })).body).toEqual({ id: x.id, name: 'Feld A', closedOn: '2026-01-01', graves: 0 });
    expect((await o.as('staff').get(`/cemeteries/${r.cemeteryId}/plan`)).status).toBe(404);
    expect((await put('PUT', `/cemeteries/${r.cemeteryId}/plan`, '<svg/>')).statusCode).toBe(415);
    expect((await put('PUT', `/cemeteries/${r.cemeteryId}/plan`, PDF)).statusCode).toBe(200);
    expect((await put('PUT', `/cemeteries/${r.cemeteryId}/plan`, `${PDF} 2`)).json()).toMatchObject({ purpose: 'plan', name: 'Übersicht.pdf' });
    expect((await o.as('reader').get(`/cemeteries/${r.cemeteryId}/plan`)).body).toBe(`${PDF} 2`);
    expect(await ctx.db.selectFrom('file').select('id').where('purpose', '=', 'plan').execute()).toHaveLength(1);
  });
});

describe('the list', () => {
  it('finds number, deceased and holder, page by page in natural order', async () => {
    await addExampleGraves(ctx.db, r);
    for (const n of ['D/10', 'D/9', '1-2']) await addGrave(ctx.db, r, n, 'wahl');
    expect(await numbers('q=d/')).toEqual(['D/9', 'D/10']);
    expect(await numbers('q=1-2')).toEqual(['1-2']);
    expect(await numbers('q=käthe müster')).toEqual(['A/01/02']);
    expect(await numbers('q=Probe, Hanna')).toEqual(['A/01/03']);
    expect(await numbers('q=%25')).toEqual([]);
    const seen: string[] = [];
    let cursor: string | null = '';
    while (cursor !== null) {
      const page = await list(`limit=4${cursor && `&cursor=${cursor}`}`);
      expect(page.total).toBe(11);
      seen.push(...page.items.map((g) => g.number));
      cursor = page.nextCursor;
    }
    expect(seen).toEqual(['1-2', 'A/01/01', 'A/01/02', 'A/01/03', 'A/01/04', 'B/02/01', 'B/02/03', 'B/02/04', 'C/01/01', 'D/9', 'D/10']);
    expect((await o.as('staff').get('/graves?cursor=quatsch')).status).toBe(400);
  });

  it('never offers an unclear grave as free', async () => {
    await addExampleGraves(ctx.db, r);
    await addGrave(ctx.db, r, 'X/1', 'wahl', { occupancy_known: false });
    expect(await list('state=free')).toMatchObject({ total: 1, items: [{ number: 'C/01/01' }] });
    expect(await numbers('state=unclear')).toEqual(['B/02/03', 'X/1']);
  });

  it('says where the bars begin, unknown stays unknown', async () => {
    await addExampleGraves(ctx.db, r);
    expect((await list('q=A/01/01')).items[0]).toMatchObject({ rightFrom: null, restFrom: '2001-05-15', deceased: ['Otto Beispiel'], holder: { name: 'Erna Beispiel' } });
    expect((await list('q=B/02/03')).items[0]).toMatchObject({ restFrom: null, deceased: ['Wilhelm Alt', 'Martha Alt'] });
  });

  it('gives the ground staff no holder, and no hint through the search', async () => {
    await addExampleGraves(ctx.db, r);
    expect(await list('q=Hanna', 'ground')).toEqual({ items: [], nextCursor: null, total: 0 });
    expect((await list('q=Karl', 'ground')).items[0]).toMatchObject({ number: 'A/01/03', holder: null });
  });

  it('shows the names of restricted entries to the management only', async () => {
    const g = await addGrave(ctx.db, r, 'Z/1', 'reihe');
    await addOldBurial(ctx.db, r, g, { last_name: 'Gesperrt', kind: 'coffin', buried_on: '1950-01-01', rest_until: '1975-01-01', restricted_at: new Date() });
    expect(await numbers('q=gesperrt')).toEqual([]);
    expect((await list('q=Z/1')).items[0]!.deceased).toEqual([]);
    expect((await o.as('staff').get(`/graves/${g}`)).body).toMatchObject({ burials: [{ name: null }] });
    expect(await numbers('q=gesperrt', 'owner')).toEqual(['Z/1']);
  });
});

describe('one grave', () => {
  const create = async (number: string, over = {}) => o.as('staff').post('/graves', { cemeteryId: r.cemeteryId, number, typeId: r.types.wahl, ...over });

  it('keeps its number as text, once per cemetery whatever the case', async () => {
    expect((await create('1-2')).body).toMatchObject({ number: '1-2', places: 2, status: { state: 'unclear' }, deletable: true });
    expect((await create('a/7')).status).toBe(201);
    expect(await create('A/7')).toMatchObject({ status: 409, body: { type: expect.stringContaining('grave-number-key') } });
  });

  it('is blocked, reserved and released', async () => {
    const g = (await create('A/1', { occupancyKnown: true })).body as GraveDetail;
    const state = async (body: object) => ((await o.as('staff').patch(`/graves/${g.id}`, body)).body as GraveDetail).status;
    expect(await state({ blockedReason: 'Grundwasser zu hoch' })).toMatchObject({ state: 'blocked', note: 'Grundwasser zu hoch' });
    expect(await state({ blockedReason: null, reservedNote: 'Familie Muster fragt bis Mai', reservedUntil: '2090-05-31' })).toMatchObject({ state: 'reserved' });
    expect(await state({ reservedNote: null })).toMatchObject({ state: 'free' });
  });

  it('takes a type of its own statute and a section of its own cemetery', async () => {
    const other = await addRegister(ctx.db, o.organizationId);
    const x = (await o.as('staff').post(`/cemeteries/${other.cemeteryId}/sections`, { name: 'Fremd' })).body as { id: string };
    expect((await create('A/2', { typeId: other.types.wahl })).status).toBe(422);
    expect((await create('A/2', { sectionId: x.id })).status).toBe(422);
    await o.as('owner').patch(`/grave-types/${r.types.reihe}`, { archived: true });
    expect((await create('A/2', { typeId: r.types.reihe })).status).toBe(422);
  });

  it('keeps the places someone rests in', async () => {
    const g = await addGrave(ctx.db, r, 'A/3', 'wahl', { places: 3 });
    await addOldBurial(ctx.db, r, g, { last_name: 'Muster', place_no: 2 });
    expect((await o.as('staff').patch(`/graves/${g}`, { places: 1 })).status).toBe(409);
    expect((await o.as('staff').patch(`/graves/${g}`, { places: 2 })).status).toBe(200);
  });

  it('can be deleted only while nothing hangs on it', async () => {
    const { graves } = await addExampleGraves(ctx.db, r);
    expect(await o.as('staff').del(`/graves/${graves['A/01/01']}`)).toMatchObject({ status: 409, body: { type: expect.stringContaining('grave-in-use') } });
    expect((await o.as('staff').del(`/graves/${graves['C/01/01']}`)).status).toBe(204);
    expect((await o.as('staff').get(`/graves/${graves['C/01/01']}`)).status).toBe(404);
  });
});

describe('a card', () => {
  const card = (over: object, who: Who = 'staff') => o.as(who).post('/graves/cards', { cemeteryId: r.cemeteryId, number: 'K/09', typeId: r.types.wahl, ...over });

  it('needs four fields', async () => {
    const g = (await card({ holderName: 'Beispiel, Erna', rightEndsOn: '2090-05-14' })).body as GraveDetail;
    expect(g).toMatchObject({ number: 'K/09', holder: { name: 'Erna Beispiel' }, status: { state: 'running', over: '2090-05-14' } });
  });

  it('computes the rest period from the statute when day and kind are there', async () => {
    const g = (await card({ rightEndsOn: '2090-05-14', burials: [{ lastName: 'Beispiel', firstNames: 'Otto', kind: 'coffin', buriedOn: '2010-05-15' }] })).body as GraveDetail;
    expect(g).toMatchObject({ restFrom: '2010-05-15', burials: [{ restUntil: '2035-05-15', origin: 'import', registerNo: null }] });
  });

  it('leaves what it cannot read unknown: the grave is unclear, not free', async () => {
    const g = (await card({ rightEndsText: 'Mai 20??', burials: [{ lastName: 'Alt', kind: 'coffin', buriedText: '1989' }] })).body as GraveDetail;
    expect(g).toMatchObject({ status: { state: 'unclear' }, burials: [{ buriedOn: null, buriedText: '1989', restUntil: null }] });
  });

  it('takes the same person for the same name and address, else a new one', async () => {
    const holder = { holderName: 'Erna Beispiel', holderAddress: 'Lindenweg 3, 00000 Beispielhausen' };
    const id = async (number: string, over: object) => ((await card({ number, ...over })).body as GraveDetail).holder!.id;
    const first = await id('K/1', holder);
    expect(await id('K/2', { ...holder, holderName: 'Beispiel, Erna' })).toBe(first);
    expect(await id('K/3', { holderName: 'Erna Beispiel' })).not.toBe(first);
    expect(await ctx.db.selectFrom('person').select(['first_name', 'last_name', 'street', 'postal_code', 'city']).where('id', '=', first).executeTakeFirst())
      .toEqual({ first_name: 'Erna', last_name: 'Beispiel', street: 'Lindenweg 3', postal_code: '00000', city: 'Beispielhausen' });
  });

  it('is saved whole or not at all', async () => {
    for (const over of [{ rightEndsOn: '2090-01-01', rightEndsText: '2090' }, { holderAddress: 'Lindenweg 3' }, { typeId: r.types.reihe, rightEndsOn: '2090-01-01' }, { burials: [{ lastName: 'Morgen', buriedOn: '2999-01-01' }] }]) expect((await card(over)).status, JSON.stringify(over)).toBe(422);
    expect((await card({ burials: [{ lastName: 'Weit', placeNo: 9 }] })).status).toBe(409);
    expect((await list('')).total).toBe(0);
  });

  it('proposes the next number and keeps the zeros', () => {
    expect(['A/01/09', '1-2', 'Feld 3 Nr. 99b', 'Linde'].map(nextNumber)).toEqual(['A/01/10', '1-3', 'Feld 3 Nr. 100b', null]);
  });
});

describe('a day from a card', () => {
  it('is read when it is complete, and else stays as written', () => {
    expect(['14.05.2031', '1. 2. 1999', '1989', '31.02.2020', '14.5.31', ' '].map(readDay)).toEqual([
      { day: '2031-05-14', text: null }, { day: '1999-02-01', text: null }, { day: null, text: '1989' }, { day: null, text: '31.02.2020' }, { day: null, text: '14.5.31' }, { day: null, text: null },
    ]);
  });
});

describe('files', () => {
  it('need the right of their module, in the list and by address', async () => {
    const g = await addGrave(ctx.db, r, 'A/1', 'wahl');
    const actor = { kind: 'user', userId: o.users.owner, organizationId: o.organizationId, name: 'Test', grants: [] } as unknown as Actor;
    const add = (purpose: 'notice' | 'letter') => ctx.db.transaction().execute((tx) => storeFile(tx, actor, { purpose, name: `${purpose}.pdf`, mimeType: 'application/pdf', bytes: Buffer.from(`${PDF} ${purpose}`), graveId: g }));
    const [notice, letter] = [await add('notice'), await add('letter')];
    expect((await put('POST', `/graves/${g}/files`, PDF)).statusCode).toBe(201);
    const seen = async (who: Who) => ((await o.as(who).get(`/graves/${g}/files`)).body as { purpose: string }[]).map((f) => f.purpose).sort();
    expect(await seen('owner')).toEqual(['grave', 'letter', 'notice']);
    expect(await seen('ground')).toEqual(['grave']);
    for (const f of [notice, letter]) {
      expect((await o.as('ground').get(`/graves/${g}/files/${f.id}`)).status).toBe(404);
      expect((await o.as('owner').get(`/graves/${g}/files/${f.id}`)).status).toBe(200);
      expect((await o.as('owner').del(`/graves/${g}/files/${f.id}`)).status).toBe(409);
    }
  });

  it('go when they were uploaded, and belong to a burial of the same grave', async () => {
    const [g, other] = [await addGrave(ctx.db, r, 'A/1', 'wahl'), await addGrave(ctx.db, r, 'A/2', 'wahl')];
    const b = await addOldBurial(ctx.db, r, other, { last_name: 'Muster' });
    expect((await put('POST', `/graves/${g}/files?burialId=${b}`, PDF)).statusCode).toBe(404);
    const f = (await put('POST', `/graves/${other}/files?burialId=${b}`, PDF)).json() as { id: string };
    expect((await o.as('staff').get(`/graves/${g}/files/${f.id}`)).status).toBe(404);
    expect((await o.as('staff').del(`/graves/${other}/files/${f.id}`)).status).toBe(204);
    expect((await o.as('staff').get(`/graves/${other}/files`)).body).toEqual([]);
  });
});

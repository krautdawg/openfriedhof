import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { StatuteDetail } from '../../../src/shared/friedhof/law.ts';
import { reset, testApp } from '../../helpers.ts';
import { addGrave, addRegister, friedhofOrg } from '../fixtures.ts';

const ctx = await testApp();
afterAll(() => ctx.close());
let o: Awaited<ReturnType<typeof friedhofOrg>>;
beforeEach(async () => {
  await reset(ctx.db);
  o = await friedhofOrg(ctx);
});

const TYPE = { name: 'Wahlgrab', hasRight: true, extendable: true, rightYears: 30, places: 2, coffinsPerPlace: 1, urnsPerPlace: 2, anonymous: false };
/** Any fitting value for what a statute without a church frame still lacks. */
const FILL: Record<string, unknown> = { restEndRule: 'same_day', extensionEnd: 'full_years', extensionMinYears: 1, extensionMaxYears: 30, noticeMonths: 6, extensionRound: 'half_year', announceBy: 'public_or_sign', clearingMonths: 3, successorMonths: 12, restrictMonths: 6, feeArisesOn: 'burial', paymentDays: 30, assessYears: 4, collectYears: 5, noticeKeepYears: 10, waitHours: 48, waitFrom: 'death', latestValue: 10, latestUnit: 'days', latestFrom: 'established', latestKind: 'binding' };
const LEFT = { restEndRule: 'same_day', paymentDays: 30, noticeKeepYears: 10 };
const create = async (land: string, frame = 'none') => (await o.as('owner').post('/statutes', { name: `Satzung ${land} ${frame}`, land, frame })).body as StatuteDetail;
const read = async (id: string) => (await o.as('owner').get(`/statutes/${id}`)).body as StatuteDetail;

describe('statutes', () => {
  it('start with the values that were read, each with its source, and name what is missing', async () => {
    const s = await create('BB', 'ekbo');
    expect(s.rules).toMatchObject({ waitHours: 48, noticeMonths: 6, extensionRound: 'months', restEndRule: null, paymentDays: null });
    expect(s.sources.waitHours).toEqual({ origin: 'preset', cite: '§ 22 Abs. 1 BbgBestG', url: 'https://bravors.brandenburg.de/gesetze/bbgbestg', readOn: '2026-12-28' });
    expect(s.restRules.map((r) => [r.kind, r.years])).toEqual([['coffin', 20], ['urn', 20]]);
    expect(s.missing).toEqual(['restEndRule', 'paymentDays', 'noticeKeepYears', 'graveTypes']);
  });

  it('stay empty for a Land without preset', async () => {
    const s = await create('HE');
    expect(Object.entries(s.rules).filter(([k, v]) => v !== null && !['latestSkipsWeekend', 'checklist'].includes(k))).toEqual([]);
    expect(s).toMatchObject({ sources: {}, restRules: [], confirmedAt: null });
  });

  it('mark a changed value as their own, and give the source back with the value', async () => {
    const s = await create('BB', 'ekbo');
    const own = (await o.as('owner').patch(`/statutes/${s.id}`, { noticeMonths: 3, clearingMonths: null })).body as StatuteDetail;
    expect(own.sources.noticeMonths).toEqual({ origin: 'own', cite: null, url: null, readOn: null });
    expect(own.sources).not.toHaveProperty('clearingMonths');
    expect(own.missing).toContain('clearingMonths');
    const back = (await o.as('owner').patch(`/statutes/${s.id}`, { noticeMonths: 6 })).body as StatuteDetail;
    expect(back.sources.noticeMonths).toMatchObject({ origin: 'preset', cite: '§ 25 Abs. 1 Friedhofsgesetz ev. der EKBO' });
  });

  it('refuse a confirmation that lacks a value and name it', async () => {
    const s = await create('BB', 'ekbo');
    await o.as('owner').post(`/statutes/${s.id}/grave-types`, TYPE);
    await o.as('owner').patch(`/statutes/${s.id}`, { ...LEFT, noticeMonths: null });
    const r = await o.as('owner').post(`/statutes/${s.id}/confirm`);
    expect(r).toMatchObject({ status: 422, body: { type: expect.stringContaining('statute-incomplete'), detail: 'Trag noch ein: Hinweisfrist.', missing: ['noticeMonths'] } });
  });

  it('refuse a time below the law of the Land until someone names what allows it', async () => {
    const s = await create('BB');
    const as = o.as('owner');
    await as.post(`/statutes/${s.id}/grave-types`, TYPE);
    const filled = await as.patch(`/statutes/${s.id}`, { ...Object.fromEntries((s.missing as string[]).filter((k) => k !== 'graveTypes').map((k) => [k, FILL[k]])), waitHours: 1 });
    expect(filled.status, JSON.stringify(filled.body)).toBe(200);
    const coffin = s.restRules.find((x) => x.kind === 'coffin' && x.ageBelow === null)!;
    const replaceBy = async (id: string, years: number) => {
      expect((await as.del(`/rest-rules/${id}`)).status).toBe(204);
      const { body, status } = await as.post(`/statutes/${s.id}/rest-rules`, { graveTypeId: null, kind: 'coffin', ageBelow: null, years, validFrom: null, source: '§ 9 Beispiel' });
      expect(status, JSON.stringify(body)).toBe(201);
      return body.id as string;
    };
    const short = await replaceBy(coffin.id, 5);
    const refused = await as.post(`/statutes/${s.id}/confirm`, {});
    expect(refused, JSON.stringify(refused.body)).toMatchObject({ status: 422, body: { type: expect.stringContaining('below-minimum') } });
    expect(refused.body.belowMinimum.map((b: { what: string; value: number }) => [b.what, b.value]).sort()).toEqual([['rest', 5], ['wait', 1]]);
    expect((await read(s.id)).confirmedAt).toBeNull();
    const done = await as.post(`/statutes/${s.id}/confirm`, { minimumSource: 'Ausnahme des Gesundheitsamts vom 01.02.2026' });
    expect(done.body).toMatchObject({ minimumSource: 'Ausnahme des Gesundheitsamts vom 01.02.2026', confirmedAt: expect.any(String) });
    // Back above it, nothing has to be named and the old reason is gone.
    await replaceBy(short, coffin.years);
    await as.patch(`/statutes/${s.id}`, { waitHours: s.rules.waitHours });
    expect((await as.post(`/statutes/${s.id}/confirm`, {})).body).toMatchObject({ belowMinimum: [], minimumSource: null });
  });

  it('need a new confirmation after every change of a rule, a grave type or a rest period, but not after a new name or checklist', async () => {
    const s = await create('BB', 'ekbo');
    const as = o.as('owner');
    const type = (await as.post(`/statutes/${s.id}/grave-types`, TYPE)).body as { id: string };
    await as.patch(`/statutes/${s.id}`, LEFT);
    const confirm = async () => expect(((await as.post(`/statutes/${s.id}/confirm`)).body as StatuteDetail).confirmedAt).toBeTruthy();
    await confirm();
    await as.patch(`/statutes/${s.id}`, { name: 'Neuer Name', checklist: ['Grab öffnen'] });
    expect((await read(s.id)).confirmedAt).toBeTruthy();
    let rule = '';
    for (const change of [
      () => as.patch(`/statutes/${s.id}`, { paymentDays: 14 }),
      () => as.patch(`/grave-types/${type.id}`, { places: 3 }),
      async () => { const r = await as.post(`/statutes/${s.id}/rest-rules`, { graveTypeId: null, kind: 'coffin', ageBelow: 6, years: 20, validFrom: null, source: '§ 9 Beispiel' }); rule = (r.body as { id: string }).id; return r; },
      () => as.del(`/rest-rules/${rule}`),
    ]) {
      expect((await change()).status).toBeLessThan(300);
      expect((await read(s.id)).confirmedAt).toBeNull();
      await confirm();
    }
  });

  it('refuse values that do not fit together', async () => {
    const s = await create('HE');
    for (const body of [{ waitHours: 48 }, { latestValue: 8, latestUnit: 'days' }, { extensionMinYears: 5, extensionMaxYears: 1 }, { extensionRound: 'months', extensionEnd: 'full_years' }]) {
      expect((await o.as('owner').patch(`/statutes/${s.id}`, body)).status, JSON.stringify(body)).toBe(422);
    }
    expect((await o.as('owner').post(`/statutes/${s.id}/grave-types`, { ...TYPE, hasRight: false })).status).toBe(422);
    expect((await o.as('owner').post(`/statutes/${s.id}/grave-types`, { ...TYPE, coffinsPerPlace: 0, urnsPerPlace: 0 })).status).toBe(422);
  });

  it('refuse a stale change', async () => {
    const s = await create('HE');
    const r = await ctx.app.inject({ method: 'PATCH', url: `/api/v1/statutes/${s.id}`, headers: { cookie: o.cookies.owner, 'if-match': '"alt"' }, payload: { paymentDays: 14 } });
    expect(r.statusCode).toBe(412);
  });

  it('keep whether a type has a right of use once there is a grave', async () => {
    const r = await addRegister(ctx.db, o.organizationId);
    await addGrave(ctx.db, r, 'A/1', 'wahl');
    expect((await o.as('owner').patch(`/grave-types/${r.types.wahl}`, { hasRight: false, extendable: false })).status).toBe(409);
    expect((await o.as('owner').patch(`/grave-types/${r.types.reihe}`, { archived: true })).body).toMatchObject({ archivedAt: expect.any(String) });
  });

  it('tie a rest period to a grave type of the same statute', async () => {
    const [a, b] = [await addRegister(ctx.db, o.organizationId), await addRegister(ctx.db, o.organizationId)];
    const rule = { graveTypeId: b.types.wahl, kind: 'urn', ageBelow: null, years: 10, validFrom: null, source: '§ 9 Beispiel' };
    expect((await o.as('owner').post(`/statutes/${a.statuteId}/rest-rules`, rule)).status).toBe(422);
  });

  it('translate the remarks', async () => {
    const r = await ctx.app.inject({ url: '/api/v1/statute-presets', headers: { cookie: `${o.cookies.reader}; ui_lang=en` } });
    expect((r.json() as { key: string; notes: string[] }[]).find((p) => p.key === 'NW')!.notes[0]).toMatch(/^The act does not say/);
  });
});

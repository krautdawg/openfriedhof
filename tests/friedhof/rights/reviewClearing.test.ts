import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../../../src/server/config.ts';
import { addDays, addMonthsKeepDay } from '../../../src/shared/dates.ts';
import { client, reset, testApp, userWithRole } from '../../helpers.ts';
import { addGrave, addOldBurial, addPerson, addRegister, addRight, friedhofOrg, type Register } from '../fixtures.ts';

/** Findings of the law review of 28.12.2026 about protection, announcement, clearing and restriction. */
config.filesDir = await mkdtemp(join(tmpdir(), 'of-review-clearing-'));
const ctx = await testApp();
afterAll(() => ctx.close());
const { db } = ctx;

let o: Awaited<ReturnType<typeof friedhofOrg>>;
let r: Register;
let rolf: string;
let today: string;
beforeEach(async () => {
  await reset(db);
  o = await friedhofOrg(ctx);
  r = await addRegister(db, o.organizationId);
  rolf = await addPerson(db, o.organizationId, 'Fiktiv', 'Rolf');
  today = (await sql<{ d: string }>`select fh_today(${o.organizationId}::uuid) as d`.execute(db)).rows[0]!.d;
});
const owner = () => o.as('owner');
let n = 0;
/** An urn grave whose rest period ended long ago and whose right ends on `ends`. */
async function ended(ends: string, reg = r) {
  const grave = await addGrave(db, reg, `R/${++n}`, 'urnenwahl');
  await addOldBurial(db, reg, grave, { last_name: 'Fiktiv', first_names: 'Anna', kind: 'urn', buried_on: '1995-01-01', rest_years: 20, rest_until: '2015-01-01' });
  return { grave, right: await addRight(db, reg, grave, { holder_person_id: rolf, starts_on: '1995-01-01', ends_on: ends }) };
}
const step = (grave: string, kind: string, doneOn: string) => owner().post(`/graves/${grave}/steps`, { kind, doneOn });
const clearing = async (grave: string) => (await owner().get(`/graves/${grave}/clearing`)).body;
const clear = async (grave: string, doneOn = today) => owner().post(`/graves/${grave}/clear`, { doneOn, expected: (await clearing(grave)).expected });
const result = async (grave: string, id: string) => (await clearing(grave)).checks.find((c: { id: string }) => c.id === id)?.result;
const patch = (grave: string, body: object) => owner().patch(`/graves/${grave}`, body);
const deadlines = async (kind: string) => (await owner().get(`/deadlines?kind=${kind}`)).body.items;

describe('a running right protects the grave', () => {
  it('whatever happens to the grave type', async () => {
    const { grave, right } = await ended('2050-01-01');
    const res = await patch(grave, { typeId: r.types.reihe });
    expect(res.status).toBe(409);
    expect(res.body.type).toMatch(/grave-type-right-open$/);
    // The database refuses it as well, in both directions.
    await expect(db.updateTable('grave').set({ grave_type_id: r.types.reihe }).where('id', '=', grave).execute()).rejects.toMatchObject({ constraint: 'grave_type_right_open' });
    const row = await addGrave(db, r, 'R/charge', 'reihe');
    await addRight(db, r, row, { holder_person_id: rolf });
    expect((await patch(row, { typeId: r.types.wahl })).body.type).toMatch(/grave-type-right-open$/);
    expect((await owner().post(`/rights/${right}/close`, { closedOn: today, kind: 'waived', reason: 'zurückgegeben' })).status).toBe(200);
    expect((await patch(grave, { typeId: r.types.reihe })).status).toBe(200);
  });

  it('also where an old list left an end at a type without a right', async () => {
    const grave = await addGrave(db, r, 'R/list', 'reihe');
    await addOldBurial(db, r, grave, { last_name: 'Alt', kind: 'coffin', buried_on: '1990-01-01', rest_years: 25, rest_until: '2015-01-01' });
    await addRight(db, r, grave, { holder_person_id: rolf, ends_on: '2050-01-01' });
    expect((await owner().get(`/graves/${grave}`)).body.status).toMatchObject({ state: 'running', over: '2050-01-01' });
    expect((await clear(grave)).body.type).toMatch(/right-running$/);
  });
});

describe('an announcement', () => {
  it('counts only for the end it named', async () => {
    const { grave, right } = await ended('2030-06-30');
    await step(grave, 'sign', '2025-06-01');
    expect((await owner().post(`/rights/${right}/correct`, { reason: 'Zahlendreher', endsOn: '2026-06-30' })).status).toBe(200);
    expect(await clearing(grave)).toMatchObject({ earliest: null, missing: ['sign', 'public_notice'] });
    expect((await clear(grave)).body.type).toMatch(/announcement-missing$/);
    expect((await owner().post(`/rights/${right}/close`, { closedOn: '2026-08-01', kind: 'lapsed', reason: 'entzogen' })).status).toBe(200);
    expect((await clear(grave)).body.type).toMatch(/announcement-missing$/);
  });

  it('survives the one day between two ways of counting', async () => {
    const { grave, right } = await ended('2025-06-30');
    await step(grave, 'sign', '2025-01-10');
    await owner().post(`/rights/${right}/correct`, { reason: 'Zählweise', endsOn: '2025-06-29' });
    expect((await clearing(grave)).missing).toEqual([]);
  });

  it('by a letter that came back does not count, also not once a new address is known', async () => {
    await db.updateTable('statute').set({ announce_by: 'any' }).where('id', '=', r.statuteId).execute();
    const { grave } = await ended('2026-01-31');
    await step(grave, 'letter', '2025-08-01');
    expect((await clearing(grave)).missing).toEqual([]);
    await owner().put(`/persons/${rolf}/holder-info`, { addressUnknownSince: '2025-08-10', diedOn: null, note: null });
    expect((await clearing(grave)).missing).toEqual(['letter', 'sign', 'public_notice']);
    expect((await clear(grave)).body.type).toMatch(/announcement-missing$/);
    await owner().put(`/persons/${rolf}/holder-info`, { addressUnknownSince: null, diedOn: null, note: null });
    expect((await clear(grave)).body.type).toMatch(/announcement-missing$/);
    await step(grave, 'letter', today);
    expect((await clearing(grave)).missing).toEqual([]);
  });
});

it('a blocked grave is not cleared', async () => {
  const { grave } = await ended('2020-03-31');
  await step(grave, 'sign', '2020-01-15');
  await patch(grave, { blockedReason: 'Streit vor Gericht' });
  expect(await result(grave, 'blocked')).toBe('missing');
  expect((await clearing(grave)).earliest).toBeNull();
  expect((await clear(grave)).body.type).toMatch(/grave-blocked$/);
  await patch(grave, { blockedReason: null });
  expect((await clear(grave)).status).toBe(200);
});

describe('church law', () => {
  let church: Register;
  beforeEach(async () => { church = await addRegister(db, o.organizationId, { statute: { frame: 'ekbo' } }); });

  it('keeps asking for the letter to the holder after a sign', async () => {
    const ends = addDays(today, 100);
    const { grave } = await ended(ends, church);
    await step(grave, 'sign', today);
    expect(await deadlines('announce')).toEqual([]);
    expect(await deadlines('letter')).toMatchObject([{ grave: { id: grave }, due: addMonthsKeepDay(ends, -6), action: 'announce' }]);
    expect(await result(grave, 'letter')).toBe('warning');
    await step(grave, 'letter', today);
    expect(await deadlines('letter')).toEqual([]);
    expect(await result(grave, 'letter')).toBe('ok');
    // Other statutes ask for nothing of the kind.
    const other = await ended(ends);
    await step(other.grave, 'sign', today);
    expect(await deadlines('letter')).toEqual([]);
    expect(await result(other.grave, 'letter')).toBeUndefined();
  });

  it('counts the six months of a restriction from the end of right and rest, cleared or not', async () => {
    const { grave } = await ended('2020-06-30', church);
    await step(grave, 'letter', '2020-01-10');
    expect(await deadlines('restrict')).toMatchObject([{ grave: { id: grave }, due: '2020-12-30', overdue: true, values: { over: '2020-06-30' } }]);
    expect((await owner().post(`/graves/${grave}/restrict`, {})).status).toBe(204);
    expect(await deadlines('restrict')).toEqual([]);
    const seen = async (who: 'owner' | 'staff') => JSON.stringify(await Promise.all(['', '/rights', '/steps', '/files'].map(async (p) => (await o.as(who).get(`/graves/${grave}${p}`)).body)));
    expect(await seen('owner')).toMatch(/Rolf/);
    expect(await seen('staff')).not.toMatch(/Rolf|Fiktiv|Anna/);
    // The log says that something happened, not to whom.
    const { id: entry } = await db.selectFrom('burial').select('id').where('grave_id', '=', grave).executeTakeFirstOrThrow();
    await db.insertInto('audit_event').values({ organization_id: o.organizationId, actor_label: 'Erika', action: 'burial.corrected', entity_type: 'burial', entity_id: entry, diff: JSON.stringify({ first_names: ['Ana', 'Anna'] }) }).execute();
    await owner().post('/roles', { name: 'Revision', permissions: { graves: 'read', persons: 'read', audit: 'read' }, restrictedFields: [] });
    const audit = client(ctx.app, { cookie: await userWithRole(ctx.app, o.cookies.owner, 'Revision') });
    const logged = async (who: ReturnType<typeof client>) => (await who.get(`/audit-events?entityType=burial&entityId=${entry}`)).body.items.map((e: { diff: unknown }) => e.diff);
    expect(await logged(owner())).toEqual([{ first_names: ['Ana', 'Anna'] }]);
    expect(await logged(audit)).toEqual([null]);
    expect(JSON.stringify((await o.as('staff').get('/graves?q=Rolf')).body)).not.toContain(grave);
    // A right that goes on is in use again, and so are its entries.
    const { id } = (await owner().get(`/graves/${grave}/rights`)).body[0];
    const p = (await owner().get(`/rights/${id}/extension?years=10`)).body;
    expect((await owner().post(`/rights/${id}/extend`, { years: 10, expected: p.expected })).status).toBe(200);
    expect(await seen('staff')).toMatch(/Rolf/);
  });

  it('does not restrict what still runs, nor before the six months', async () => {
    const running = await ended(addDays(today, 10), church);
    const fresh = await ended(addDays(today, -10), church);
    for (const { grave } of [running, fresh]) expect((await owner().post(`/graves/${grave}/restrict`, {})).body.type).toMatch(/nothing-to-restrict$/);
    expect(await deadlines('restrict')).toMatchObject([{ grave: { id: fresh.grave }, due: addMonthsKeepDay(addDays(today, -10), 6) }]);
  });
});

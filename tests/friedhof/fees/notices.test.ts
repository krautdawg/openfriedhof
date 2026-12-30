import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '../../../src/server/config.ts';
import { addDays } from '../../../src/shared/dates.ts';
import type { FeeLine, NoticeDetail } from '../../../src/shared/friedhof/notices.ts';
import { client, reset, testApp } from '../../helpers.ts';
import { addGrave, addPerson, addRegister, addTariff, agentTokens, friedhofOrg, setAgents, type Register } from '../fixtures.ts';
import { exampleClaim, readyToIssue } from './example.ts';

config.filesDir = await mkdtemp(join(tmpdir(), 'of-fees-'));
const ctx = await testApp();
afterAll(() => ctx.close());
let o: Awaited<ReturnType<typeof friedhofOrg>>;
let r: Register;
let today: string;
beforeEach(async () => {
  await reset(ctx.db);
  o = await friedhofOrg(ctx);
  r = await addRegister(ctx.db, o.organizationId);
  await readyToIssue(ctx.db, o.organizationId);
  today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
});

const staff = () => o.as('staff');
async function draft(number?: string) {
  const c = await exampleClaim(ctx.db, r, number);
  const res = await staff().post('/fee-notices', { graveId: c.graveId, debtorPersonId: c.holder, lineIds: [c.lineId] });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { ...c, notice: res.body as NoticeDetail };
}
const issue = (n: NoticeDetail, over: object = {}) => staff().post(`/fee-notices/${n.id}/issue`, { expected: n.expected, ...over });
async function issued(number?: string) {
  const d = await draft(number);
  const res = await issue(d.notice);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { ...d, notice: res.body as NoticeDetail };
}
/** Everything pdfkit was told to write while `work` ran. */
async function printed(work: () => Promise<unknown>) {
  const text = vi.spyOn(PDFDocument.prototype, 'text');
  await work();
  const all = text.mock.calls.map((c) => String(c[0])).join('\n');
  text.mockRestore();
  return all;
}

describe('claims', () => {
  it('takes an item of the tariff in force on that day, with its last day to assess', async () => {
    const graveId = await addGrave(ctx.db, r, 'A/01/01', 'wahl', { places: 2 });
    const old = await addTariff(ctx.db, r, { valid_from: '2020-01-01' });
    const now = await addTariff(ctx.db, r, { valid_from: '2026-01-01', items: [{ code: 'V1', name: 'Verlängerung', purpose: 'extension', unit: 'place_year', cents: 4000 }] });
    const post = (over: object) => staff().post('/fee-lines', { graveId, tariffItemId: old.items.V1, aroseOn: '2025-06-01', places: 2, months: 60, ...over });
    const made = await post({});
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ amountCents: 30_000, unitCents: 3000, lastDayToAssess: '2029-12-31', noticeId: null, steps: [{ cents: 3000, unit: 'place_year', places: 2, months: 60, amount: 30_000 }] });
    expect((await post({ aroseOn: '2026-06-01' })).body.errors[0].field).toBe('tariffItemId');
    expect((await post({ aroseOn: '2026-06-01', tariffItemId: now.items.V1 })).body.amountCents).toBe(40_000);
    expect((await post({ places: 3 })).body.errors[0].field).toBe('places');
  });

  it('drops a claim only with a reason and only while it is open', async () => {
    const c = await exampleClaim(ctx.db, r);
    expect((await staff().post(`/fee-lines/${c.lineId}/drop`, {})).status).toBe(400);
    expect((await staff().post(`/fee-lines/${c.lineId}/drop`, { reason: 'Doppelt eingetragen' })).body).toMatchObject({ droppedOn: today, dropReason: 'Doppelt eingetragen' });
    expect((await staff().post(`/fee-lines/${c.lineId}/drop`, { reason: 'Noch einmal' })).status).toBe(409);
    expect((await staff().get('/fee-lines?open=true')).body).toEqual([]);
    expect((await staff().post('/fee-notices', { graveId: c.graveId, debtorPersonId: c.holder, lineIds: [c.lineId] })).status).toBe(409);
  });
});

describe('notice', () => {
  it('issues the worked example: number, due day, snapshot and a PDF with line text and total', async () => {
    const d = await draft();
    expect(d.notice).toMatchObject({ status: 'draft', number: null, totalCents: 90_000, missing: [] });
    let n!: NoticeDetail;
    const paper = await printed(async () => { n = (await issue(d.notice)).body; });
    const year = today.slice(0, 4);
    expect(n).toMatchObject({ status: 'issued', number: `${year}/001`, totalCents: 90_000, paidCents: 0, issuedOn: today, dueOn: addDays(today, 30), lastDayToCollect: `${Number(addDays(today, 30).slice(0, 4)) + 5}-12-31` });
    for (const part of ['Verlängerung', '15 Jahre', '30,00 € je Stelle und Jahr', '900,00 €', 'die Urne von Magda Beispiel', 'verlängert bis 14.05.2046', '14 Jahre und 300 Tage', 'Beispielgebührensatzung vom 01.01.2020', `Verwendungszweck: ${year}/001`, 'Rechtsbehelfsbelehrung', 'Im Auftrag']) expect(paper.replaceAll('\u00a0', ' ')).toContain(part);
    expect(paper).not.toMatch(/OpenFriedhof|\{\w+\}/);

    const pdf = await ctx.app.inject({ method: 'GET', url: `/api/v1/fee-notices/${n.id}/notice.pdf`, headers: { cookie: o.cookies.staff } });
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    const file = await ctx.db.selectFrom('file').selectAll().executeTakeFirstOrThrow();
    expect(file).toMatchObject({ purpose: 'notice', person_id: d.holder, name: `Gebührenbescheid ${year}-001.pdf` });

    // Never rendered again: a new name in the register changes nothing.
    await ctx.db.updateTable('person').set({ last_name: 'Anders' }).where('id', '=', d.holder).execute();
    const again = await ctx.app.inject({ method: 'GET', url: `/api/v1/fee-notices/${n.id}/notice.pdf`, headers: { cookie: o.cookies.staff } });
    expect(again.rawPayload.equals(pdf.rawPayload)).toBe(true);
    for (const res of [await issue(d.notice), await staff().patch(`/fee-notices/${n.id}`, { lineIds: [d.lineId] }), await staff().del(`/fee-notices/${n.id}`)]) expect(res.body.type).toContain('notice-fixed');
  });

  it('gives two notices issued at once two numbers, and one notice issued twice only one', async () => {
    const [a, b] = [await draft('A/01/01'), await draft('A/01/02')];
    const res = await Promise.all([issue(a.notice), issue(b.notice), issue(b.notice)]);
    expect(res.map((x) => x.status).sort()).toEqual([200, 200, 409]);
    expect(res.filter((x) => x.status === 200).map((x) => x.body.number.slice(5)).sort()).toEqual(['001', '002']);
  });

  it('names what is missing and does not issue', async () => {
    const d = await draft();
    await ctx.db.updateTable('text_template').set({ adopted_at: null }).where('key', '=', 'remedy').execute();
    await ctx.db.updateTable('person').set({ street: null }).where('id', '=', d.holder).execute();
    const res = await issue(d.notice);
    expect(res.status).toBe(422);
    expect(res.body.missing).toEqual(['debtor_address', 'remedy']);
    expect((await staff().get(`/fee-notices/${d.notice.id}`)).body).toMatchObject({ status: 'draft', number: null, missing: ['debtor_address', 'remedy'] });
    await ctx.db.updateTable('statute').set({ confirmed_at: null }).where('id', '=', r.statuteId).execute();
    expect((await issue(d.notice)).body.type).toContain('rules-open');
  });

  it('keeps private prices off a notice', async () => {
    const graveId = await addGrave(ctx.db, r, 'A/01/09', 'wahl');
    const { items } = await addTariff(ctx.db, r);
    const line = (await staff().post('/fee-lines', { graveId, tariffItemId: items.P1, aroseOn: today })).body as FeeLine;
    const debtorPersonId = await addPerson(ctx.db, o.organizationId, 'Probe', 'Hanna');
    const n = (await staff().post('/fee-notices', { graveId, debtorPersonId, lineIds: [line.id] })).body as NoticeDetail;
    expect(n.missing).toEqual(['private_price']);
    expect((await issue(n)).status).toBe(422);
  });

  it('stops when the calculation changed since it was shown, and takes no day of its own', async () => {
    const d = await draft();
    const changed = await staff().patch(`/fee-notices/${d.notice.id}`, { overrides: [{ lineId: d.lineId, amountCents: 80_000, reason: 'Härtefall' }] });
    expect(changed.body).toMatchObject({ totalCents: 80_000, lines: [{ overrideReason: 'Härtefall' }] });
    const stale = await issue(d.notice);
    expect(stale.status).toBe(409);
    expect(stale.body.notice.expected).toBe(changed.body.expected);
    // A day in the past would let the time to pay run out before the notice is posted.
    expect((await issue(changed.body, { issuedOn: addDays(today, -40) })).status).toBe(400);
    const back = await staff().patch(`/fee-notices/${d.notice.id}`, { overrides: [{ lineId: d.lineId, amountCents: 90_000, reason: 'Doch nicht' }] });
    expect(back.body.lines[0].overrideReason).toBeNull();
  });

  it('holds claims of one grave only, each on one notice', async () => {
    const [a, b] = [await draft('A/01/01'), await exampleClaim(ctx.db, r, 'A/01/02')];
    expect((await staff().post('/fee-notices', { graveId: b.graveId, debtorPersonId: b.holder, lineIds: [b.lineId, a.lineId] })).body.type).toContain('notice-one-grave');
    expect((await staff().post('/fee-notices', { graveId: a.graveId, debtorPersonId: a.holder, lineIds: [a.lineId] })).status).toBe(409);
    expect((await staff().del(`/fee-notices/${a.notice.id}`)).status).toBe(204);
    expect((await staff().get('/fee-lines?open=true')).body).toHaveLength(2);
  });

  it('records posting once, not before the notice and not in the future', async () => {
    const { notice } = await issued();
    const post = (postedOn: string) => staff().post(`/fee-notices/${notice.id}/post`, { postedOn, postedBy: 'Ruth Probe' });
    expect((await post(addDays(today, 1))).status).toBe(422);
    expect((await post(addDays(today, -1))).status).toBe(422);
    expect((await post(today)).body).toMatchObject({ postedOn: today, postedBy: 'Ruth Probe', fourthDayAfterPosting: addDays(today, 4) });
    expect((await post(today)).status).toBe(409);
    // The spec's own days.
    expect(addDays('2026-12-28', 4)).toBe('2027-01-01');
  });

  it('cancels and replaces: the old notice keeps its number and lines, the claim moves on', async () => {
    const { notice, lineId } = await issued();
    const res = await staff().post(`/fee-notices/${notice.id}/cancel`, { reason: 'Falscher Betrag', replace: true });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.notice).toMatchObject({ status: 'cancelled', number: notice.number, cancelReason: 'Falscher Betrag', lines: [{ id: lineId }], replacedById: res.body.replacement.id, lastDayToCollect: null });
    expect(res.body.replacement).toMatchObject({ status: 'draft', number: null, replacesId: notice.id, lines: [{ id: lineId }] });
    const second = await issue(res.body.replacement);
    expect(second.body.number.slice(5)).toBe('002');
    // Without a replacement the claim is open again.
    await staff().post(`/fee-notices/${notice.id}/cancel`, { reason: 'Noch einmal' }).then((x) => expect(x.status).toBe(409));
    await staff().post(`/fee-notices/${second.body.id}/cancel`, { reason: 'Entfällt' });
    expect((await staff().get('/fee-lines?open=true')).body).toMatchObject([{ id: lineId }]);
  });
});

describe('payments', () => {
  it('leaves 500 of 900 open after 400, takes money back, never below zero', async () => {
    const { notice } = await issued();
    const pay = (cents: number, over: object = {}) => staff().post(`/fee-notices/${notice.id}/payments`, { paidOn: today, cents, ...over });
    const part = await pay(40_000, { note: 'Rate' });
    expect(part.status).toBe(201);
    expect(part.body.totalCents - part.body.paidCents).toBe(50_000);
    const unpaid = async (v: boolean) => (await staff().get(`/fee-notices?unpaid=${v}`)).body.items.length;
    expect([await unpaid(true), await unpaid(false)]).toEqual([1, 0]);
    expect((await pay(-40_001)).body.errors[0].field).toBe('cents');
    expect((await pay(1, { paidOn: addDays(today, 1) })).status).toBe(422);
    expect((await pay(50_000)).body).toMatchObject({ paidCents: 90_000, lastDayToCollect: null });
    expect([await unpaid(true), await unpaid(false)]).toEqual([0, 1]);
    expect((await pay(-10_000)).body).toMatchObject({ paidCents: 80_000, payments: [{ cents: 40_000 }, { cents: 50_000 }, { cents: -10_000 }] });
  });

  it('takes none on a draft', async () => {
    const { notice } = await draft();
    expect((await staff().post(`/fee-notices/${notice.id}/payments`, { paidOn: today, cents: 100 })).status).toBe(409);
  });
});

describe('who may do what', () => {
  it('lets an agent draft, never set another amount or issue', async () => {
    const c = await exampleClaim(ctx.db, r);
    await setAgents(ctx.db, o.organizationId, true);
    const { agent } = await agentTokens(o);
    const a = client(ctx.app, { token: agent });
    const n = await a.post('/fee-notices', { graveId: c.graveId, debtorPersonId: c.holder, lineIds: [c.lineId] });
    expect(n.body, JSON.stringify(n.body)).toMatchObject({ viaAgent: true, status: 'draft' });
    expect((await a.patch(`/fee-notices/${n.body.id}`, { overrides: [{ lineId: c.lineId, amountCents: 1, reason: 'Weil ich es kann' }] })).status).toBe(403);
    expect((await a.post(`/fee-notices/${n.body.id}/issue`, { expected: n.body.expected })).status).toBe(403);
  });

  it('shows neither notices nor papers without the right', async () => {
    const { notice } = await issued();
    for (const path of ['/fee-notices', '/fee-lines', `/fee-notices/${notice.id}`, `/fee-notices/${notice.id}/notice.pdf`]) expect((await o.as('ground').get(path)).status, path).toBeGreaterThanOrEqual(403);
    expect((await o.as('reader').post(`/fee-notices/${notice.id}/payments`, { paidOn: today, cents: 1 })).status).toBe(403);
  });
});

it('pages the list by cursor, the newest first', async () => {
  const ids: string[] = [];
  for (const n of ['A/1', 'A/2', 'A/3']) ids.unshift((await draft(n)).notice.id);
  const first = (await staff().get('/fee-notices?limit=2')).body;
  const second = (await staff().get(`/fee-notices?limit=2&cursor=${first.nextCursor}`)).body;
  expect([...first.items, ...second.items].map((n: { id: string }) => n.id)).toEqual(ids);
  expect(second.nextCursor).toBeNull();
});

import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../../../src/server/config.ts';
import type { Deadline } from '../../../src/shared/friedhof/deadlines.ts';
import type { Claim, NoticeDetail, TariffDetail } from '../../../src/shared/friedhof/notices.ts';
import { reset, testApp } from '../../helpers.ts';
import { addGrave, addPerson, addRegister, addTariff, draftBurial, friedhofOrg, type Register } from '../fixtures.ts';
import { exampleClaim, readyToIssue } from './example.ts';

/** Findings of the law review on fees, each with the case it was found with. */
config.filesDir = await mkdtemp(join(tmpdir(), 'of-fees-review-'));
const ctx = await testApp();
afterAll(() => ctx.close());
let o: Awaited<ReturnType<typeof friedhofOrg>>;
let r: Register;
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
beforeEach(async () => {
  await reset(ctx.db);
  o = await friedhofOrg(ctx);
  r = await addRegister(ctx.db, o.organizationId);
  await readyToIssue(ctx.db, o.organizationId);
});
const staff = () => o.as('staff');
const deadlines = async (kind: string) => ((await staff().get(`/deadlines?kind=${kind}`)).body.items as Deadline[]);
const draft = async (c: { graveId: string; holder: string; lineId: string }) => (await staff().post('/fee-notices', { graveId: c.graveId, debtorPersonId: c.holder, lineIds: [c.lineId] })).body as NoticeDetail;
const issue = (n: NoticeDetail, over: object = {}) => staff().post(`/fee-notices/${n.id}/issue`, { expected: n.expected, ...over });
const raise = { code: 'V1', name: 'Verlängerung', purpose: 'extension' as const, unit: 'place_year' as const, cents: 5000 };

describe('a tariff entered after its first day', () => {
  it('shows the claims it should have priced and does not let the old rate onto a notice', async () => {
    const c = await exampleClaim(ctx.db, r);
    const n = await draft(c);
    expect(n).toMatchObject({ totalCents: 90_000, missing: [] });
    const next = await addTariff(ctx.db, r, { valid_from: '2026-01-01', items: [raise] });

    const now = (await staff().get(`/fee-notices/${n.id}`)).body as NoticeDetail;
    expect(now.missing).toEqual(['tariff_changed']);
    expect((await issue(now)).body.missing).toEqual(['tariff_changed']);
    expect((await staff().get(`/tariffs/${next.tariffId}`)).body.claims).toBe(1);

    expect((await staff().post(`/tariffs/${next.tariffId}/recalculate`, {})).body).toEqual({ changed: 1, left: 0 });
    const after = (await staff().get(`/fee-notices/${n.id}`)).body as NoticeDetail;
    expect(after).toMatchObject({ totalCents: 150_000, missing: [], lines: [{ unitCents: 5000, months: 180, places: 2 }] });
    expect((await issue(after)).body).toMatchObject({ status: 'issued', totalCents: 150_000 });
    // An issued notice stays as it is, whatever is entered later.
    await addTariff(ctx.db, r, { valid_from: '2026-02-01', items: [{ ...raise, cents: 6000 }] });
    expect((await staff().post(`/fee-lines/${c.lineId}/recalculate`, {})).status).toBe(409);
    expect((await staff().get('/tariffs')).body.map((t: TariffDetail) => t.claims)).toEqual([0, 0, 0]);
  });

  it('keeps an amount a person set, and says when the new version has no such item', async () => {
    const c = await exampleClaim(ctx.db, r);
    const n = await draft(c);
    await staff().patch(`/fee-notices/${n.id}`, { overrides: [{ lineId: c.lineId, amountCents: 40_000, reason: 'Härtefall' }] });
    const next = await addTariff(ctx.db, r, { valid_from: '2026-01-01', items: [{ ...raise, code: 'X9' }] });
    expect((await staff().post(`/fee-lines/${c.lineId}/recalculate`, {})).body.type).toContain('tariff-item-missing');
    expect((await staff().post(`/tariffs/${next.tariffId}/recalculate`, {})).body).toEqual({ changed: 0, left: 1 });
    await o.as('owner').post(`/tariffs/${next.tariffId}/items`, raise);
    expect((await staff().post(`/fee-lines/${c.lineId}/recalculate`, {})).body).toMatchObject({ amountCents: 40_000, unitCents: 5000, overrideReason: 'Härtefall', tariffChanged: false });
  });
});

describe('issuing', () => {
  it('asks for another person when the debtor has died', async () => {
    const c = await exampleClaim(ctx.db, r);
    const n = await draft(c);
    await staff().put(`/persons/${c.holder}/holder-info`, { addressUnknownSince: null, diedOn: '2026-05-01', note: null });
    const res = await issue(n);
    expect(res.status).toBe(422);
    expect(res.body.missing).toEqual(['debtor_died']);
    const heir = await addPerson(ctx.db, o.organizationId, 'Beispiel', 'Paula');
    const other = await staff().patch(`/fee-notices/${n.id}`, { debtorPersonId: heir });
    expect(other.body.missing).toEqual([]);
  });

  it('issues with the date of today, so that the time to pay cannot run out before posting', async () => {
    const n = await draft(await exampleClaim(ctx.db, r));
    expect((await issue(n, { issuedOn: '2026-03-15' })).status).toBe(400);
    expect((await issue(n)).body).toMatchObject({ issuedOn: today });
  });

  it('wants a reason once the last day to assess has passed, and keeps it', async () => {
    const c = await exampleClaim(ctx.db, r);
    await ctx.db.updateTable('fee_line').set({ arose_on: '2020-03-10' }).where('id', '=', c.lineId).execute();
    const n = await draft(c);
    expect(n.lines[0]!.lastDayToAssess).toBe('2024-12-31');
    const res = await issue(n);
    expect(res.status).toBe(422);
    expect(res.body.type).toContain('assessment-late');
    expect(res.body.errors[0].field).toBe('lateReason');
    expect((await issue(n, { lateReason: 'Widerspruch hemmte die Frist' })).body).toMatchObject({ status: 'issued', lateReason: 'Widerspruch hemmte die Frist' });
    expect(JSON.stringify(await ctx.db.selectFrom('audit_event').select('diff').where('action', '=', 'fee_notice.issued').execute())).toContain('Widerspruch hemmte');
  });
});

describe('months of a first right', () => {
  it('charges every month it grants when the rest period outlasts the term', async () => {
    // Coffin rest 25 years, term of the right 20 years.
    await ctx.db.updateTable('grave_type').set({ right_years: 20 }).where('id', '=', r.types.wahl).execute();
    await ctx.db.updateTable('rest_rule').set({ years: 25 }).where('statute_id', '=', r.statuteId).execute();
    await addTariff(ctx.db, r, { valid_from: '2020-01-01', items: [{ code: 'G1', name: 'Nutzungsrecht', purpose: 'grant', unit: 'place_year', cents: 3000 }] });
    const graveId = await addGrave(ctx.db, r, 'N/1', 'wahl', { places: 1 });
    const holder = await addPerson(ctx.db, o.organizationId, 'Probe', 'Hanna');
    const id = await draftBurial(ctx.db, r, graveId, { holder_person_id: holder });
    const { plan } = (await staff().get(`/burials/${id}`)).body;
    expect(plan.lines.find((l: { purpose: string }) => l.purpose === 'grant')).toMatchObject({ months: 300, amountCents: 75_000 });
    expect(plan.right.newEnd >= plan.rest.until).toBe(true);
  });
});

describe('a fee without an item in the tariff', () => {
  it('waits as an open claim until it is calculated or dropped', async () => {
    const { tariffId } = await addTariff(ctx.db, r, { valid_from: '2020-01-01', items: [{ code: 'X1', name: 'Kapelle', purpose: 'use', unit: 'once', cents: 1000 }] });
    const graveId = await addGrave(ctx.db, r, 'N/2', 'wahl', { places: 2 });
    const holder = await addPerson(ctx.db, o.organizationId, 'Probe', 'Hanna');
    expect((await staff().post(`/graves/${graveId}/rights`, { holderPersonId: holder, startsOn: '2026-03-01' })).status).toBe(201);

    const [open] = (await staff().get(`/fee-lines?open=true&graveId=${graveId}`)).body as Claim[];
    expect(open).toMatchObject({ amountCents: null, unitCents: null, purpose: 'grant', tariffChanged: true });
    expect(await deadlines('claim')).toMatchObject([{ refId: open!.id, values: { purpose: 'grant' } }]);
    expect((await staff().post('/fee-notices', { graveId, debtorPersonId: holder, lineIds: [open!.id] })).body.type).toContain('claim-unpriced');
    expect((await staff().post(`/fee-lines/${open!.id}/recalculate`, {})).status).toBe(422);

    await o.as('owner').post(`/tariffs/${tariffId}/items`, { code: 'G1', name: 'Nutzungsrecht', purpose: 'grant', unit: 'place_year', cents: 3000 });
    const done = (await staff().post(`/fee-lines/${open!.id}/recalculate`, {})).body as Claim;
    expect(done.amountCents).toBe(Math.round((3000 * 2 * done.months) / 12));
    expect(done.months).toBe(open!.months);
    expect((await staff().post('/fee-notices', { graveId, debtorPersonId: holder, lineIds: [open!.id] })).status).toBe(201);
  });
});

describe('money on a cancelled notice', () => {
  it('stays on the list until it is paid back, and the replacement names it', async () => {
    const n = await draft(await exampleClaim(ctx.db, r));
    await issue(n);
    await staff().post(`/fee-notices/${n.id}/payments`, { paidOn: today, cents: 40_000 });
    expect(await deadlines('refund')).toEqual([]);
    const { replacement } = (await staff().post(`/fee-notices/${n.id}/cancel`, { reason: 'Falscher Betrag', replace: true })).body;
    expect(replacement.replacedPaidCents).toBe(40_000);
    expect(await deadlines('refund')).toMatchObject([{ refId: n.id, action: 'payment', values: { cents: '40000', cancelled: 'true' } }]);
    await staff().post(`/fee-notices/${n.id}/payments`, { paidOn: today, cents: -40_000, note: 'Verrechnet' });
    expect(await deadlines('refund')).toEqual([]);
    expect((await staff().get(`/fee-notices/${replacement.id}`)).body.replacedPaidCents).toBe(0);
  });

  it('also names what was paid beyond an issued notice', async () => {
    const n = await draft(await exampleClaim(ctx.db, r));
    await issue(n);
    await staff().post(`/fee-notices/${n.id}/payments`, { paidOn: today, cents: 100_000 });
    expect(await deadlines('refund')).toMatchObject([{ values: { cents: '10000' } }]);
  });
});

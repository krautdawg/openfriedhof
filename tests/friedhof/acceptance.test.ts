import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { deadlinesOf } from '../../src/server/friedhof/deadlines.ts';
import { factsOf } from '../../src/server/friedhof/facts.ts';
import { orgToday } from '../../src/server/tenant.ts';
import { addDays } from '../../src/shared/dates.ts';
import type { Burial } from '../../src/shared/friedhof/burials.ts';
import type { GraveRow } from '../../src/shared/friedhof/graves.ts';
import type { ImportDetail } from '../../src/shared/friedhof/imports.ts';
import type { StatuteDetail } from '../../src/shared/friedhof/law.ts';
import type { NoticeDetail } from '../../src/shared/friedhof/notices.ts';
import type { Clearing } from '../../src/shared/friedhof/rights.ts';
import { testApp } from '../helpers.ts';
import { EXAMPLE_DAY, EXAMPLE_STATES, friedhofOrg, sample } from './fixtures.ts';

/**
 * The worked example of design §8, computed by hand there, from an empty office to the posted notice: everything through the API, as the
 * web app does it. Only the states "on 28.12.2026" are asked from the rules directly, because the server counts from the real day.
 */
const ctx = await testApp();
afterAll(() => ctx.close());
let o: Awaited<ReturnType<typeof friedhofOrg>>;
let statute: StatuteDetail;
let cemeteryId: string;
let graves: Record<string, string>;

const ok = async <T,>(answer: Promise<{ status: number; body: unknown }>): Promise<T> => {
  const r = await answer;
  if (r.status >= 400) throw new Error(`${r.status} ${JSON.stringify(r.body)}`);
  return r.body as T;
};
const get = <T,>(url: string) => ok<T>(o.as('owner').get(url));
const post = <T,>(url: string, body: object = {}) => ok<T>(o.as('owner').post(url, body));
const patch = <T,>(url: string, body: object) => ok<T>(o.as('owner').patch(url, body));
const pdf = async (url: string) => {
  const r = await ctx.app.inject({ url: `/api/v1${url}`, headers: { cookie: o.cookies.owner } });
  expect(r.headers['content-type'], r.body.slice(0, 300)).toBe('application/pdf');
  return execFileSync('pdftotext', ['-layout', '-', '-'], { input: r.rawPayload }).toString().replace(/\s+/g, ' ');
};

beforeAll(async () => {
  o = await friedhofOrg(ctx);
  await patch('/organization', { street: 'Kirchgasse 2', postalCode: '00000', city: 'Beispielhausen' });
  const { id } = await post<StatuteDetail>('/statutes', { name: 'Beispielsatzung', land: 'BB', frame: 'none' });
  await patch(`/statutes/${id}`, {
    restEndRule: 'same_day', extensionEnd: 'full_years', extensionRound: 'half_year', extensionMinYears: 1, extensionMaxYears: 30, noticeMonths: 6, announceBy: 'public_or_sign', clearingMonths: 3, successorMonths: 12, restrictMonths: 6,
    feeArisesOn: 'burial', paymentDays: 30, assessYears: 4, collectYears: 5, noticeKeepYears: 10,
  });
  const type = (name: string, over: object) => post(`/statutes/${id}/grave-types`, { name, hasRight: true, extendable: true, rightYears: 30, places: 2, coffinsPerPlace: 1, urnsPerPlace: 2, anonymous: false, ...over });
  await type('Wahlgrab', {});
  await type('Urnenwahlgrab', { coffinsPerPlace: 0, rightYears: 20 });
  await type('Reihengrab', { hasRight: false, extendable: false, rightYears: null, places: 1, urnsPerPlace: 0 });
  await type('Gemeinschaft', { hasRight: false, extendable: false, rightYears: null, places: 1, coffinsPerPlace: 0, urnsPerPlace: 100, anonymous: true });
  for (const r of (await get<StatuteDetail>(`/statutes/${id}`)).restRules) await o.as('owner').del(`/rest-rules/${r.id}`);
  for (const [kind, years] of [['coffin', 25], ['urn', 20]] as const) await post(`/statutes/${id}/rest-rules`, { graveTypeId: null, kind, ageBelow: null, years, validFrom: null, source: '§ 9 der Beispielsatzung' });
  statute = await post<StatuteDetail>(`/statutes/${id}/confirm`);
  const tariff = await post<{ id: string }>('/tariffs', { statuteId: id, name: 'Beispieltarif', legalBasis: 'Beispielgebührensatzung vom 01.01.2020', validFrom: '2020-01-01' });
  await post(`/tariffs/${tariff.id}/items`, { code: 'V1', name: 'Verlängerung', purpose: 'extension', unit: 'place_year', cents: 3000 });
  cemeteryId = (await post<{ id: string }>('/cemeteries', { name: 'Friedhof Beispielhausen', statuteId: id })).id;
});

it('reads the list, and each of the eight graves has the state and the deadline worked out by hand', async () => {
  const up = await ctx.app.inject({ method: 'POST', url: `/api/v1/cemeteries/${cemeteryId}/imports?layout=graves`, headers: { cookie: o.cookies.owner, 'content-type': 'application/octet-stream', 'x-file-name': 'liste.csv' }, payload: sample('excel-grab-pro-zeile.csv') });
  const run = up.json<ImportDetail>();
  expect(run.counts).toMatchObject({ rows: 8, errors: 0, graves: 8 });
  await post(`/imports/${run.id}/commit`, { expected: run.expected });
  const rows = (await get<{ items: GraveRow[] }>('/graves')).items;
  graves = Object.fromEntries(rows.map((g) => [g.number, g.id]));

  const facts = await factsOf(ctx.db, o.organizationId, {}, EXAMPLE_DAY);
  const states = Object.fromEntries(rows.map((g) => { const s = facts.get(g.id)!.status; return [g.number, { right: s.rightUntil, rest: s.restUntil, state: s.state }]; }));
  expect(states).toEqual(EXAMPLE_STATES);
  const deadlines = (await deadlinesOf(ctx.db, o.organizationId, { today: EXAMPLE_DAY, kinds: ['gap', 'announce', 'address', 'unclear'] })).map((d) => [d.grave.number, d.kind, d.due, d.overdue, d.action]);
  expect(deadlines).toEqual([
    ['A/01/02', 'gap', EXAMPLE_DAY, false, 'extend'],
    ['B/02/01', 'announce', '2026-03-30', true, 'public_notice'],
    ['A/01/04', 'announce', '2026-10-11', true, 'announce'],
    ['A/01/03', 'announce', '2026-12-30', false, 'announce'],
    ['B/02/01', 'address', null, false, 'find_address'],
    // A list does not prove that nobody else lies there; without that word nobody clears the grave.
    ['B/02/01', 'unclear', null, false, 'complete'],
    ['B/02/03', 'unclear', null, false, 'complete'],
  ]);
});

it('an urn in A/01/01 needs 15 more years for 900.00 euros, by the EKBO rule 885.00; the notice shows how', async () => {
  const buyer = (await get<GraveRow>(`/graves/${graves['A/01/01']}`)).holder!;
  const { id } = await post<Burial>('/burials', {
    cemeteryId, graveId: graves['A/01/01'], placeNo: 2, kind: 'urn', lastName: 'Beispiel', firstNames: 'Magda', birthDate: '1940-02-03', birthPlace: 'Beispielhausen', diedOn: '2026-02-25', deathPlace: 'Beispielhausen', crematedOn: '2026-03-01', buriedOn: '2026-03-10',
    announcedOn: '2026-02-27', proofKind: 'registered', proofShownOn: '2026-02-27', proofSeenBy: 'Ruth Probe', registryOffice: 'Beispielhausen', registryNumber: 'S 12/2026', clientPersonId: buyer.id,
  });
  const plan = async () => (await get<Burial>(`/burials/${id}`)).plan!;
  const first = await plan();
  expect(first.rest.until).toBe('2046-03-10');
  expect(first.right).toMatchObject({ action: 'extend', endsOn: '2031-05-14', newEnd: '2046-05-14', extension: { gap: { years: 14, days: 300 }, months: 180 } });
  expect(first.lines!.filter((l) => l.purpose === 'extension')).toMatchObject([{ places: 2, months: 180, unitCents: 3000, amountCents: 90_000 }]);

  // The rule of the EKBO: only as far as the rest period, one twelfth of a year for each completed month.
  await patch(`/statutes/${statute.id}`, { extensionEnd: 'rest_end', extensionRound: 'months' });
  await post(`/statutes/${statute.id}/confirm`);
  const ekbo = await plan();
  expect(ekbo.right).toMatchObject({ newEnd: '2046-03-10', extension: { months: 177 } });
  expect(ekbo.lines!.find((l) => l.purpose === 'extension')!.amountCents).toBe(88_500);
  // Whoever still has the first calculation on the screen cannot register it.
  expect((await o.as('owner').post(`/burials/${id}/register`, { expected: first.expected })).body.type).toContain('calculation-changed');
  await patch(`/statutes/${statute.id}`, { extensionEnd: 'full_years', extensionRound: 'half_year' });
  await post(`/statutes/${statute.id}/confirm`);

  const done = await post<{ burial: Burial; claims: number }>(`/burials/${id}/register`, { expected: (await plan()).expected, occupancyConfirmed: true });
  expect(done.burial).toMatchObject({ status: 'registered', registerNo: '1', restUntil: '2046-03-10' });
  const now = await get<GraveRow>(`/graves/${graves['A/01/01']}`);
  expect(now.status).toMatchObject({ state: 'running', rightUntil: '2046-05-14', restUntil: '2046-03-10' });
  expect(await pdf(`/burials/${id}/confirmation.pdf`)).toContain('Magda Beispiel');

  // ---- The claim, the notice, the post
  for (const [key, body] of [['notice_intro', 'Guten Tag {name},\n\nfür das Grab {grab}:\n\n{posten}\n\nVerwendungszweck: {bescheid}.'], ['remedy', 'Eigener Text von {traeger} zum Rechtsbehelf.']] as const) {
    await ok(o.as('owner').put(`/text-templates/${key}`, { body }));
    await post(`/text-templates/${key}/adopt`);
  }
  const [extension, burialFee, ...others] = await get<{ id: string; amountCents: number | null; purpose: string; lastDayToAssess: string | null }[]>(`/fee-lines?graveId=${graves['A/01/01']}&open=true`);
  expect(extension).toMatchObject({ amountCents: 90_000, lastDayToAssess: '2030-12-31' });
  // The schedule of the example has no fee for the burial itself: open without an amount until someone decides.
  expect(burialFee).toMatchObject({ amountCents: null, purpose: 'burial' });
  expect(others).toEqual([]);
  await post(`/fee-lines/${burialFee!.id}/drop`, { reason: 'Für die Beisetzung erheben wir nichts' });
  const claims = [extension!];
  const draft = await post<NoticeDetail>('/fee-notices', { graveId: graves['A/01/01'], debtorPersonId: buyer.id, lineIds: claims.map((c) => c.id) });
  expect(draft.missing).toEqual([]);
  const issued = await post<NoticeDetail>(`/fee-notices/${draft.id}/issue`, { expected: draft.expected });
  // Issued on the real day, so number and dates move with it.
  const today = await orgToday(ctx.db, o.organizationId);
  const number = `${today.slice(0, 4)}/001`;
  expect(issued).toMatchObject({ number, totalCents: 90_000, dueOn: addDays(today, 30) });
  expect(await post(`/fee-notices/${draft.id}/post`, { postedOn: today, postedBy: 'Ruth Probe' })).toMatchObject({ fourthDayAfterPosting: addDays(today, 4) });
  const paper = await pdf(`/fee-notices/${draft.id}/notice.pdf`);
  // What l2 stores as the calculation is what l4 prints: the gap, the years, the new end and the sum.
  for (const words of ['14 Jahre und 300 Tage', '15 Jahre', '14.05.2046', '900,00', number, 'Erna Beispiel']) expect(paper).toContain(words);
  expect(paper).not.toMatch(/OpenFriedhof|\bDu\b|\bDein/);
});

it('B/02/01 can be cleared six months after a public notice, on 29.06.2027 at the earliest; a letter changes nothing', async () => {
  const grave = graves['B/02/01'];
  const clearing = () => get<Clearing>(`/graves/${grave}/clearing`);
  await patch(`/graves/${grave}`, { occupancyKnown: true });
  await post(`/graves/${grave}/steps`, { kind: 'letter', doneOn: EXAMPLE_DAY });
  expect((await clearing()).earliest).toBeNull();
  await post(`/graves/${grave}/steps`, { kind: 'public_notice', doneOn: EXAMPLE_DAY });
  expect((await clearing()).earliest).toBe('2027-06-29');
});

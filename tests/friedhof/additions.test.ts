import PDFDocument from 'pdfkit';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashPassword } from '../../src/server/auth/password.ts';
import { createOrganization } from '../../src/server/routes/auth.ts';
import { deadlinesOf } from '../../src/server/friedhof/deadlines.ts';
import { sendDigests } from '../../src/server/friedhof/digest.ts';
import { setMailer } from '../../src/server/mail/transport.ts';
import type { GraveDetail, GraveRow } from '../../src/shared/friedhof/graves.ts';
import type { ImportDetail } from '../../src/shared/friedhof/imports.ts';
import { reset, testApp } from '../helpers.ts';
import { addExampleGraves, addPerson, addRegister, draftBurial, EXAMPLE_DAY, friedhofOrg, type Register } from './fixtures.ts';

/** Design §3.8: planned burials, reservations with an end, former numbers, the print of one grave, last weekly mail, equal names in a list. */
const ctx = await testApp();
afterAll(() => ctx.close());
const { db } = ctx;
let o: Awaited<ReturnType<typeof friedhofOrg>>;
let r: Register;
let ex: Awaited<ReturnType<typeof addExampleGraves>>;
beforeEach(async () => {
  await reset(db);
  o = await friedhofOrg(ctx);
  r = await addRegister(db, o.organizationId);
  ex = await addExampleGraves(db, r);
});
type Who = Parameters<typeof o.as>[0];
const list = async (query: string, who: Who = 'staff') => ((await o.as(who).get(`/graves?${query}`)).body as { items: GraveRow[] }).items;
const patch = (id: string, body: object) => o.as('staff').patch(`/graves/${id}`, body);
const due = async (today: string) => (await deadlinesOf(db, o.organizationId, { today, kinds: ['register', 'reserved'] })).map((d) => [d.kind, d.grave.number, d.due, d.overdue]);

describe('a planned burial', () => {
  it('takes a free grave off the list of free ones, with its earliest day and without a name', async () => {
    const free = ex.graves['C/01/01'];
    expect((await list('state=free')).map((g) => g.number)).toEqual(['C/01/01']);
    await draftBurial(db, r, free, { last_name: 'Geheim', buried_on: '2027-03-02' });
    await draftBurial(db, r, free, { last_name: 'Geheim', place_no: 2, buried_on: '2027-02-01' });
    expect(await list('state=free')).toEqual([]);
    const [row] = await list('q=C/01/01', 'ground');
    expect(row).toMatchObject({ status: { state: 'free' }, plannedBurial: { on: '2027-02-01' }, deceased: [] });
    expect(JSON.stringify(row)).not.toContain('Geheim');
    const [cemetery] = (await o.as('staff').get('/cemeteries')).body;
    expect([cemetery.graves, cemetery.states.free]).toEqual([8, undefined]);
  });

  it('is a deadline from its day on, until it is moved, registered or deleted', async () => {
    const id = await draftBurial(db, r, ex.graves['C/01/01'], { last_name: 'Geheim', buried_on: EXAMPLE_DAY });
    await draftBurial(db, r, ex.graves['A/01/01'], { buried_on: null });
    expect(await due('2026-12-27')).toEqual([]);
    expect(await due(EXAMPLE_DAY)).toEqual([['register', 'C/01/01', EXAMPLE_DAY, false]]);
    expect(await due('2026-12-29')).toEqual([['register', 'C/01/01', EXAMPLE_DAY, true]]);
    await db.updateTable('burial').set({ buried_on: '2027-01-15' }).where('id', '=', id).execute();
    expect(await due('2026-12-29')).toEqual([]);
  });
});

describe('a reservation', () => {
  it('needs its last day and names the missing field', async () => {
    const g = ex.graves['C/01/01'];
    expect(await patch(g, { reservedNote: 'Familie Geheim' })).toMatchObject({ status: 422, body: { type: expect.stringContaining('reservation-end'), errors: [{ field: 'reservedUntil' }] } });
    expect((await patch(g, { reservedUntil: '2026-12-28' })).body.errors).toMatchObject([{ field: 'reservedNote' }]);
    expect((await patch(g, { reservedNote: 'Familie Geheim', reservedUntil: EXAMPLE_DAY })).body).toMatchObject({ status: { state: 'reserved' }, reservedUntil: EXAMPLE_DAY });
    expect(await due('2026-12-27')).toEqual([]);
    expect(await due(EXAMPLE_DAY)).toEqual([['reserved', 'C/01/01', EXAMPLE_DAY, false]]);
    // Nobody decided: the grave stays reserved.
    expect((await list('state=free'))).toEqual([]);
    expect((await patch(g, { reservedNote: null })).body).toMatchObject({ status: { state: 'free' }, reservedUntil: null });
  });

  it('reaches overview and weekly mail with a due draft, both without a name; the settings then say when it went out', async () => {
    const sent: { text: string; html: string }[] = [];
    setMailer({ sendMail: async (m: { text: string; html: string }) => void sent.push(m) } as never);
    try {
      await patch(ex.graves['C/01/01'], { reservedNote: 'Familie Geheim', reservedUntil: '2020-05-31' });
      await draftBurial(db, r, ex.graves['A/01/01'], { last_name: 'Geheim', buried_on: '2020-03-10', died_on: '2020-03-01', cremated_on: null, announced_on: null, proof_shown_on: null });
      const rows = await o.as('staff').get('/deadlines');
      expect((rows.body.items as { kind: string }[]).map((d) => d.kind)).toEqual(expect.arrayContaining(['register', 'reserved']));
      expect(JSON.stringify(rows.body)).not.toContain('Geheim');
      expect((await o.as('owner').get('/friedhof/settings')).body.lastDigestAt).toBeNull();
      await sendDigests(db, new Date('2026-12-28T08:00:00Z'));
      expect(sent[0]!.text).toContain('C/01/01: Vormerkung verlängern oder freigeben, überfällig seit 31.05.2020');
      expect(sent[0]!.text).toContain('A/01/01: Beisetzung eintragen, überfällig seit 10.03.2020');
      for (const m of sent) expect(m.text + m.html).not.toContain('Geheim');
      expect((await o.as('owner').get('/friedhof/settings')).body.lastDigestAt).toMatch(/^\d{4}-/);
    } finally {
      setMailer(null);
    }
  });
});

it('finds a grave by its former number although another grave carries it now', async () => {
  const g = ex.graves['A/01/01'];
  await patch(g, { number: 'A/14' });
  await patch(ex.graves['C/01/01'], { number: 'A/01/01' });
  expect((await list('q=A/01/01')).map((x) => [x.number, x.formerNumbers])).toEqual([['A/01/01', ['C/01/01']], ['A/14', ['A/01/01']]]);
  await patch(g, { number: 'A/15' });
  await patch(g, { number: 'A/14' });
  expect(((await o.as('ground').get(`/graves/${g}`)).body as GraveDetail).formerNumbers).toEqual(['A/01/01', 'A/15']);
});

describe('the print of one grave', () => {
  const print = async (graveId: string, cookie = o.cookies.staff, cemetery = r.cemeteryId) => {
    const texts: string[] = [];
    const proto = PDFDocument.prototype as unknown as { text: (t: string, ...rest: unknown[]) => unknown };
    const real = proto.text;
    const spy = vi.spyOn(proto, 'text').mockImplementation(function (this: unknown, t: string, ...rest: unknown[]) {
      texts.push(t);
      return real.call(this, t, ...rest);
    });
    try {
      const res = await ctx.app.inject({ url: `/api/v1/cemeteries/${cemetery}/grave-directory.pdf?graveId=${graveId}`, headers: { cookie } });
      return { status: res.statusCode, text: texts.join('\n') };
    } finally {
      spy.mockRestore();
    }
  };

  it('holds this grave only, with the drawing in words', async () => {
    const { status, text } = await print(ex.graves['A/01/01']);
    expect(status).toBe(200);
    expect(text).toContain('Otto Beispiel');
    expect(text).toContain('Über der Linie: das Nutzungsrecht bis 14.05.2031. Unter der Linie: die Ruhezeit bis 15.05.2026. Geschützt bis 14.05.2031.');
    expect(text).not.toMatch(/Müster|Probe|A\/01\/02|C\/01\/01/);
    expect((await print(ex.graves['B/02/03'])).text).toContain('Bei diesem Grab fehlt eine Angabe. Es ist nicht frei.');
    expect((await print(ex.graves['C/01/01'])).status).toBe(200);
  });

  it('is refused to the ground staff, to another office and through another cemetery', async () => {
    const g = ex.graves['A/01/01'];
    expect((await print(g, o.cookies.ground)).status).toBe(403);
    const { org: { id } } = await db.transaction().execute(async (tx) => createOrganization(tx, { name: 'Andere Organisation', isDemo: false, hostname: null, admin: { email: 'fremd@example.org', name: 'Fremde Leitung', passwordHash: await hashPassword('ein-sehr-langes-passwort') } }));
    const login = await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: 'fremd@example.org', password: 'ein-sehr-langes-passwort' } });
    const foreign = String(login.headers['set-cookie']).split(';')[0]!;
    expect((await print(g, foreign)).status).toBe(404);
    expect((await print(g, foreign, (await addRegister(db, id)).cemeteryId)).status).toBe(404);
    const other = await addRegister(db, o.organizationId);
    expect((await print(g, o.cookies.staff, other.cemeteryId)).status).toBe(404);
  });
});

it('warns about an equal name with another address in the list and on record, merges nothing, and tells only who may see persons', async () => {
  await addPerson(db, o.organizationId, 'Neumann', 'Ida', { street: 'Alter Weg 1' });
  const csv = ['Grab;Grabart;Nutzungsberechtigt;Straße;PLZ Ort;Nutzungsrecht bis', 'N/1;Wahlgrab;Neumann, Ida;Neuer Weg 2;00000 Beispielhausen;31.12.2040', 'N/2;Wahlgrab;Neumann, Ida;Ringstr. 9;00000 Beispielhausen;31.12.2040', 'N/3;Wahlgrab;Einzig, Ute;Ringstr. 9;00000 Beispielhausen;31.12.2040'].join('\r\n');
  const up = await ctx.app.inject({ method: 'POST', url: `/api/v1/cemeteries/${r.cemeteryId}/imports?layout=graves`, headers: { cookie: o.cookies.staff, 'content-type': 'application/octet-stream', 'x-file-name': 'liste.csv' }, payload: csv });
  expect(up.statusCode, up.body).toBe(201);
  const run = up.json() as ImportDetail;
  const problems = async (cookie: string) => ((await ctx.app.inject({ url: `/api/v1/imports/${run.id}/rows`, headers: { cookie } })).json().items as { problems: { code: string; text: string; level: string }[] }[]).map((x) => x.problems.filter((p) => p.code.startsWith('holder_')).map((p) => [p.code, p.text]));
  const known = ['holder_known', 'Alter Weg 1, 00000 Beispielhausen'];
  expect(await problems(o.cookies.staff)).toEqual([[['holder_twice', '3'], known], [['holder_twice', '2'], known], []]);
  const { userWithRole } = await import('../helpers.ts');
  await o.as('owner').post('/roles', { name: 'Ohne Personen', permissions: { graves: 'read' }, restrictedFields: [] });
  const blind = await userWithRole(ctx.app, o.cookies.owner, 'Ohne Personen', 'ohne@example.org');
  expect(JSON.stringify(await problems(blind))).not.toContain('holder_known');
  const done = await o.as('staff').post(`/imports/${run.id}/commit`, { expected: run.expected, skipErrors: false });
  expect(done.status, JSON.stringify(done.body)).toBe(200);
  expect(await db.selectFrom('person').select('id').where('last_name', '=', 'Neumann').execute()).toHaveLength(3);
});

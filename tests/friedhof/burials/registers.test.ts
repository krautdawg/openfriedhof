import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import PDFDocument from 'pdfkit';
import { vi } from 'vitest';
import { BRAND } from '../../../src/shared/brand.ts';
import { reset, testApp } from '../../helpers.ts';
import { addExampleGraves, addRegister, draftBurial, friedhofOrg, type Register } from '../fixtures.ts';

/** Register, grave directory and confirmation on paper and as CSV. The words are read where they are written into the PDF. */
const ctx = await testApp();
afterAll(() => ctx.close());
const { db } = ctx;

let o: Awaited<ReturnType<typeof friedhofOrg>>;
let r: Register;
let id: string;
let graves: Awaited<ReturnType<typeof addExampleGraves>>['graves'];
beforeAll(async () => {
  await reset(db);
  o = await friedhofOrg(ctx);
  r = await addRegister(db, o.organizationId);
  const example = await addExampleGraves(db, r);
  ({ graves } = example);
  const staff = o.as('staff');
  id = await draftBurial(db, r, graves['A/01/01'], { last_name: '=HYPERLINK("x")', first_names: 'Nora; "Nori"', birth_date: '1940-02-03', client_person_id: example.holders.Probe });
  const { plan } = (await staff.get(`/burials/${id}`)).body;
  const done = await staff.post(`/burials/${id}/register`, { expected: plan.expected });
  if (done.status !== 200) throw new Error(JSON.stringify(done.body));
  await staff.post(`/burials/${id}/correct`, { reason: 'Schreibfehler', changes: { birthName: 'Früher', deathPlace: 'Musterstadt' } });
});

/** Everything written while a PDF is made. */
async function paper(url: string, who: 'staff' | 'reader' | 'owner' = 'staff') {
  const texts: string[] = [];
  const proto = PDFDocument.prototype as unknown as { text: (t: string, ...rest: unknown[]) => unknown };
  const real = proto.text;
  const spy = vi.spyOn(proto, 'text').mockImplementation(function (this: unknown, t: string, ...rest: unknown[]) {
    texts.push(t);
    return real.call(this, t, ...rest);
  });
  try {
    const res = await ctx.app.inject({ url: `/api/v1${url}`, headers: { cookie: o.cookies[who] } });
    expect([res.statusCode, res.headers['content-type']]).toEqual([200, 'application/pdf']);
    expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
  } finally {
    spy.mockRestore();
  }
  const all = texts.join('\n');
  expect(all).not.toContain(BRAND.name);
  expect(all).not.toMatch(/\b(Du|Dein|Deine)\b/);
  return all;
}
const csv = async (url: string, who: 'staff' | 'owner' = 'staff') => {
  const res = await ctx.app.inject({ url: `/api/v1${url}`, headers: { cookie: o.cookies[who] } });
  expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
  return res.body;
};

describe('burial register', () => {
  it('prints entries with their corrections, old ones by their words', async () => {
    const text = await paper(`/cemeteries/${r.cemeteryId}/register.pdf`);
    expect(text).toContain('=HYPERLINK("x")');
    expect(text).toContain('Geburtsname: leer → Früher; Sterbeort: Beispielhausen → Musterstadt. Grund: Schreibfehler');
    expect(text).toContain('03.02.1940');
    expect(text).toContain('1989');
    expect(text).toMatch(/Seite 1 von \d/);
  });

  it('says so when the period is empty', async () => {
    expect(await paper(`/cemeteries/${r.cemeteryId}/register.pdf?from=1900-01-01&to=1900-12-31`)).toContain('In diesem Zeitraum steht keine Beisetzung im Register.');
  });

  it('gives a spreadsheet no formula, and leaves out what is not recorded', async () => {
    const body = await csv(`/cemeteries/${r.cemeteryId}/register.csv`);
    expect(body).toContain(`"'=HYPERLINK(""x"")";"Nora; ""Nori"""`);
    const [head] = body.split('\r\n');
    expect(head).toContain('Geboren am');
    expect(head).not.toContain('Religion');
    expect(head).not.toContain('Infektionshinweis');
    expect(body).not.toMatch(/(^|;)=/m);
  });

  it('drops the birthday for a role that may not see it', async () => {
    const { body: role } = await o.as('owner').post('/roles', { name: 'Register ohne Geburtstag', permissions: { graves: 'write' }, restrictedFields: ['birth_date'] });
    const { userWithRole } = await import('../../helpers.ts');
    const cookie = await userWithRole(ctx.app, o.cookies.owner, role.name, 'ohne@example.org');
    const res = await ctx.app.inject({ url: `/api/v1/cemeteries/${r.cemeteryId}/register.csv`, headers: { cookie } });
    expect(res.body).not.toContain('Geboren am');
    expect(res.body).not.toContain('03.02.1940');
    // Nor does it get to see who holds a right.
    const directory = await ctx.app.inject({ url: `/api/v1/cemeteries/${r.cemeteryId}/grave-directory.csv`, headers: { cookie } });
    expect(directory.body).not.toMatch(/Berechtigt|Lindenweg|Jörg/);
  });
});

describe('grave directory', () => {
  it('names per grave who rests there, the right and its holder', async () => {
    const text = await paper(`/cemeteries/${r.cemeteryId}/grave-directory.pdf`);
    for (const part of ['A/01/01', 'Otto Beispiel', 'Erna Beispiel, Lindenweg 3, 00000 Beispielhausen', 'C/01/01', 'unbekannt', 'ohne eigenes Ende']) expect(text).toContain(part);
    const rows = (await csv(`/cemeteries/${r.cemeteryId}/grave-directory.csv`)).trim().split('\r\n');
    // Eight graves; one is empty, two hold two people.
    expect(rows).toHaveLength(1 + 10);
  });
});

describe('confirmation of interment', () => {
  it('says who was interred where and when, to the person who ordered it', async () => {
    const text = await paper(`/burials/${id}/confirmation.pdf`);
    expect(text).toContain('Bestätigung der Beisetzung');
    expect(text).toContain('Hanna Probe');
    expect(text).toContain('Grab: A/01/01, Stelle 1, Wahlgrab');
    expect(text).toContain('Eintrag im Register: 1');
    expect(await paper(`/burials/${id}/confirmation.pdf`, 'reader')).not.toContain('03.02.1940');
  });

  it('never tells the place in an anonymous grave, and refuses a draft', async () => {
    const { id: still } = await db.selectFrom('burial').select('id').where('grave_id', '=', graves['B/02/04']).executeTakeFirstOrThrow();
    const text = await paper(`/burials/${still}/confirmation.pdf`);
    expect(text).not.toContain('B/02/04');
    expect(text).toContain('Die genaue Lage teilen wir bei dieser Grabart nicht mit.');
    const draft = await draftBurial(db, r, graves['A/01/01'], { place_no: 2 });
    expect((await o.as('staff').get(`/burials/${draft}/confirmation.pdf`)).status).toBe(409);
  });
});

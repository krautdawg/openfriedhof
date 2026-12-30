import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { deadlinesOf } from '../../../src/server/friedhof/deadlines.ts';
import { sendDigests } from '../../../src/server/friedhof/digest.ts';
import { setMailer } from '../../../src/server/mail/transport.ts';
import { appUrlOf } from '../../../src/server/tenant.ts';
import { addMonthsKeepDay } from '../../../src/shared/dates.ts';
import { missingAnnouncements } from '../../../src/shared/friedhof/deadlines.ts';
import { reset, testApp } from '../../helpers.ts';
import { checkMail, type Mail } from '../../mail-check.ts';
import { addExampleGraves, addGrave, addPerson, addRegister, addRight, addTariff, EXAMPLE_DAY, friedhofOrg, type Register } from '../fixtures.ts';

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
const list = async (filter = {}, today = EXAMPLE_DAY) => (await deadlinesOf(db, o.organizationId, { today, ...filter })).map((d) => [d.kind, d.grave.number, d.due, d.overdue, d.action]);
const step = (grave: string, kind: 'letter' | 'sign' | 'public_notice', done_on: string) => db.insertInto('grave_step').values({ organization_id: o.organizationId, grave_id: grave, kind, done_on }).execute();

describe('deadlinesOf', () => {
  it('gives the list of the worked example, most urgent first', async () => {
    expect(await list()).toEqual([
      ['gap', 'A/01/02', '2026-12-28', false, 'extend'],
      ['announce', 'B/02/01', '2026-03-30', true, 'public_notice'],
      ['announce', 'A/01/04', '2026-10-11', true, 'announce'],
      ['announce', 'A/01/03', '2026-12-30', false, 'announce'],
      ['address', 'B/02/01', null, false, 'find_address'],
      ['unclear', 'B/02/03', null, false, 'complete'],
    ]);
  });

  it('shows an announcement sixty days ahead and drops it once the asked kind is recorded', async () => {
    const a = { graveIds: [ex.graves['A/01/03']], kinds: ['announce' as const] };
    expect(await list(a, '2026-10-30')).toEqual([]);
    expect(await list(a, '2026-10-31')).toHaveLength(1);
    await step(ex.graves['A/01/03'], 'letter', '2026-12-01');
    const [row] = await deadlinesOf(db, o.organizationId, { ...a, today: EXAMPLE_DAY });
    expect(row!.values).toMatchObject({ over: '2027-06-30', missing: 'sign,public_notice', by: 'public_or_sign' });
    await step(ex.graves['A/01/03'], 'sign', '2026-12-02');
    expect(await list(a)).toEqual([]);
  });

  it('names the first day of a clearing once announced, never as overdue', async () => {
    const b = { graveIds: [ex.graves['B/02/01']], kinds: ['announce' as const, 'clear' as const] };
    await step(ex.graves['B/02/01'], 'public_notice', EXAMPLE_DAY);
    expect(await list(b)).toEqual([['clear', 'B/02/01', '2027-06-29', false, 'clear']]);
    expect(await list(b, '2027-08-01')).toEqual([['clear', 'B/02/01', '2027-06-29', false, 'clear']]);
  });

  it('filters by kind, cemetery and day; what has no day stays', async () => {
    expect((await list({ until: '2026-12-28' })).map((d) => d[1])).toEqual(['A/01/02', 'B/02/01', 'A/01/04', 'B/02/01', 'B/02/03']);
    const other = await addRegister(db, o.organizationId);
    expect(await list({ cemeteryId: other.cemeteryId })).toEqual([]);
  });

  it('knows successors, claims, payments, checks and defects', async () => {
    const { items } = await addTariff(db, r);
    const own = { organization_id: o.organizationId, grave_id: ex.graves['A/01/01'] };
    await db.insertInto('holder_info').values({ person_id: ex.holders.Beispiel, organization_id: o.organizationId, died_on: '2026-02-28' }).execute();
    await db.insertInto('fee_line').values({ ...own, tariff_item_id: items.B1!, text: 'Beisetzung', arose_on: '2022-05-04', unit_cents: 15_000, amount_cents: 15_000 }).execute();
    // Private prices are never assessed.
    await db.insertInto('fee_line').values({ ...own, tariff_item_id: items.P1!, text: 'Grabpflege', arose_on: '2022-05-04', unit_cents: 5000, amount_cents: 5000 }).execute();
    const marker = (removed_on: string | null) => db.insertInto('marker').values({ ...own, description: 'Stein aus Granit', removed_on }).returning('id').executeTakeFirstOrThrow();
    await marker('2020-01-01');
    const m = await marker(null);
    const at = { graveIds: [ex.graves['A/01/01']] };
    expect(await list(at)).toEqual([
      ['check', 'A/01/01', '2026-12-28', false, 'check'],
      ['claim', 'A/01/01', '2026-12-31', false, 'notice'],
      ['successor', 'A/01/01', '2027-02-28', false, 'transfer'],
    ]);
    await db.insertInto('marker_check').values({ organization_id: o.organizationId, marker_id: m.id, checked_on: '2026-04-20', result: 'defect', fix_until: '2026-05-20', method: 'Druckprobe', tester: 'Ruth Probe', finding: 'kippt' }).execute();
    expect(await list({ ...at, kinds: ['check', 'defect'] })).toEqual([['defect', 'A/01/01', '2026-05-20', true, 'check'], ['check', 'A/01/01', '2027-04-20', false, 'check']]);
    expect(await list({ ...at, kinds: ['claim'], graveIds: [ex.graves['A/01/02']] })).toEqual([]);
  });

  it('shows a deadline about money or checks only to readers of that module, and no names to anyone', async () => {
    const { items } = await addTariff(db, r);
    await db.insertInto('fee_line').values({ organization_id: o.organizationId, grave_id: ex.graves['A/01/01'], tariff_item_id: items.B1!, text: 'Beisetzung', arose_on: '2026-05-04', unit_cents: 15_000, amount_cents: 15_000 }).execute();
    const kinds = async (who: 'owner' | 'reader' | 'ground') => {
      const res = await o.as(who).get('/deadlines');
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toMatch(/Beispiel|Müster|Probe|Muster|Fiktiv/);
      return (res.body.items as { kind: string }[]).map((d) => d.kind);
    };
    expect(await kinds('owner')).toContain('claim');
    expect(await kinds('reader')).not.toContain('claim');
    expect(await kinds('ground')).not.toContain('claim');
    expect((await o.as('reader').get('/deadlines?kind=claim')).body.items).toEqual([]);
  });
});

it('knows what each rule of announcement still lacks', () => {
  const lack = (by: Parameters<typeof missingAnnouncements>[0], ...done: ('letter' | 'sign' | 'public_notice')[]) => missingAnnouncements(by, new Set(done)).join(',');
  expect(lack('any')).toBe('letter,sign,public_notice');
  expect(lack('any', 'letter')).toBe('');
  expect(lack('public_or_sign', 'letter')).toBe('sign,public_notice');
  expect(lack('public_and_sign', 'sign')).toBe('public_notice');
  expect(lack('letter_and_sign', 'letter')).toBe('sign');
  expect(lack('letter_and_sign', 'sign')).toBe('letter');
  expect(lack('letter_and_sign', 'public_notice')).toBe('sign');
  expect(lack('letter_and_sign', 'public_notice', 'sign')).toBe('');
});

describe('weekly mail', () => {
  let sent: Mail[];
  let failing: boolean;
  beforeEach(() => {
    sent = [];
    failing = false;
    setMailer({ sendMail: async (m: Mail) => { if (failing) throw new Error('down'); sent.push(m); } } as never);
  });
  afterAll(() => setMailer(null));
  // 2026-12-28 is a Monday; Berlin is one hour ahead of UTC.
  const at = (time: string) => sendDigests(db, new Date(`2026-12-${time}:00Z`));

  it('goes out on Monday from seven, once a week, to everyone who may edit graves, without names', async () => {
    await db.updateTable('app_user').set({ ui_language: 'en' }).where('email', '=', (await db.selectFrom('app_user').select('email').where('id', '=', o.users.staff).executeTakeFirstOrThrow()).email).execute();
    await at('28T05:59');
    await at('29T08:00');
    expect(sent).toEqual([]);
    await at('28T06:00');
    await at('28T07:00');
    const users = await db.selectFrom('app_user').select(['id', 'email']).execute();
    const mail = (id: string) => sent.filter((m) => m.to === users.find((u) => u.id === id)!.email);
    expect(sent).toHaveLength(2);
    const [de] = mail(o.users.owner);
    const [en] = mail(o.users.staff);
    const base = appUrlOf(await db.selectFrom('organization').selectAll().executeTakeFirstOrThrow());
    checkMail(de!, 'de', base);
    checkMail(en!, 'en', base);
    expect(de!.subject).toBe('An 4 Gräbern steht etwas an');
    expect(de!.text).toContain('A/01/02: Nutzungsrecht endet vor der Ruhezeit\nB/02/01: Ende ankündigen, überfällig seit 30.03.2026\n');
    expect(de!.text).toContain('A/01/03: Ende ankündigen, bis 30.12.2026');
    expect(en!.text).toContain('A/01/03: Announce the end, by 30 December 2026');
    for (const m of sent) expect(m.text + m.html).not.toMatch(/Beispiel|Müster|Probe,|Muster,|Fiktiv|Otto|Hanna/);
    await sendDigests(db, new Date('2027-01-04T08:00:00Z'));
    expect(sent).toHaveLength(4);
  });

  it('stays away when nothing is due or the office switched it off, and tries again when the mail server was down', async () => {
    failing = true;
    await at('28T08:00');
    failing = false;
    await db.insertInto('friedhof_settings').values({ organization_id: o.organizationId, digest_mail: false }).execute();
    await at('28T09:00');
    expect(sent).toEqual([]);
    await db.updateTable('friedhof_settings').set({ digest_mail: true }).execute();
    await at('28T10:00');
    expect(sent).toHaveLength(2);

    await reset(db);
    o = await friedhofOrg(ctx);
    r = await addRegister(db, o.organizationId);
    await addRight(db, r, await addGrave(db, r, 'Z/1', 'wahl'), { holder_person_id: await addPerson(db, o.organizationId, 'Beispiel', 'Erna'), ends_on: addMonthsKeepDay(EXAMPLE_DAY, 120) });
    sent = [];
    await at('28T10:00');
    expect(sent).toEqual([]);
  });

  it('names ten graves and counts the rest', async () => {
    for (let i = 0; i < 9; i++) await addRight(db, r, await addGrave(db, r, `Z/${i}`, 'wahl'), { ends_on: '2027-01-10' });
    await at('28T10:00');
    expect(sent[0]!.subject).toBe('An 13 Gräbern steht etwas an');
    expect(sent[0]!.text).toContain('\nund 3 weitere Gräber\n');
  });
});

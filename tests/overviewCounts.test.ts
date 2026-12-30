import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { addGrave, addRegister, addTariff } from './friedhof/fixtures.ts';
import { client, reset, setupOrganization, testApp, userWithRole } from './helpers.ts';

const ctx = await testApp();
afterAll(() => ctx.close());
beforeEach(() => reset(ctx.db));

describe('GET /overview/counts', () => {
  it('counts waiting work, set-up gaps and only this organisation', async () => {
    const { cookie } = await setupOrganization(ctx.app);
    const admin = client(ctx.app, { cookie });
    let c = (await admin.get('/overview/counts')).body;
    expect(c).toEqual({ persons: 0, myTasks: 0, openTasks: 0, deadlines: 0, openClaims: 0, setup: { mfa: true, orgDetails: false, users: false, regime: false, rules: false, cemetery: false, graves: false } });

    const org = await ctx.db.selectFrom('organization').select('id').executeTakeFirstOrThrow();
    const r = await addRegister(ctx.db, org.id);
    const grave = await addGrave(ctx.db, r, 'A/1', 'wahl');
    const { items } = await addTariff(ctx.db, r);
    const line = { organization_id: org.id, grave_id: grave, tariff_item_id: items.B1!, text: 'Beisetzung einer Urne', arose_on: '2026-03-10', unit_cents: 15_000, amount_cents: 15_000 };
    await ctx.db.insertInto('fee_line').values([line, { ...line, dropped_on: '2026-04-01', drop_reason: 'Doppelt erfasst' }]).execute();
    await admin.patch('/friedhof/settings', { regime: 'dsg_ekd' });

    await admin.patch('/organization', { street: 'Lindenweg 1', postalCode: '14542', city: 'Werder', email: 'info@example.org' });
    await admin.post('/persons', { lastName: 'Hoffmann', firstName: 'Clara' });
    const gone = (await admin.post('/persons', { lastName: 'Archiv' })).body;
    await admin.post(`/persons/${gone.id}/archive`, {});
    await admin.post('/tasks', { title: 'Schlüssel abholen', assigneeUserId: (await admin.get('/auth/me')).body.id });
    await admin.post('/tasks', { title: 'Offen für alle' });

    // Another organisation's rows must not count here.
    const other = await sql<{ id: string }>`insert into organization (name) values ('Andere Organisation') returning id`.execute(ctx.db);
    await sql`insert into person (organization_id, last_name) values (${other.rows[0]!.id}, 'Fremd')`.execute(ctx.db);

    c = (await admin.get('/overview/counts')).body;
    expect(c).toMatchObject({ persons: 1, myTasks: 1, openTasks: 2, openClaims: 1 });
    expect(c.setup).toEqual({ mfa: true, orgDetails: true, users: false, regime: true, rules: true, cemetery: true, graves: true });
  });

  it('gives a user without settings or person rights null for those counts', async () => {
    const { cookie } = await setupOrganization(ctx.app);
    const admin = client(ctx.app, { cookie });
    await admin.post('/roles', { name: 'Nur Aufgaben', permissions: { persons: 'none' } });
    const helper = client(ctx.app, { cookie: await userWithRole(ctx.app, cookie, 'Nur Aufgaben', 'helfer@example.org') });
    const r = await helper.get('/overview/counts');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ persons: null, myTasks: 0, deadlines: null, openClaims: null, setup: { mfa: false, users: null, regime: null, rules: null, cemetery: null, graves: null } });
  });
});

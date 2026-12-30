import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../src/server/config.ts';
import { DEMO_LOGIN, DEMO_STAFF_LOGIN } from '../src/server/demo/login.ts';
import { seedDemo, wipe } from '../src/server/demo/seed.ts';
import { migrate } from '../src/server/migrate.ts';
import { GRAVE_STATES } from '../src/shared/friedhof/status.ts';
import { testDbUrl } from './global-setup.ts';
import { client, reset, setupOrganization, testApp } from './helpers.ts';

const ctx = await testApp();
afterAll(() => ctx.close());
beforeEach(() => reset(ctx.db));

describe('demo mode', () => {
  it('loads the demo organisation, refuses a second load without reset, and never touches real data', async () => {
    await seedDemo(ctx.db);
    expect((await ctx.db.selectFrom('organization').select('is_demo').executeTakeFirstOrThrow()).is_demo).toBe(true);
    await expect(seedDemo(ctx.db)).rejects.toThrow(/schon geladen/);
    const { graves } = await seedDemo(ctx.db, { reset: true });
    expect(graves).toBe(35);
    expect(await ctx.db.selectFrom('grave').select('id').execute()).toHaveLength(35);
    // Both public accounts sign in after a reset: an admin and a normal user.
    for (const [login, role] of [[DEMO_LOGIN, 'Leitung'], [DEMO_STAFF_LOGIN, 'Friedhofsverwaltung']] as const) {
      const me = await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: login });
      expect(me.statusCode, me.body).toBe(200);
      expect(me.json().roles).toEqual([role]);
    }

    await reset(ctx.db);
    await setupOrganization(ctx.app);
    await expect(seedDemo(ctx.db, { reset: true })).rejects.toThrow(/echte Daten/);
  }, 120_000);

  it('shows all ten states and every kind of work on the day of the reset', async () => {
    await seedDemo(ctx.db);
    const cookie = String((await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: DEMO_LOGIN })).headers['set-cookie']).split(';')[0]!;
    const get = async (url: string) => (await ctx.app.inject({ url: `/api/v1${url}`, headers: { cookie } })).json();
    const states = (await get('/cemeteries'))[0].states as Record<string, number>;
    expect(GRAVE_STATES.filter((s) => !states[s])).toEqual([]);
    const kinds = new Set(((await get('/deadlines')).items as { kind: string }[]).map((d) => d.kind));
    for (const k of ['gap', 'register', 'announce', 'clear', 'unclear', 'address', 'successor', 'claim', 'payment', 'check', 'defect']) expect(kinds, k).toContain(k);
    // The urn draft lacks nothing: a visitor can enter it in the register.
    const urn = ((await get('/burials?status=draft')).items as { id: string; name: string }[]).find((b) => b.name.includes('Frieda'))!;
    expect((await get(`/burials/${urn.id}`)).plan.checks.filter((c: { result: string }) => c.result === 'missing')).toEqual([]);
    expect(((await get('/imports')) as { status: string }[]).map((r) => r.status).sort()).toEqual(['committed', 'preview']);
    expect((await get('/friedhof/settings')).agentsEnabledAt).not.toBeNull();
    expect(await ctx.db.selectFrom('person').select('id').where('postal_code', 'is not', null).where('postal_code', '!=', '00000').execute()).toEqual([]);
  }, 120_000);

  it('locks account and upload routes in the public demo', async () => {
    const cookie = (await setupOrganization(ctx.app)).cookie;
    const admin = client(ctx.app, { cookie });
    config.demoMode = true;
    try {
      expect((await admin.post('/api-tokens', { name: 'x', roleId: '01a00000-0000-7000-8000-000000000000' })).status).toBe(403);
      expect((await admin.post('/users', { name: 'X', email: 'x@example.org', grants: [] })).status).toBe(403);
      // The demo password is public: nobody may change it for everyone else.
      expect((await admin.post('/auth/password', { currentPassword: 'x', newPassword: 'ein-ganz-neues-passwort' })).status).toBe(403);
      expect((await admin.get('/users')).status).toBe(200);
      // Every byte upload is locked, whatever its route (Codex review of #11).
      const raw = (url: string) => ctx.app.inject({ method: 'POST', url: `/api/v1${url}`, headers: { cookie, 'content-type': 'application/octet-stream', 'x-file-name': 'a.pdf' }, payload: 'x' });
      expect((await raw('/files')).statusCode).toBe(403);
      // Percent-encoded paths route to the same handler and must hit the same lock.
      expect((await ctx.app.inject({ method: 'POST', url: '/api/v1/%75sers', headers: { cookie }, payload: { name: 'X', email: 'x@example.org', grants: [] } })).statusCode).toBe(403);
      // Nobody but the demo seed may run setup on a demo instance.
      await reset(ctx.db);
      expect((await ctx.app.inject({ method: 'POST', url: '/api/v1/setup', payload: { organizationName: 'Fremd', name: 'X Y', email: 'x@example.org', password: 'ein-langes-passwort' } })).statusCode).toBe(403);
    } finally {
      config.demoMode = false;
    }
  });

  it('keeps the shared accounts open for everyone: no factor, no signing others out, no lockout', async () => {
    const admin = client(ctx.app, { cookie: (await setupOrganization(ctx.app)).cookie });
    config.demoMode = true;
    try {
      for (const url of ['/auth/totp/setup', '/auth/totp/enable', '/auth/passkeys/register/options', '/auth/passkeys/register/verify', '/auth/sessions/revoke-others']) expect((await admin.post(url, {})).body.type, url).toMatch(/demo/);
      const { email } = await ctx.db.selectFrom('app_user').select('email').executeTakeFirstOrThrow();
      for (let i = 0; i < 7; i++) await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login', remoteAddress: `198.51.100.${i + 1}`, payload: { email, password: 'falsch-geraten' } });
      for (let i = 0; i < 6; i++) await admin.post('/auth/step-up/password', { password: 'falsch-geraten' });
      expect(await ctx.db.selectFrom('app_user').select(['failed_logins', 'locked_until']).execute()).toEqual([{ failed_logins: 0, locked_until: null }]);
      expect((await admin.get('/auth/me')).status).toBe(200);
    } finally {
      config.demoMode = false;
    }
  });

  it('tells the web app about the demo (both accounts, reset interval) only in demo mode', async () => {
    const off = (await ctx.app.inject({ url: '/api/v1/config' })).json();
    expect(off).toMatchObject({ demo: false, demoLogins: null, demoResetHours: null, language: 'de', languages: ['de', 'en'] });
    config.demoMode = true;
    try {
      const on = (await ctx.app.inject({ url: '/api/v1/config' })).json();
      expect(on.demo).toBe(true);
      expect(on.demoLogins.map((l: { role: string }) => l.role)).toEqual(['Leitung', 'Friedhofsverwaltung']);
      expect(on.demoResetHours).toBe(config.demoResetHours);
    } finally {
      config.demoMode = false;
    }
  });

  it('keeps the migration ledger when wiping', async () => {
    await wipe(ctx.db);
    await expect(migrate(testDbUrl, () => {})).resolves.not.toThrow();
  });

  it('validates the reset interval and keeps the last reset across restarts', async () => {
    const { demoResetHours } = await import('../src/server/config.ts');
    expect(demoResetHours(undefined)).toBe(24);
    expect(demoResetHours('0')).toBe(0);
    expect(() => demoResetHours('24h')).toThrow(/ganze Zahl/);
    expect(() => demoResetHours('1000')).toThrow();
    const { markDemoReset, resetDemoIfDue } = await import('../src/server/demo/reset.ts');
    await markDemoReset(ctx.db);
    expect(await resetDemoIfDue(ctx.db, 24)).toBe(false);
    expect(await resetDemoIfDue(ctx.db, 0)).toBe(false);
  });
});

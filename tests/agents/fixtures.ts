import { AGENT_WRITES } from '../../src/server/policy.ts';
import { client, setupOrganization, userWithRole, type testApp } from '../helpers.ts';

type Ctx = Awaited<ReturnType<typeof testApp>>;
export type Who = 'owner' | 'staff' | 'reader';

/**
 * Lets agents write through these chassis routes for one test file. The product allows only drafts of its own
 * (AGENT_WRITES); the chassis tests of the tokens still need a write to prove idempotency, limits and the audit entry.
 */
export const allowAgentWrites = (...operationIds: string[]) => void (AGENT_WRITES as string[]).push(...operationIds);

/**
 * An organisation with one account per built-in role: Leitung (owner), Friedhofsverwaltung (staff), Lesezugriff (reader).
 * Agent access is on unless `agents` says otherwise; a new organisation has it off.
 */
export async function agentOrg(ctx: Ctx, opts: { agents?: boolean } = {}) {
  const { cookie: owner, me } = await setupOrganization(ctx.app);
  if (opts.agents !== false) await enableAgents(ctx);
  const cookies: Record<Who, string> = {
    owner,
    staff: await userWithRole(ctx.app, owner, 'Friedhofsverwaltung', 'staff@example.org'),
    reader: await userWithRole(ctx.app, owner, 'Lesezugriff', 'reader@example.org'),
  };
  const userId = async (email: string) => (await ctx.db.selectFrom('app_user').select('id').where('email', '=', email).executeTakeFirstOrThrow()).id;
  const users: Record<Who, string> = { owner: me.id as string, staff: await userId('staff@example.org'), reader: await userId('reader@example.org') };
  return { cookies, users, as: (who: Who) => client(ctx.app, { cookie: cookies[who] }) };
}

/** Switches agents and API keys on for every organisation of the test database. */
export async function enableAgents(ctx: Pick<Ctx, 'db'>) {
  await ctx.db.insertInto('friedhof_settings').columns(['organization_id', 'agents_enabled_at']).expression((eb) => eb.selectFrom('organization').select((e) => ['id', e.val(new Date()).as('at')])).onConflict((oc) => oc.column('organization_id').doUpdateSet({ agents_enabled_at: new Date() })).execute();
}

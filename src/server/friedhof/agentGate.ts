import type { FastifyRequest } from 'fastify';
import type { Db } from '../db.ts';
import { Problem } from '../http/problem.ts';
import { AGENT_WRITES, requirePerson, type Actor } from '../policy.ts';

/** An agent's personal token or an organisation's API key: not the person at the keyboard. */
export const isAgent = (actor: Actor) => actor.kind === 'token' || actor.via === 'token';

export const agentsEnabled = async (db: Db, organizationId: string) =>
  !!(await db.selectFrom('friedhof_settings').select('organization_id').where('organization_id', '=', organizationId).where('agents_enabled_at', 'is not', null).executeTakeFirst());

/** Routes without data of graves or persons: sign-in, tokens, health; the organisation's own data only to read. */
const NEUTRAL = /^\/api\/v1\/(auth|public|language|health|config|setup|personal-tokens|oauth|operator|unsubscribe|openapi\.json)(\/|$)/;

/**
 * Runs before every API route (app.ts), so no route can forget it: agents and API keys reach graves and persons only while
 * the switch is on, and write only what AGENT_WRITES lists, chassis routes included (specs/friedhof-agents).
 */
export async function guardAgents(db: Db, req: FastifyRequest) {
  const actor = req.actor;
  const url = req.routeOptions.url;
  const reads = ['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  if (!actor || !url || !isAgent(actor) || NEUTRAL.test(url) || (reads && url === '/api/v1/organization')) return;
  if (!(await agentsEnabled(db, actor.organizationId))) {
    throw new Problem(403, 'agents-disabled', 'Der Zugriff für Agenten ist ausgeschaltet.', 'Die Leitung kann ihn unter Einstellungen → Agenten einschalten.');
  }
  const operationId = (req.routeOptions.schema as { operationId?: string } | undefined)?.operationId;
  if (!reads && !AGENT_WRITES.includes(operationId ?? '')) requirePerson(actor);
}

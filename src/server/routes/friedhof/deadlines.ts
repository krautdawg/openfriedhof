import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { deadlineList, deadlineQuery } from '../../../shared/friedhof/deadlines.ts';
import { requireActor } from '../../auth/session.ts';
import { visibleDeadlines } from '../../friedhof/access.ts';
import { deadlinesOf } from '../../friedhof/deadlines.ts';
import { requirePermission } from '../../policy.ts';

/** Deadlines, computed on every read (design.md §2, lane l3). */
const tags = ['graves'];

export const deadlinesRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  app.get('/deadlines', { schema: { tags, summary: 'Was als Nächstes zu tun ist', querystring: deadlineQuery, response: { 200: deadlineList } } }, async (req) => {
    const actor = requireActor(req);
    requirePermission(actor, 'graves', 'read');
    const { kind, cemeteryId, until } = req.query;
    return { items: await deadlinesOf(db, actor.organizationId, { kinds: visibleDeadlines(actor).filter((k) => !kind || k === kind), cemeteryId, until }) };
  });
};

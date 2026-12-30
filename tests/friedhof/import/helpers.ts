import type { testApp } from '../../helpers.ts';
import type { friedhofOrg } from '../fixtures.ts';
import type { ImportDetail } from '../../../src/shared/friedhof/imports.ts';

type Ctx = Awaited<ReturnType<typeof testApp>>;
type Org = Awaited<ReturnType<typeof friedhofOrg>>;

/** Sends a file the way the web app does. */
export async function upload(ctx: Ctx, o: Org, cemeteryId: string, name: string, bytes: Buffer | string, query: { layout: 'graves' | 'burials'; sheet?: string }, who: keyof Org['cookies'] = 'owner') {
  const res = await ctx.app.inject({
    method: 'POST', url: `/api/v1/cemeteries/${cemeteryId}/imports?${new URLSearchParams(query)}`,
    headers: { cookie: o.cookies[who], 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name) }, payload: Buffer.from(bytes as string),
  });
  return { status: res.statusCode, body: res.json() as ImportDetail & { type?: string; detail?: string } };
}
export const csv = (...lines: string[]) => lines.join('\r\n');

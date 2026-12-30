import { appendFileSync } from 'node:fs';
import { afterAll, expect, it } from 'vitest';
import { testApp } from '../../helpers.ts';
import { addRegister, friedhofOrg } from '../fixtures.ts';
import { upload } from './helpers.ts';

/**
 * The largest list that is allowed: 20,000 graves with holder, right and one burial each (design §4). The undo needs
 * the indexes of migration 1004: without them every deleted row searches whole tables (measured 97 to 255 s, with them 5 s).
 * See the times with LARGE_TIMES=/path/to/file.
 */
const ctx = await testApp();
afterAll(() => ctx.close());

it('reads and takes over 20,000 rows within 30 seconds, and takes them back as fast', { timeout: 600_000 }, async () => {
  const o = await friedhofOrg(ctx);
  const r = await addRegister(ctx.db, o.organizationId);
  const lines = Array.from({ length: 20_000 }, (_, i) => `A/${Math.floor(i / 500)}/${i};Wahlgrab;1;Probe ${i}, Hanna;Dorfstr. ${i};00000;Beispielhausen;30.06.2031;Probe, Karl ${i};02.07.2012;Sarg;Feld ${Math.floor(i / 500)}`);
  const text = ['Grab;Grabart;Stellen;Nutzungsber.;Straße;PLZ;Ort;Nutzung bis;1. Verstorbener;beigesetzt 1;Art 1;Feld', ...lines].join('\n');
  const times: Record<string, number> = {};
  const timed = async <T>(name: string, work: () => Promise<T>) => {
    const at = performance.now();
    const result = await work();
    times[name] = Math.round(performance.now() - at);
    return result;
  };
  const up = await timed('upload and preview', () => upload(ctx, o, r.cemeteryId, 'gross.csv', text, { layout: 'graves' }));
  expect(up.body.counts).toMatchObject({ rows: 20_000, errors: 0, graves: 20_000, burials: 20_000, rights: 20_000 });
  await timed('one page of rows', () => o.as('owner').get(`/imports/${up.body.id}/rows?cursor=10000`));
  const done = await timed('commit', () => o.as('owner').post(`/imports/${up.body.id}/commit`, { expected: up.body.expected }));
  expect(done.status, JSON.stringify(done.body)).toBe(200);
  const undone = await timed('undo', () => o.as('owner').post(`/imports/${up.body.id}/undo`, {}));
  expect(undone.status, JSON.stringify(undone.body)).toBe(200);
  expect(await ctx.db.selectFrom('grave').select('id').executeTakeFirst()).toBeUndefined();
  if (process.env.LARGE_TIMES) appendFileSync(process.env.LARGE_TIMES, `${JSON.stringify(times)}\n`);
  for (const [name, ms] of Object.entries(times)) expect(ms, name).toBeLessThan(30_000);
});

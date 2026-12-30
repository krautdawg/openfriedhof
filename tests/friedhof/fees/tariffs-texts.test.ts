import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEXT_KEYS } from '../../../src/shared/friedhof/common.ts';
import type { TariffDetail } from '../../../src/shared/friedhof/notices.ts';
import { EXAMPLES, fillText, isExample, unknownPlaceholders } from '../../../src/shared/friedhof/texts.ts';
import { testApp } from '../../helpers.ts';
import { addRegister, friedhofOrg, type Register } from '../fixtures.ts';
import { exampleClaim } from './example.ts';

const ctx = await testApp();
afterAll(() => ctx.close());
let o: Awaited<ReturnType<typeof friedhofOrg>>;
let r: Register;
beforeAll(async () => {
  o = await friedhofOrg(ctx);
  r = await addRegister(ctx.db, o.organizationId);
});

const tariff = (over: object = {}) => ({ statuteId: r.statuteId, name: 'Beispieltarif', legalBasis: 'Beispielgebührensatzung vom 01.01.2020', validFrom: '2020-01-01', ...over });
const item = (over: object = {}) => ({ code: 'V1', name: 'Verlängerung', purpose: 'extension', unit: 'place_year', cents: 3000, ...over });

describe('tariffs', () => {
  it('copies a version with its items; the copy is independent', async () => {
    const owner = o.as('owner');
    const first = await owner.post('/tariffs', tariff());
    expect(first.status).toBe(201);
    const made = await owner.post(`/tariffs/${first.body.id}/items`, item({ graveTypeId: r.types.wahl }));
    expect(made.status).toBe(201);
    const next = await owner.post('/tariffs', tariff({ name: 'Neuer Tarif', validFrom: '2027-01-01', copyOf: first.body.id }));
    const copy = next.body as TariffDetail;
    expect(copy.items).toMatchObject([{ code: 'V1', cents: 3000, graveTypeId: r.types.wahl, used: false }]);
    expect(copy.items[0]!.id).not.toBe(made.body.id);
    expect((await owner.patch(`/tariff-items/${copy.items[0]!.id}`, { cents: 3500 })).body.cents).toBe(3500);
    expect((await owner.get(`/tariffs/${first.body.id}`)).body.items[0].cents).toBe(3000);
    // One version per statute and day.
    expect((await owner.post('/tariffs', tariff())).status).toBe(409);
    await ctx.db.deleteFrom('tariff_item').execute();
    await ctx.db.deleteFrom('tariff').execute();
  });

  it('locks items and start date once a claim used them; the name stays open', async () => {
    const { item: used } = await exampleClaim(ctx.db, r, 'L/01');
    const owner = o.as('owner');
    const t = ((await owner.get('/tariffs')).body as { id: string; used: boolean }[]).find((x) => x.used)!;
    for (const res of [await owner.patch(`/tariff-items/${used}`, { cents: 1 }), await owner.del(`/tariff-items/${used}`), await owner.patch(`/tariffs/${t.id}`, { validFrom: '2021-01-01' })]) {
      expect(res.status).toBe(409);
      expect(res.body.type).toContain('tariff-in-use');
    }
    expect((await owner.patch(`/tariffs/${t.id}`, { name: 'Anderer Name' })).body.name).toBe('Anderer Name');
    const free = (await owner.get(`/tariffs/${t.id}`)).body.items.find((i: { used: boolean }) => !i.used);
    expect((await owner.del(`/tariff-items/${free.id}`)).status).toBe(204);
  });

  it('refuses grave types and copies of another statute, and roles without the right', async () => {
    const other = await addRegister(ctx.db, o.organizationId);
    const owner = o.as('owner');
    const mine = await owner.post('/tariffs', tariff({ validFrom: '2022-01-01' }));
    expect((await owner.post(`/tariffs/${mine.body.id}/items`, item({ graveTypeId: other.types.wahl }))).status).toBe(422);
    expect((await owner.post('/tariffs', tariff({ statuteId: other.statuteId, copyOf: mine.body.id }))).status).toBe(422);
    expect((await o.as('staff').post('/tariffs', tariff({ validFrom: '2023-01-01' }))).status).toBe(403);
    expect((await o.as('ground').get('/tariffs')).status).toBe(403);
  });
});

describe('texts', () => {
  it('ships examples that cannot be adopted and use only known placeholders', () => {
    for (const key of TEXT_KEYS) {
      expect(EXAMPLES[key]).toMatch(/^Beispiel/);
      expect(isExample(EXAMPLES[key])).toBe(true);
      expect(unknownPlaceholders(key, EXAMPLES[key])).toEqual([]);
    }
    expect(isExample('Bis [Tag] melden.')).toBe(true);
    // Filled once: a value with braces is not read as a placeholder.
    expect(fillText('{name} {ende} {x}', { name: '{ende}', ende: '1' })).toBe('{ende} 1 {x}');
  });

  it('counts only after adoption, and a change takes the adoption back', async () => {
    const owner = o.as('owner');
    const get = async () => ((await o.as('reader').get('/text-templates')).body as { key: string; body: string; adoptedAt: string | null }[]).find((t) => t.key === 'remedy')!;
    expect(await get()).toMatchObject({ body: EXAMPLES.remedy, adoptedAt: null });
    expect((await owner.post('/text-templates/remedy/adopt')).status).toBe(422);
    expect((await owner.put('/text-templates/remedy', { body: 'Beispiel: noch nicht fertig' })).status).toBe(200);
    expect((await owner.post('/text-templates/remedy/adopt')).body.type).toContain('text-is-example');
    expect((await owner.put('/text-templates/remedy', { body: 'Eigener Text für {name}' })).body.type).toContain('unknown-placeholder');
    expect((await owner.put('/text-templates/remedy', { body: 'Eigener Text von {traeger}' })).body.adoptedAt).toBeNull();
    expect((await owner.post('/text-templates/remedy/adopt')).body.adoptedAt).not.toBeNull();
    expect((await get()).adoptedAt).not.toBeNull();
    await owner.put('/text-templates/remedy', { body: 'Eigener Text, neu' });
    expect((await get()).adoptedAt).toBeNull();
    expect((await o.as('staff').put('/text-templates/remedy', { body: 'Eigener Text' })).status).toBe(403);
  });
});

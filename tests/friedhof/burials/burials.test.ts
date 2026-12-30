import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, todayIn } from '../../../src/shared/dates.ts';
import type { Burial } from '../../../src/shared/friedhof/burials.ts';
import { reset, testApp } from '../../helpers.ts';
import { addExampleGraves, addGrave, addOldBurial, addPerson, addRegister, addRight, addTariff, agentTokens, draftBurial, friedhofOrg, setAgents, type ExampleGrave, type Register } from '../fixtures.ts';

/** Burials through the API: draft, register, correction, move (design §3.4, spec burial-register). */
const ctx = await testApp();
afterAll(() => ctx.close());
const { db } = ctx;
const today = todayIn('Europe/Berlin');

let o: Awaited<ReturnType<typeof friedhofOrg>>;
let staff: ReturnType<typeof o.as>;
let r: Register;
let graves: Record<ExampleGrave, string>;
let holders: Awaited<ReturnType<typeof addExampleGraves>>['holders'];
let tariff: Awaited<ReturnType<typeof addTariff>>;
beforeEach(async () => {
  await reset(db);
  o = await friedhofOrg(ctx);
  staff = o.as('staff');
  r = await addRegister(db, o.organizationId);
  ({ graves, holders } = await addExampleGraves(db, r));
  tariff = await addTariff(db, r);
});

/** The urn of the worked example, 10 March 2026. */
const URN = { kind: 'urn', placeNo: 1, lastName: 'Neu', firstNames: 'Nora', birthDate: '1940-02-03', birthPlace: 'Beispielhausen', diedOn: '2026-02-25', deathPlace: 'Beispielhausen', crematedOn: '2026-03-01', buriedOn: '2026-03-10', announcedOn: '2026-02-27', proofKind: 'registered', proofShownOn: '2026-02-27', proofSeenBy: 'Ruth Probe', registryNumber: 'S 1/2026' } as const;
const get = async (id: string) => (await staff.get(`/burials/${id}`)).body as Burial;
const draft = async (graveId: string, over: object = {}) => {
  const res = await staff.post('/burials', { cemeteryId: r.cemeteryId, ...URN, graveId, ...over });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Burial;
};
const register = async (id: string, over: object = {}, as = staff) => as.post(`/burials/${id}/register`, { expected: (await get(id)).plan!.expected, ...over });
const type = (res: { body: { type?: string } }) => String(res.body.type).split('/').at(-1);
const registered = async (graveId: string, over: object = {}, input: object = {}) => {
  const res = await register((await draft(graveId, over)).id, input);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.burial as Burial;
};

describe('draft', () => {
  it('starts with the checklist of the statute and shows its plan', async () => {
    const b = await draft(graves['A/01/01']);
    expect(b).toMatchObject({ status: 'draft', name: 'Nora Neu', grave: { number: 'A/01/01' }, registerNo: null, viaAgent: false, checklist: [{ text: 'Grab öffnen', doneOn: null }, { text: 'Bestatter bestätigt', doneOn: null }] });
    expect(b.plan).toMatchObject({ rest: { until: '2046-03-10' }, right: { action: 'extend', newEnd: '2046-05-14' } });
    const done = await staff.put(`/burials/${b.id}/checklist`, { items: [{ text: 'Grab öffnen', doneOn: today }] });
    expect(done.body.checklist).toEqual([{ text: 'Grab öffnen', doneOn: today }]);
  });

  it('refuses a stale version, foreign ids, and fields the operator does not record', async () => {
    const b = await draft(graves['A/01/01']);
    const stale = await ctx.app.inject({ method: 'PATCH', url: `/api/v1/burials/${b.id}`, headers: { cookie: o.cookies.staff, 'if-match': '"0"' }, payload: { lastName: 'X' } });
    expect(stale.statusCode).toBe(412);
    const id = '00000000-0000-4000-8000-000000000001';
    for (const body of [{ graveId: id }, { holderPersonId: id }, { clientPersonId: id }]) expect((await staff.patch(`/burials/${b.id}`, body)).status).toBe(404);
    // A grave of another cemetery of the same operator does not fit either.
    const other = await addRegister(db, o.organizationId);
    expect((await staff.patch(`/burials/${b.id}`, { graveId: await addGrave(db, other, 'X/1', 'wahl') })).status).toBe(404);
    expect(type(await staff.patch(`/burials/${b.id}`, { religion: 'evangelisch' }))).toBe('religion-off');
    expect(type(await staff.patch(`/burials/${b.id}`, { infectious: true }))).toBe('infectious-off');
    expect(b.hidden).toEqual(expect.arrayContaining(['religion', 'infectious']));
    await o.as('owner').patch('/friedhof/settings', { religionEnabled: true });
    await db.updateTable('statute').set({ land: 'BY' }).where('id', '=', r.statuteId).execute();
    expect((await staff.patch(`/burials/${b.id}`, { religion: 'evangelisch', infectious: true })).body).toMatchObject({ religion: 'evangelisch', infectious: true, hidden: [] });
    expect((await o.as('reader').get(`/burials/${b.id}`)).body).toMatchObject({ religion: null, infectious: null, birthDate: null, note: null });
  });

  it('is marked when an agent wrote it, and can be deleted; an entry cannot', async () => {
    const b = await draft(graves['A/01/01']);
    await setAgents(db, o.organizationId, true);
    const { agent } = await agentTokens(o);
    const res = await ctx.app.inject({ method: 'PATCH', url: `/api/v1/burials/${b.id}`, headers: { authorization: `Bearer ${agent}`, 'if-match': '*' }, payload: { firstNames: 'Nele' } });
    expect(res.json()).toMatchObject({ viaAgent: true, firstNames: 'Nele' });
    expect((await staff.del(`/burials/${b.id}`)).status).toBe(204);
    const entry = await registered(graves['A/01/01']);
    expect(type(await staff.del(`/burials/${entry.id}`))).toBe('register-fixed');
    expect(type(await staff.patch(`/burials/${entry.id}`, { lastName: 'X' }))).toBe('register-fixed');
  });

  it('lists drafts first, pages without gaps and finds names and graves', async () => {
    await draft(graves['A/01/01'], { buriedOn: null });
    await registered(graves['A/01/01'], { lastName: 'Suchmich' });
    const all = (await staff.get('/burials?limit=200')).body.items as { id: string; status: string; buriedOn: string | null }[];
    expect(all[0]).toMatchObject({ status: 'draft' });
    expect(all.at(-1)!.buriedOn).toBeNull();
    const paged: string[] = [];
    for (let cursor: string | null = ''; cursor !== null;) {
      const page: { items: { id: string }[]; nextCursor: string | null } = (await staff.get(`/burials?limit=3${cursor && `&cursor=${cursor}`}`)).body;
      paged.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor;
    }
    expect(paged).toEqual(all.map((i) => i.id));
    expect((await staff.get('/burials?q=suchm')).body.items).toHaveLength(1);
    expect((await staff.get('/burials?q=b%2F02%2F03')).body.items).toHaveLength(2);
    expect((await staff.get('/burials?cursor=2026-99-99_x')).status).toBe(400);
  });
});

describe('register', () => {
  it('enters burial, longer right and claims of the worked example in one step', async () => {
    const b = await draft(graves['A/01/01']);
    const res = await register(b.id);
    expect(res.body).toMatchObject({ claims: 2, burial: { status: 'registered', registerNo: '1', restYears: 20, restUntil: '2046-03-10', plan: null } });
    expect(await db.selectFrom('usage_right').select('ends_on').where('id', '=', res.body.rightId).executeTakeFirstOrThrow()).toEqual({ ends_on: '2046-05-14' });
    const events = await db.selectFrom('usage_right_event').selectAll().where('right_id', '=', res.body.rightId).orderBy('id').execute();
    expect(events.at(-1)).toMatchObject({ kind: 'extended', old_ends_on: '2031-05-14', new_ends_on: '2046-05-14', burial_id: b.id, calculation: { months: 180 } });
    const claims = await db.selectFrom('fee_line').select(['amount_cents', 'places', 'months', 'arose_on', 'right_event_id', 'burial_id']).orderBy('amount_cents', 'desc').execute();
    expect(claims[0]).toEqual({ amount_cents: 90_000, places: 2, months: 180, arose_on: '2026-03-10', right_event_id: events.at(-1)!.id, burial_id: b.id });
    expect(claims[1]).toMatchObject({ amount_cents: 15_000, right_event_id: null });
    const actions = (await db.selectFrom('audit_event').select('action').execute()).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['burial.registered', 'right.extended', 'fee_line.created']));
  });

  it('refuses a plan that changed since: another tariff', async () => {
    const b = await draft(graves['A/01/01']);
    await db.updateTable('tariff_item').set({ cents: 3500 }).where('id', '=', tariff.items.V1!).execute();
    const res = await staff.post(`/burials/${b.id}/register`, { expected: b.plan!.expected });
    expect([res.status, type(res)]).toEqual([409, 'calculation-changed']);
    expect(res.body.plan.lines[0].amountCents).toBe(105_000);
    expect((await get(b.id)).status).toBe('draft');
    expect(await db.selectFrom('fee_line').select('id').execute()).toEqual([]);
  });

  it('gives the last place to one of two people', async () => {
    const grave = await addGrave(db, r, 'N/1', 'reihe');
    const coffin = { kind: 'coffin', crematedOn: null, diedOn: '2026-03-03', announcedOn: '2026-03-04', proofShownOn: '2026-03-04' };
    const [a, b] = [await draft(grave, coffin), await draft(grave, { ...coffin, lastName: 'Zweit' })];
    // Read one after the other, sent together: both know of the other draft and of a free place.
    const plans = [(await get(a.id)).plan!.expected, (await get(b.id)).plan!.expected];
    const res = await Promise.all([a, b].map((x, i) => staff.post(`/burials/${x.id}/register`, { expected: plans[i] })));
    expect(res.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(type(res.find((x) => x.status === 409)!)).toMatch(/^(calculation-changed|place-occupied)$/);
    const loser = res[0]!.status === 409 ? a : b;
    expect(type(await register(loser.id, { withoutDecision: true }))).toBe('place-occupied');
    await staff.patch(`/burials/${loser.id}`, { exceptions: [{ check: 'place_occupied', authority: 'Gesundheitsamt Beispielhausen', decidedOn: '2026-03-08', reference: 'G 12' }] });
    expect((await register(loser.id)).status).toBe(200);
  });

  it('numbers without gaps: running from the paper register, or yearly', async () => {
    const other = await addRegister(db, o.organizationId, { cemetery: { register_first: 412 } });
    const grave = await addGrave(db, other, 'G/1', 'gemein');
    const enter = async (over: object = {}) => {
      const id = await draftBurial(db, other, grave, over);
      const refused = await staff.post(`/burials/${id}/register`, { expected: 'a'.repeat(64) });
      expect(refused.status).toBe(409);
      return (await register(id)).body.burial.registerNo as string;
    };
    expect([await enter(), await enter()]).toEqual(['412', '413']);
    await db.updateTable('cemetery').set({ register_yearly: true }).where('id', '=', r.cemeteryId).execute();
    const no = async (over: object) => (await registered(graves['B/02/04'], over)).registerNo;
    const before = { diedOn: '2025-02-25', crematedOn: '2025-03-01', buriedOn: '2025-03-10', announcedOn: '2025-02-27' };
    expect([await no({}), await no({}), await no(before)]).toEqual(['2026/1', '2026/2', '2025/1']);
  });

  it('keeps a planned burial a draft, and one without the proof', async () => {
    const planned = await register((await draft(graves['A/01/01'], { buriedOn: addDays(today, 7) })).id);
    expect([planned.status, type(planned)]).toEqual([422, 'future-day']);
    const bare = await register((await draft(graves['A/01/01'], { proofSeenBy: null })).id);
    expect([bare.status, type(bare), bare.body.checks]).toEqual([422, 'burial-incomplete', ['proof']]);
    await db.updateTable('statute').set({ confirmed_at: null }).where('id', '=', r.statuteId).execute();
    expect(type(await register((await draft(graves['A/01/01'])).id))).toBe('rules-open');
    // An uncertain day of death: the words are enough.
    await db.updateTable('statute').set({ confirmed_at: new Date() }).where('id', '=', r.statuteId).execute();
    expect((await registered(graves['A/01/01'], { diedOn: null, diedText: 'Ende Februar 2026' })).diedText).toBe('Ende Februar 2026');
  });

  it('asks for a decision after a binding deadline, or the express note that there is none', async () => {
    const late = { kind: 'coffin', crematedOn: null, holderPersonId: holders.Probe, establishedAt: '2026-02-26T08:00:00+01:00', buriedOn: '2026-03-10' };
    const b = await draft(graves['C/01/01'], late);
    const refused = await register(b.id);
    expect([refused.status, type(refused), refused.body.checks]).toEqual([409, 'decision-needed', ['latest_day']]);
    expect((await register(b.id, { withoutDecision: true })).body.burial.exceptions).toEqual([{ check: 'latest_day', authority: null, decidedOn: null, reference: null, note: null, withoutDecision: true }]);
    const second = await registered(graves['C/01/01'], { ...late, placeNo: 2, exceptions: [{ check: 'latest_day', authority: 'Ordnungsamt', decidedOn: '2026-03-08', reference: 'B 7' }] });
    expect(second.exceptions).toMatchObject([{ authority: 'Ordnungsamt', reference: 'B 7' }]);
  });

  it('passes the right to the daughter, then extends it', async () => {
    const daughter = await addPerson(db, o.organizationId, 'Beispiel', 'Tina');
    const res = await register((await draft(graves['A/01/01'], { lastName: 'Beispiel', firstNames: 'Erna', holderPersonId: daughter })).id);
    const events = await db.selectFrom('usage_right_event').select(['kind', 'new_holder_id', 'new_ends_on']).where('right_id', '=', res.body.rightId).orderBy('id').execute();
    expect(events.slice(1)).toEqual([{ kind: 'transferred', new_holder_id: daughter, new_ends_on: '2031-05-14' }, { kind: 'extended', new_holder_id: daughter, new_ends_on: '2046-05-14' }]);
  });

  it('begins a first right with its holder, and names who looks after a Reihengrab', async () => {
    expect((await register((await draft(graves['C/01/01'])).id)).body.checks).toEqual(['holder']);
    const first = await register((await draft(graves['C/01/01'], { holderPersonId: holders.Probe })).id);
    expect(await db.selectFrom('usage_right').select(['starts_on', 'ends_on', 'holder_person_id']).where('id', '=', first.body.rightId).executeTakeFirstOrThrow()).toEqual({ starts_on: '2026-03-10', ends_on: '2056-03-09', holder_person_id: holders.Probe });
    const row = await register((await draft(await addGrave(db, r, 'N/2', 'reihe'), { kind: 'coffin', crematedOn: null, diedOn: '2026-03-03', proofShownOn: '2026-03-04', holderPersonId: holders.Muster })).id);
    expect(await db.selectFrom('usage_right').select(['ends_on', 'holder_person_id']).where('id', '=', row.body.rightId).executeTakeFirstOrThrow()).toEqual({ ends_on: null, holder_person_id: holders.Muster });
    // No coffin fee in the tariff: the claim stays open without an amount, so nobody forgets it.
    expect(row.body.claims).toBe(1);
    expect(await db.selectFrom('fee_line').select(['purpose', 'amount_cents']).where('burial_id', '=', row.body.burial.id).execute()).toEqual([{ purpose: 'burial', amount_cents: null }]);
  });

  it('confirms the occupancy on request, and counts the rest from an earlier burial elsewhere', async () => {
    const grave = await addGrave(db, r, 'U/1', 'gemein', { occupancy_known: false });
    const b = await registered(grave, { firstBuriedOn: '2016-04-01', diedOn: '2016-03-01', crematedOn: '2016-03-10', buriedOn: '2026-03-10' }, { occupancyConfirmed: true });
    expect(b).toMatchObject({ restUntil: '2036-04-01', firstBuriedOn: '2016-04-01' });
    expect(await db.selectFrom('grave').select('occupancy_known').where('id', '=', grave).executeTakeFirstOrThrow()).toEqual({ occupancy_known: true });
  });
});

describe('days that cannot be', () => {
  const errors = (res: { body: { errors?: { field: string }[] } }) => (res.body.errors ?? []).map((e) => e.field);
  it('are refused in a draft, by field; a planned burial is fine', async () => {
    const save = (over: object) => staff.post('/burials', { cemeteryId: r.cemeteryId, ...URN, graveId: graves['A/01/01'], ...over });
    for (const [over, field] of [
      [{ deathAt: '2026-02-20T10:00:00+01:00' }, 'deathAt'], [{ establishedAt: '2026-03-20T10:00:00+01:00' }, 'buriedOn'], [{ establishedAt: '2026-02-24T10:00:00+01:00' }, 'establishedAt'],
      [{ crematedOn: '2026-02-20' }, 'crematedOn'], [{ announcedOn: '2062-02-27' }, 'announcedOn'], [{ proofShownOn: '2062-02-27' }, 'proofShownOn'], [{ proofShownOn: '2026-02-20' }, 'proofShownOn'], [{ birthDate: '2026-03-01' }, 'diedOn'],
    ] as const) {
      const res = await save(over);
      expect([res.status, type(res), errors(res)], JSON.stringify(over)).toEqual([422, 'burial-dates', [field]]);
    }
    // Shortly before midnight in UTC is already the next day here: the clock of the place counts.
    expect((await save({ deathAt: '2026-02-24T23:30:00Z' })).status).toBe(201);
    expect((await save({ buriedOn: addDays(today, 5) })).status).toBe(201);
    // A change may not bring it in either, whichever of the two days it touches.
    const b = await draft(graves['A/01/01'], { deathAt: '2026-02-25T10:00:00+01:00' });
    expect(errors(await staff.patch(`/burials/${b.id}`, { diedOn: '2026-02-24' }))).toEqual(['deathAt']);
  });
  it('stop the entry of a draft that was saved with them, and a correction', async () => {
    const b = await draft(graves['A/01/01']);
    await db.updateTable('burial').set({ announced_on: '2062-02-27' }).where('id', '=', b.id).execute();
    expect(errors(await register(b.id))).toEqual(['announcedOn']);
    const done = await registered(graves['A/01/01'], { placeNo: 2 });
    expect(errors(await staff.post(`/burials/${done.id}/correct`, { reason: 'Verschrieben', changes: { crematedOn: '2026-02-20' } }))).toEqual(['crematedOn']);
  });
});

describe('correction', () => {
  it('asks for the years when age or grave type mean another rest period', async () => {
    const own = { organization_id: o.organizationId, statute_id: r.statuteId };
    await db.insertInto('rest_rule').values([{ ...own, kind: 'urn', age_below: 6, years: 10, source: '§ 9 Abs. 2 Beispiel' }, { ...own, kind: 'urn', grave_type_id: r.types.urnenwahl, years: 15, source: '§ 9 Abs. 3 Beispiel' }]).execute();
    const b = await registered(graves['A/01/01']);
    const correct = (changes: object) => staff.post(`/burials/${b.id}/correct`, { reason: 'Falsch abgeschrieben', changes });
    expect(type(await correct({ birthDate: '2022-02-03' }))).toBe('rest-needed');
    expect((await correct({ birthDate: '1941-02-03' })).status).toBe(200);
    expect((await correct({ birthDate: '2022-02-03', restYears: 10 })).body).toMatchObject({ restYears: 10, restUntil: '2036-03-10' });
    const other = await addGrave(db, r, 'N/1', 'urnenwahl');
    expect(type(await correct({ graveId: other, birthDate: '1940-02-03' }))).toBe('rest-needed');
  });

  it('names what an entry leaves behind at the wrong grave, and drops the open fees only when told', async () => {
    const [wrong, right] = [await addGrave(db, r, 'N/1', 'wahl'), await addGrave(db, r, 'N/2', 'gemein')];
    const b = await registered(wrong, { holderPersonId: holders.Beispiel, holderConsentOn: '2026-03-01' });
    const correct = (more: object) => staff.post(`/burials/${b.id}/correct`, { reason: 'Am falschen Grab eingetragen', changes: { graveId: right }, ...more });
    const open = () => db.selectFrom('fee_line').select(['id', 'grave_id']).where('burial_id', '=', b.id).where('dropped_on', 'is', null).execute();
    const before = await open();
    expect(before.length).toBeGreaterThan(0);
    const asked = await correct({});
    expect([asked.status, type(asked)]).toEqual([409, 'grave-left-behind']);
    expect(asked.body.left).toMatchObject({ graveId: wrong, right: [{ kind: 'granted' }] });
    expect(asked.body.left.claims.map((c: { id: string; open: boolean }) => [c.id, c.open])).toEqual(before.map((c) => [c.id, true]));
    expect((await get(b.id)).grave!.id).toBe(wrong);
    expect((await correct({ openClaims: 'drop' })).body.grave.id).toBe(right);
    expect(await open()).toEqual([]);
    expect((await db.selectFrom('fee_line').select('drop_reason').where('burial_id', '=', b.id).execute()).every((l) => l.drop_reason)).toBe(true);
    // The right at the wrong grave stays until someone corrects it there.
    expect(await db.selectFrom('usage_right').select('closed_on').where('grave_id', '=', wrong).execute()).toEqual([{ closed_on: null }]);
  });

  it('shows both spellings with reason and person, without fields the reader lacks', async () => {
    const b = await registered(graves['A/01/01']);
    const res = await staff.post(`/burials/${b.id}/correct`, { reason: 'Schreibfehler', changes: { lastName: 'Neumann', birthDate: '1940-03-02' } });
    expect(res.body).toMatchObject({ lastName: 'Neumann', registerNo: '1', corrections: [{ reason: 'Schreibfehler', createdBy: 'Friedhofsverwaltung Test', changed: { lastName: ['Neu', 'Neumann'], birthDate: ['1940-02-03', '1940-03-02'] } }] });
    expect((await o.as('reader').get(`/burials/${b.id}`)).body.corrections[0].changed).toEqual({ lastName: ['Neu', 'Neumann'] });
    expect(type(await staff.post(`/burials/${b.id}/correct`, { reason: 'Noch einmal', changes: { lastName: 'Neumann' } }))).toBe('nothing-changed');
    const other = await draft(graves['A/01/01']);
    expect(type(await staff.post(`/burials/${other.id}/correct`, { reason: 'Zu früh', changes: { lastName: 'X' } }))).toBe('not-registered');
  });

  it('moves the end of the rest with the day, but never past the right', async () => {
    const b = await registered(graves['A/01/01']);
    const correct = (changes: object) => staff.post(`/burials/${b.id}/correct`, { reason: 'Falscher Tag', changes });
    expect((await correct({ buriedOn: '2026-03-11' })).body).toMatchObject({ buriedOn: '2026-03-11', restUntil: '2046-03-11' });
    const past = await correct({ restYears: 25 });
    expect([past.status, type(past)]).toEqual([409, 'right-before-rest']);
    expect(await get(b.id)).toMatchObject({ restYears: 20, restUntil: '2046-03-11' });
    expect(type(await correct({ kind: 'coffin' }))).toBe('rest-needed');
    expect(type(await correct({ buriedOn: addDays(today, 1) }))).toBe('future-day');
  });

  it('fills an imported entry whose date was unknown', async () => {
    const { id } = await db.selectFrom('burial').select('id').where('grave_id', '=', graves['B/02/03']).where('first_names', '=', 'Martha').executeTakeFirstOrThrow();
    const res = await staff.post(`/burials/${id}/correct`, { reason: 'Karte gefunden', changes: { buriedOn: '1991-04-05', restYears: 25 } });
    expect(res.body).toMatchObject({ origin: 'import', registerNo: null, restUntil: '2016-04-05' });
  });
});

describe('move', () => {
  const removal = { removedOn: '2026-05-04', authority: 'Ordnungsamt Beispielhausen', reference: 'U 3/2026', decidedOn: '2026-04-20' };

  it('keeps the old entry and its rest period, in a new grave with its own number', async () => {
    const b = await registered(graves['A/01/01']);
    const target = await addGrave(db, r, 'Z/1', 'wahl');
    const to = { ...removal, graveId: target, placeNo: 1 };
    expect(type(await staff.post(`/burials/${b.id}/move`, to))).toBe('right-before-rest');
    await addRight(db, r, target, { holder_person_id: holders.Probe, ends_on: '2050-01-01' });
    const res = await staff.post(`/burials/${b.id}/move`, to);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.from).toMatchObject({ registerNo: '1', removedOn: '2026-05-04', removedTo: expect.stringContaining('Grab Z/1, Stelle 1'), removalReference: 'U 3/2026', restUntil: '2046-03-10' });
    expect(res.body.to).toMatchObject({ registerNo: '2', buriedOn: '2026-05-04', firstBuriedOn: '2026-03-10', restUntil: '2046-03-10', restYears: 20, movedFromId: b.id, name: 'Nora Neu' });
    expect(type(await staff.post(`/burials/${b.id}/move`, to))).toBe('already-moved');
    // A wrong day found later moves the end in both entries.
    await staff.post(`/burials/${b.id}/correct`, { reason: 'Falscher Tag', changes: { buriedOn: '2026-03-12' } });
    expect((await get(res.body.to.id)).restUntil).toBe('2046-03-12');
  });

  it('takes someone out of the cemetery', async () => {
    const b = await registered(graves['A/01/01']);
    const res = await staff.post(`/burials/${b.id}/move`, { ...removal, destination: 'Friedhof Musterstadt' });
    expect(res.body).toMatchObject({ from: { removedTo: 'Friedhof Musterstadt' }, to: null });
    expect(type(await staff.post(`/burials/${b.id}/move`, { ...removal, destination: 'Anderswo' }))).toBe('already-moved');
  });

  it('moves old entries too: a rest that is over stays over, an unknown one unknown', async () => {
    const target = await addGrave(db, r, 'Z/2', 'gemein');
    const over = await addOldBurial(db, r, graves['A/01/03'], { last_name: 'Alt', kind: 'urn', buried_on: '1995-06-01', rest_years: 20, rest_until: '2015-06-01' });
    expect((await staff.post(`/burials/${over}/move`, { ...removal, graveId: target, placeNo: 1 })).body.to).toMatchObject({ restUntil: '2015-06-01', firstBuriedOn: '1995-06-01' });
    const unknown = await addOldBurial(db, r, graves['A/01/03'], { last_name: 'Alt', kind: 'urn', buried_text: '1989' });
    expect((await staff.post(`/burials/${unknown}/move`, { ...removal, graveId: target, placeNo: 1 })).body.to).toMatchObject({ restUntil: null, firstBuriedOn: null });
    const kindless = await addOldBurial(db, r, graves['A/01/03'], { last_name: 'Alt', buried_text: '1989' });
    expect(type(await staff.post(`/burials/${kindless}/move`, { ...removal, graveId: target, placeNo: 1 }))).toBe('kind-unknown');
    expect(type(await staff.post(`/burials/${kindless}/move`, { ...removal, decidedOn: '2026-05-05', destination: 'Anderswo' }))).toBe('move-days');
  });
});

describe('restricted entries', () => {
  it('show no name to anyone but the management', async () => {
    const b = await registered(graves['A/01/01'], { lastName: 'Geheimname', clientPersonId: holders.Probe });
    await staff.post(`/burials/${b.id}/correct`, { reason: 'Geheimname war falsch', changes: { firstNames: 'Geheim' } });
    await db.updateTable('burial').set({ restricted_at: new Date() }).where('id', '=', b.id).execute();
    for (const url of [`/burials/${b.id}`, '/burials', '/burials?q=geheimname', `/cemeteries/${r.cemeteryId}/register.csv`, `/cemeteries/${r.cemeteryId}/grave-directory.csv`]) {
      expect(JSON.stringify((await staff.get(url)).body), url).not.toContain('Geheim');
    }
    expect((await staff.get('/burials?q=geheimname')).body.items).toEqual([]);
    expect((await staff.get(`/burials/${b.id}/confirmation.pdf`)).status).toBe(403);
    expect((await staff.post(`/burials/${b.id}/correct`, { reason: 'Versuch', changes: { lastName: 'X' } })).status).toBe(403);
    expect((await o.as('owner').get(`/burials/${b.id}`)).body.name).toBe('Geheim Geheimname');
  });
});

import { readFileSync } from 'node:fs';
import { sql, type Insertable } from 'kysely';
import type { Db, PersonTable } from '../../src/server/db.ts';
import type { BurialTable, CemeteryTable, GraveTable, GraveTypeTable, RestRuleTable, StatuteTable, TariffItemTable, UsageRightTable } from '../../src/server/friedhof/tables.ts';
import type { RightEventKind } from '../../src/shared/friedhof/common.ts';
import type { testApp } from '../helpers.ts';

/**
 * Data for the tests of every lane. It writes rows directly, never through the routes of another lane, and goes through
 * all triggers of the database. All people, places, statutes and fees are invented.
 */
type Ctx = Awaited<ReturnType<typeof testApp>>;

/** The day of the worked example (design §8). Pass it where a function takes `today`; the database uses the real day. */
export const EXAMPLE_DAY = '2026-12-28';

/** One organisation with Leitung (`owner`), Friedhofsverwaltung (`staff`), Lesezugriff (`reader`) and Friedhofsarbeit (`ground`), agent access off. */
export async function friedhofOrg(ctx: Ctx) {
  // Loaded here, not above: the e2e specs use this file too, and vitest cannot run inside Playwright.
  const { agentOrg } = await import('../agents/fixtures.ts');
  const { client, userWithRole } = await import('../helpers.ts');
  const o = await agentOrg(ctx, { agents: false });
  const ground = await userWithRole(ctx.app, o.cookies.owner, 'Friedhofsarbeit', 'ground@example.org');
  const { organization_id: organizationId } = await ctx.db.selectFrom('app_user').select('organization_id').where('id', '=', o.users.owner).executeTakeFirstOrThrow();
  const cookies = { ...o.cookies, ground };
  return { ...o, cookies, organizationId, as: (who: keyof typeof cookies) => client(ctx.app, { cookie: cookies[who] }) };
}

export async function setAgents(db: Db, organizationId: string, on: boolean) {
  const agents_enabled_at = on ? new Date() : null;
  await db.insertInto('friedhof_settings').values({ organization_id: organizationId, agents_enabled_at }).onConflict((oc) => oc.column('organization_id').doUpdateSet({ agents_enabled_at })).execute();
}

/** A personal token of the owner (acts as this person's agent) and an API key with the role Leitung, both with all rights. */
export async function agentTokens(o: Awaited<ReturnType<typeof friedhofOrg>>) {
  const pat = await o.as('owner').post('/personal-tokens', { name: 'Testagent', access: 'write', expiresInDays: 30 });
  if (pat.status !== 201) throw new Error(JSON.stringify(pat.body));
  const role = ((await o.as('owner').get('/roles')).body as { id: string; name: string }[]).find((r) => r.name === 'Leitung')!;
  const key = await o.as('owner').post('/api-tokens', { name: 'Testschlüssel', roleId: role.id });
  if (key.status !== 201) throw new Error(JSON.stringify(key.body));
  return { agent: pat.body.token as string, apiKey: key.body.token as string };
}

/** The rules of the worked example; confirmed. `sources` stays empty: nothing here is law. */
export const EXAMPLE_STATUTE = {
  land: 'BB', rest_end_rule: 'same_day', extension_end: 'full_years', extension_round: 'half_year', extension_min_years: 1, extension_max_years: 30,
  notice_months: 6, announce_by: 'public_or_sign', clearing_months: 3, successor_months: 12, restrict_months: 6,
  wait_hours: 48, wait_from: 'death', latest_value: 10, latest_unit: 'days', latest_from: 'established', latest_kind: 'binding',
  fee_arises_on: 'burial', payment_days: 30, assess_years: 4, collect_years: 5, notice_keep_years: 10, checklist: ['Grab öffnen', 'Bestatter bestätigt'],
} as const satisfies Partial<Insertable<StatuteTable>>;

const id = async (q: { returning: (c: 'id') => { executeTakeFirstOrThrow: () => Promise<{ id: string }> } }) => (await q.returning('id').executeTakeFirstOrThrow()).id;

export interface Register { organizationId: string; statuteId: string; cemeteryId: string; types: { wahl: string; urnenwahl: string; reihe: string; gemein: string } }

/** A cemetery with a confirmed statute, four grave types and the rest periods 25 (coffin) and 20 years (urn). */
export async function addRegister(db: Db, organizationId: string, over: { statute?: Partial<Insertable<StatuteTable>>; cemetery?: Partial<Insertable<CemeteryTable>> } = {}): Promise<Register> {
  const name = `Beispielsatzung ${Math.random().toString(36).slice(2, 7)}`;
  const statuteId = await id(db.insertInto('statute').values({ organization_id: organizationId, name, ...EXAMPLE_STATUTE, checklist: [...EXAMPLE_STATUTE.checklist], confirmed_at: new Date(), ...over.statute }) as never);
  const own = { organization_id: organizationId, statute_id: statuteId };
  const type = (name: string, o: Partial<Insertable<GraveTypeTable>>) => id(db.insertInto('grave_type').values({ ...own, name, has_right: true, extendable: true, right_years: 30, coffins_per_place: 1, urns_per_place: 2, ...o }) as never);
  const types = {
    wahl: await type('Wahlgrab', { places: 2 }),
    urnenwahl: await type('Urnenwahlgrab', { places: 2, coffins_per_place: 0, right_years: 20 }),
    reihe: await type('Reihengrab', { has_right: false, extendable: false, right_years: null, urns_per_place: 0 }),
    gemein: await type('Gemeinschaft', { has_right: false, extendable: false, right_years: null, coffins_per_place: 0, urns_per_place: 100, anonymous: true }),
  };
  await addRestRule(db, own, { kind: 'coffin', years: 25 });
  await addRestRule(db, own, { kind: 'urn', years: 20 });
  const cemeteryId = await id(db.insertInto('cemetery').values({ ...own, name: `Friedhof ${name.slice(-5)}`, postal_code: '00000', city: 'Beispielhausen', ...over.cemetery }) as never);
  return { organizationId, statuteId, cemeteryId, types };
}
export const addRestRule = (db: Db, own: { organization_id: string; statute_id: string }, r: Partial<Insertable<RestRuleTable>> & { kind: 'coffin' | 'urn'; years: number }) => id(db.insertInto('rest_rule').values({ ...own, source: '§ 9 der Beispielsatzung', ...r }) as never);

export const addPerson = (db: Db, organizationId: string, last_name: string, first_name: string, over: Partial<Insertable<PersonTable>> = {}) =>
  id(db.insertInto('person').values({ organization_id: organizationId, first_name, last_name, street: 'Lindenweg 3', postal_code: '00000', city: 'Beispielhausen', ...over } as Insertable<PersonTable>) as never);

export const addGrave = (db: Db, r: Register, number: string, type: keyof Register['types'], over: Partial<Insertable<GraveTable>> = {}) =>
  id(db.insertInto('grave').values({ organization_id: r.organizationId, cemetery_id: r.cemeteryId, statute_id: r.statuteId, number, grave_type_id: r.types[type], places: 1, occupancy_known: true, ...over }) as never);

/** A right of use together with its first history line, as the database wants it. */
export async function addRight(db: Db, r: Register, graveId: string, over: Partial<Insertable<UsageRightTable>> & { kind?: RightEventKind } = {}): Promise<string> {
  const { kind = 'taken_over', ...row } = over;
  const write = async (tx: Db) => {
    const right = await tx.insertInto('usage_right').values({ organization_id: r.organizationId, grave_id: graveId, ...row }).returningAll().executeTakeFirstOrThrow();
    await tx.insertInto('usage_right_event').values({ organization_id: r.organizationId, right_id: right.id, kind, happened_on: right.starts_on ?? '2020-01-01', new_ends_on: right.ends_on, new_holder_id: right.holder_person_id }).execute();
    return right.id;
  };
  return db.isTransaction ? write(db) : db.transaction().execute(write);
}

/** An old burial taken over from a list: registered, without a number of the app. */
export const addOldBurial = (db: Db, r: Register, graveId: string, b: Partial<Insertable<BurialTable>> & { last_name: string }) =>
  id(db.insertInto('burial').values({ organization_id: r.organizationId, cemetery_id: r.cemeteryId, grave_id: graveId, status: 'registered', origin: 'import', ...b }) as never);

/** A complete draft of a burial; the day is `days` before the real today, so it can be registered. */
export async function draftBurial(db: Db, r: Register, graveId: string, over: Partial<Insertable<BurialTable>> = {}) {
  const day = async (back: number) => (await sql<{ d: string }>`select fh_today(${r.organizationId}::uuid) - ${back}::int as d`.execute(db)).rows[0]!.d;
  const buried_on = over.buried_on ?? (await day(1));
  return id(db.insertInto('burial').values({
    organization_id: r.organizationId, cemetery_id: r.cemeteryId, grave_id: graveId, place_no: 1, kind: 'urn', last_name: 'Beispiel', first_names: 'Erna', birth_date: '1940-02-03', birth_place: 'Beispielhausen',
    died_on: await day(12), death_place: 'Beispielhausen', cremated_on: await day(8), buried_on, announced_on: await day(9),
    proof_kind: 'registered', proof_shown_on: await day(9), proof_seen_by: 'Ruth Probe', registry_office: 'Beispielhausen', registry_number: 'S 12/2026', ...over,
  }) as never);
}
/** What the register needs besides a draft; the caller sets the rest period the way the plan says. */
export const registered = (rest_years: number, rest_until: string) => ({ status: 'registered', rest_years, rest_until, rest_source: '§ 9 der Beispielsatzung' }) as const;

/** A fee schedule: extension 30.00 euros per place and year, a burial fee, and one private price. */
export async function addTariff(db: Db, r: Register, over: { valid_from?: string; items?: (Partial<Insertable<TariffItemTable>> & { code: string })[] } = {}) {
  const tariffId = await id(db.insertInto('tariff').values({ organization_id: r.organizationId, statute_id: r.statuteId, name: 'Beispieltarif', legal_basis: 'Beispielgebührensatzung vom 01.01.2020', valid_from: over.valid_from ?? '2020-01-01' }) as never);
  const items: Record<string, string> = {};
  for (const i of over.items ?? [
    { code: 'V1', name: 'Verlängerung', purpose: 'extension', unit: 'place_year', cents: 3000 },
    { code: 'G1', name: 'Erwerb', purpose: 'grant', unit: 'place_year', cents: 3000 },
    { code: 'B1', name: 'Beisetzung einer Urne', purpose: 'burial', burial_kind: 'urn', unit: 'once', cents: 15_000 },
    { code: 'P1', name: 'Grabpflege', purpose: 'other', unit: 'once', cents: 5000, public_fee: false },
  ] as const) items[i.code] = await id(db.insertInto('tariff_item').values({ organization_id: r.organizationId, tariff_id: tariffId, name: i.code, purpose: 'other', unit: 'once', cents: 0, ...i }) as never);
  return { tariffId, items };
}

/** What `research/openfriedhof/import-samples` calls "Erwartung", for the state on EXAMPLE_DAY. */
export const EXAMPLE_STATES = {
  'A/01/01': { right: '2031-05-14', rest: '2026-05-15', state: 'running' },
  'A/01/02': { right: '2027-02-28', rest: '2032-06-20', state: 'gap' },
  'A/01/03': { right: '2027-06-30', rest: '2022-07-02', state: 'ending' },
  'A/01/04': { right: null, rest: '2027-04-11', state: 'ending' },
  'B/02/01': { right: '2026-09-30', rest: '2024-10-01', state: 'expired' },
  'B/02/03': { right: null, rest: null, state: 'unclear' },
  'B/02/04': { right: null, rest: '2030-08-03', state: 'running' },
  'C/01/01': { right: null, rest: null, state: 'free' },
} as const;
export type ExampleGrave = keyof typeof EXAMPLE_STATES;

/** The eight graves of the sample file, as the import will leave them: ids by grave number, holders by last name. */
export async function addExampleGraves(db: Db, r: Register) {
  const g = {} as Record<ExampleGrave, string>;
  const holders = {} as Record<'Beispiel' | 'Müster' | 'Probe' | 'Muster' | 'Fiktiv', string>;
  const holder = async (last: keyof typeof holders, first: string, street: string | null) => (holders[last] = await addPerson(db, r.organizationId, last, first, { street, ...(street ? {} : { postal_code: null, city: null }) }));
  const known = { sex: null, place_no: null } as const;
  g['A/01/01'] = await addGrave(db, r, 'A/01/01', 'wahl', { places: 2 });
  await addOldBurial(db, r, g['A/01/01'], { ...known, last_name: 'Beispiel', first_names: 'Otto', kind: 'coffin', buried_on: '2001-05-15', rest_years: 25, rest_until: '2026-05-15' });
  await addRight(db, r, g['A/01/01'], { holder_person_id: await holder('Beispiel', 'Erna', 'Lindenweg 3'), ends_on: '2031-05-14' });
  g['A/01/02'] = await addGrave(db, r, 'A/01/02', 'wahl');
  await addOldBurial(db, r, g['A/01/02'], { ...known, last_name: 'Müster', first_names: 'Käthe', kind: 'urn', buried_on: '2012-06-20', rest_years: 20, rest_until: '2032-06-20' });
  await addRight(db, r, g['A/01/02'], { holder_person_id: await holder('Müster', 'Jörg', 'Am Anger 7'), ends_on: '2027-02-28' });
  g['A/01/03'] = await addGrave(db, r, 'A/01/03', 'wahl', { places: 2 });
  await addOldBurial(db, r, g['A/01/03'], { ...known, last_name: 'Probe', first_names: 'Karl', kind: 'coffin', buried_on: '1997-07-02', rest_years: 25, rest_until: '2022-07-02' });
  await addRight(db, r, g['A/01/03'], { holder_person_id: await holder('Probe', 'Hanna', 'Dorfstr. 12'), ends_on: '2027-06-30' });
  g['A/01/04'] = await addGrave(db, r, 'A/01/04', 'reihe');
  await addOldBurial(db, r, g['A/01/04'], { ...known, last_name: 'Muster', first_names: 'Paul', kind: 'coffin', buried_on: '2002-04-11', rest_years: 25, rest_until: '2027-04-11' });
  await addRight(db, r, g['A/01/04'], { holder_person_id: await holder('Muster', 'Ilse', 'Kirchgasse 1') });
  g['B/02/01'] = await addGrave(db, r, 'B/02/01', 'urnenwahl', { places: 2 });
  await addOldBurial(db, r, g['B/02/01'], { ...known, last_name: 'Fiktiv', first_names: 'Anna', kind: 'urn', buried_on: '2004-10-01', rest_years: 20, rest_until: '2024-10-01' });
  await addRight(db, r, g['B/02/01'], { holder_person_id: await holder('Fiktiv', 'Rolf', null), ends_on: '2026-09-30' });
  await db.insertInto('holder_info').values({ person_id: holders.Fiktiv, organization_id: r.organizationId, address_unknown_since: '2026-03-01', note: 'Brief kam zurück' }).execute();
  g['B/02/03'] = await addGrave(db, r, 'B/02/03', 'wahl', { places: 2, occupancy_known: false, note: 'Karte unleserlich' });
  await addOldBurial(db, r, g['B/02/03'], { ...known, last_name: 'Alt', first_names: 'Wilhelm', kind: 'coffin', buried_text: '1989' });
  await addOldBurial(db, r, g['B/02/03'], { ...known, last_name: 'Alt', first_names: 'Martha', kind: 'coffin', buried_text: '?' });
  g['B/02/04'] = await addGrave(db, r, 'B/02/04', 'gemein');
  await addOldBurial(db, r, g['B/02/04'], { ...known, last_name: 'Still', first_names: 'Berta', kind: 'urn', buried_on: '2010-08-03', rest_years: 20, rest_until: '2030-08-03' });
  g['C/01/01'] = await addGrave(db, r, 'C/01/01', 'wahl', { places: 2 });
  return { graves: g, holders };
}

/** Bytes of a sample list (tests/friedhof/samples). */
export const sample = (name: string) => readFileSync(new URL(`./samples/${name}`, import.meta.url));

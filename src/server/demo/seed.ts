import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { addDays, addMonthsKeepDay, formatDate, todayIn } from '../../shared/dates.ts';
import type { TextKey } from '../../shared/friedhof/common.ts';
import { buildApp } from '../app.ts';
import type { Db } from '../db.ts';
import { MIGRATIONS_TABLE } from '../migrate.ts';
import { loadGrants } from '../policy.ts';
import { issueNotice } from '../routes/friedhof/notices.ts';
import { createStaffUser } from '../seedAccounts.ts';
import { DEMO_LOGIN, DEMO_SEED_KEY, DEMO_STAFF_LOGIN } from './login.ts';

export { DEMO_LOGIN };

const ORG = 'Evangelische Kirchengemeinde Beispielhausen';

/** The day the sample list was written for; every day in the demo keeps its distance from it, so the ten states occur after each reset. */
const LIST_DAY = '2026-12-28';
const HEAD = 'Grab-Nr.;Feld;Grabart;Stellen;Nutzungsber.;Straße;PLZ Ort;Nutzung bis;1. Verstorbener;beigesetzt 1;Art 1;2. Verstorbener;beigesetzt 2;Art 2;Bemerkung';
/** The eight graves of the worked example (openspec/changes/openfriedhof-core/design.md §8). */
const EXAMPLE = [
  'A/01/01;Feld A;Wahlgrab;2;Beispiel, Erna;Lindenweg 3;00000 Beispielhausen;14.05.2031;Beispiel, Otto;15.05.2001;Sarg;;;;',
  'A/01/02;Feld A;Wahlgrab;1;Müster, Jörg;Am Anger 7;00000 Beispielhausen;28.02.2027;Müster, Käthe;20.06.2012;Urne;;;;',
  'A/01/03;Feld A;Wahlgrab;2;Probe, Hanna;Dorfstr. 12;00000 Beispielhausen;30.06.2027;Probe, Karl;02.07.1997;Sarg;;;;',
  'A/01/04;Feld A;Reihengrab;1;Muster, Ilse;Kirchgasse 1;00000 Beispielhausen;;Muster, Paul;11.04.2002;Sarg;;;;',
  'B/02/01;Feld B;Urnenwahlgrab;2;Fiktiv, Rolf;unbekannt verzogen;;30.09.2026;Fiktiv, Anna;01.10.2004;Urne;;;;Brief kam zurück',
  'B/02/03;Feld B;Wahlgrab;2;;;;;Alt, Wilhelm;1989;Sarg;Alt, Martha;?;Sarg;Karte unleserlich',
  'B/02/04;Feld B;Gemeinschaft;1;;;;;Still, Berta;03.08.2010;Urne;;;;',
  'C/01/01;Feld C;Wahlgrab;2;;;;;;;;;;;frei',
];
/** Graves for the states and steps the example does not have; what makes them special is set after the import. */
const MORE = [
  // Everything is announced: a person may clear it.
  'C/01/02;Feld C;Urnenwahlgrab;2;Beleg, Ute;Mühlenweg 4;00000 Beispielhausen;15.02.2026;Beleg, Hans;10.02.2006;Urne;;;;',
  'C/01/03;Feld C;Wahlgrab;2;;;;;;;;;;;frei',
  'C/01/04;Feld C;Wahlgrab;1;;;;;;;;;;;frei',
  'C/01/05;Feld C;Urnenwahlgrab;2;;;;;;;;;;;frei',
  'C/01/06;Feld C;Urnenwahlgrab;2;;;;;;;;;;;frei',
  'E/01/01;Altes Feld;Reihengrab;1;;;;;Namenlos, Soldat;1945;Sarg;;;;',
  'E/01/02;Altes Feld;Reihengrab;1;;;;;;;;;;;frei',
];
/** A second list that waits in the preview: a two-digit year, a grave named twice, an address that differs. */
const PREVIEW = [
  'F/01;Feld F;Wahlgrab;2;Beispiel, Erna;Ringstr. 8;00000 Beispielhausen;31.08.2034;Beispiel, Ida;14.09.2004;Sarg;;;;',
  'F/02;Feld F;Wahlgrab;1;Vorlage, Kurt;Am Teich 2;00000 Beispielhausen;30.11.2029;Vorlage, Else;02.07.97;Sarg;;;;',
  'F/03;Feld F;Urnenwahlgrab;2;Entwurf, Lore;Am Teich 5;00000 Beispielhausen;31.03.2033;Entwurf, Max;12.03.2013;Urne;;;;',
  'F/03;Feld F;Urnenwahlgrab;2;Entwurf, Lore;Am Teich 5;00000 Beispielhausen;31.03.2033;Entwurf, Emil;05.10.2019;Urne;;;;',
  'F/04;Feld F;Wahlgrab;2;;;;;Platz, Georg;Herbst 1991;Sarg;;;;Karte beschädigt',
  'F/05;Feld F;Wahlgrab;2;;;;;;;;;;;frei',
];
const LAST = ['Ahrens', 'Birnbaum', 'Clausen', 'Dorn', 'Ebert', 'Fink', 'Gerlach', 'Holm', 'Iwers', 'Jansen', 'Kessler', 'Lorenz', 'Mohr', 'Nagel', 'Oster', 'Paulsen', 'Quast', 'Rehm', 'Sommer', 'Thiel'];
const FIRST = ['Agnes', 'Bruno', 'Charlotte', 'Dieter', 'Elfriede', 'Fritz', 'Gerda', 'Herbert', 'Irma', 'Johann', 'Klara', 'Ludwig', 'Marta', 'Norbert', 'Olga', 'Peter', 'Rita', 'Siegfried', 'Thea', 'Walter'];
const HEIRS = ['Anja', 'Bernd', 'Carla', 'Daniel', 'Eva', 'Frank', 'Gudrun', 'Heiko', 'Ines', 'Jens', 'Katrin', 'Lars', 'Monika', 'Nils', 'Petra', 'Ralf', 'Sabine', 'Timo', 'Ulrike', 'Volker'];

/** The own texts of the demo: they say that they are no template for a real notice. */
const TEXTS: Partial<Record<TextKey, string>> = {
  remedy: 'Dieser Text gehört zur Demo. An dieser Stelle steht die Rechtsbehelfsbelehrung, die der Träger {traeger} selbst festgelegt hat.',
  notice_intro: 'Guten Tag {name},\n\nfür das Grab {grab} auf dem {friedhof} setzen wir diese Gebühr fest.\n\n{posten}\n\nBitte überweisen Sie {summe} bis zum {faellig} und geben Sie {bescheid} an. Dieser Bescheid gehört zur Demo und ist erfunden.',
  right_ending: 'Guten Tag {name},\n\ndas Nutzungsrecht am Grab {grab} auf dem {friedhof} endet am {ende}. Möchten Sie es verlängern oder das Grab zurückgeben? Bitte sagen Sie uns Bescheid.',
  public_notice: 'Das Grab {grab} auf dem {friedhof} war bis zum {ende} geschützt. Wer dort berechtigt ist, melde sich bitte im Friedhofsbüro. Danach wird das Grab geräumt.\n\n{traeger}',
  extension_certificate: '{traeger} bestätigt: Das Nutzungsrecht von {name} am Grab {grab} auf dem {friedhof} endete bisher am {bisher} und endet jetzt am {ende}.',
};

/** Empties every table (demo instances only). Audit rows are append-only, so triggers are bypassed for this one statement. */
export async function wipe(db: Db) {
  const tables = await sql<{ t: string }>`select tablename as t from pg_tables where schemaname = 'public' and tablename <> ${MIGRATIONS_TABLE}`.execute(db);
  await db.transaction().execute(async (tx) => {
    await sql`set local session_replication_role = replica`.execute(tx);
    await sql.raw(`truncate ${tables.rows.map((r) => `"${r.t}"`).join(', ')} cascade`).execute(tx);
  });
}

/**
 * Seeds the demo organisation through the public API, so every record passes the same rules as manual entry.
 * Refuses when the instance holds a real organisation.
 */
export async function seedDemo(db: Db, opts: { reset?: boolean } = {}) {
  const org = await db.selectFrom('organization').select(['id', 'is_demo']).executeTakeFirst();
  if (org && !org.is_demo) throw new Error('Diese Instanz enthält echte Daten. Die Demo wird hier nicht geladen.');
  if (org && !opts.reset) throw new Error('Die Demo ist schon geladen. Zum Zurücksetzen: --reset');
  if (org) await wipe(db);

  const app = await buildApp(db, { serveWeb: false, authRateLimit: 1_000_000, demoSeed: true });
  await app.ready();
  try {
    // The key marks the organisation as demo inside the setup transaction; in demo mode nobody else may run setup.
    const setup = await app.inject({ method: 'POST', url: '/api/v1/setup', headers: { 'x-demo-seed': DEMO_SEED_KEY }, payload: { organizationName: ORG, name: 'Erika Mustermann', ...DEMO_LOGIN } });
    if (setup.statusCode !== 201 && setup.statusCode !== 200) throw new Error(`Setup fehlgeschlagen: ${setup.body}`);
    const cookie = String(setup.headers['set-cookie']).split(';')[0]!;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- answers of many routes, read by a script
    const call = async (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown): Promise<any> => {
      const r = await app.inject({ method, url: `/api/v1${url}`, headers: { cookie, ...(method === 'POST' ? { 'idempotency-key': randomUUID() } : {}), ...(method === 'PATCH' ? { 'if-match': '*' } : {}) }, ...(method === 'GET' ? {} : { payload: (payload ?? {}) as object }) });
      if (r.statusCode >= 400) throw new Error(`${method} ${url}: ${r.statusCode} ${r.body}`);
      return r.body ? r.json() : null;
    };
    const today = todayIn('Europe/Berlin');
    const day = (n: number) => addDays(today, n);
    const offset = Math.round((Date.parse(today) - Date.parse(LIST_DAY)) / 86_400_000);
    const moved = (line: string) => line.replace(/\b(\d\d)\.(\d\d)\.(\d{4})\b/g, (_, d: string, m: string, y: string) => formatDate(addDays(`${y}-${m}-${d}`, offset)));

    // ---- The office: Brandenburg and EKBO, with the values an operator has to enter
    await call('PATCH', '/organization', { street: 'Kirchgasse 2', postalCode: '00000', city: 'Beispielhausen', email: 'friedhof@beispielhausen.example', mailFromName: ORG });
    await call('PATCH', '/friedhof/settings', { regime: 'dsg_ekd' });
    const statute = await call('POST', '/statutes', { name: 'Friedhofssatzung Beispielhausen', land: 'BB', frame: 'ekbo' });
    await call('PATCH', `/statutes/${statute.id}`, { restEndRule: 'same_day', paymentDays: 30, noticeKeepYears: 10, checklist: ['Grab ausmessen und öffnen', 'Kapelle vorbereiten', 'Träger bestellen', 'Grab schließen'] });
    const type = (name: string, o: object) => call('POST', `/statutes/${statute.id}/grave-types`, { name, hasRight: true, extendable: true, rightYears: 30, places: 1, coffinsPerPlace: 1, urnsPerPlace: 2, anonymous: false, ...o });
    await type('Wahlgrab', { places: 2 });
    await type('Urnenwahlgrab', { places: 2, coffinsPerPlace: 0, rightYears: 20 });
    await type('Reihengrab', { hasRight: false, extendable: false, rightYears: null, urnsPerPlace: 0 });
    await type('Gemeinschaft', { hasRight: false, extendable: false, rightYears: null, coffinsPerPlace: 0, urnsPerPlace: 100, anonymous: true });
    // This parish asks for longer than the law: 25 years for a coffin.
    for (const r of statute.restRules) if (r.kind === 'coffin') await call('DELETE', `/rest-rules/${r.id}`);
    await call('POST', `/statutes/${statute.id}/rest-rules`, { graveTypeId: null, kind: 'coffin', ageBelow: null, years: 25, validFrom: null, source: '§ 12 der Friedhofssatzung Beispielhausen (erfunden)' });
    await call('POST', `/statutes/${statute.id}/confirm`);
    const tariff = await call('POST', '/tariffs', { statuteId: statute.id, name: 'Gebühren Beispielhausen', legalBasis: 'Gebührenordnung Beispielhausen (erfunden)', validFrom: day(-900) });
    for (const [sort, item] of [
      { code: '1.1', name: 'Nutzungsrecht', purpose: 'grant', unit: 'place_year', cents: 3000 },
      { code: '1.2', name: 'Verlängerung', purpose: 'extension', unit: 'place_year', cents: 3000 },
      { code: '2.1', name: 'Beisetzung einer Urne', purpose: 'burial', burialKind: 'urn', unit: 'once', cents: 15_000 },
      { code: '2.2', name: 'Beisetzung eines Sarges', purpose: 'burial', burialKind: 'coffin', unit: 'once', cents: 42_000 },
      { code: '3.1', name: 'Nutzung der Kapelle', purpose: 'use', unit: 'once', cents: 9000 },
    ].entries()) await call('POST', `/tariffs/${tariff.id}/items`, { ...item, sort });
    for (const [key, body] of Object.entries(TEXTS)) {
      await call('PUT', `/text-templates/${key}`, { body });
      await call('POST', `/text-templates/${key}/adopt`);
    }

    // ---- The graves, read from a list like everywhere
    const cemetery = await call('POST', '/cemeteries', { name: 'Friedhof an der Dorfkirche', street: 'Kirchgasse 2', postalCode: '00000', city: 'Beispielhausen', statuteId: statute.id });
    const read = async (name: string, lines: string[]) => {
      const r = await app.inject({ method: 'POST', url: `/api/v1/cemeteries/${cemetery.id}/imports?layout=graves`, headers: { cookie, 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name) }, payload: Buffer.from([HEAD, ...lines.map(moved)].join('\r\n')) });
      if (r.statusCode !== 201) throw new Error(`Import: ${r.statusCode} ${r.body}`);
      return r.json() as { id: string; expected: string };
    };
    const fieldD = LAST.map((last, i) => {
      const buried = addDays(LIST_DAY, -(500 + i * 230));
      const kind = i % 3 === 1 ? 'Urne' : 'Sarg';
      const place = kind === 'Urne' ? 'Urnenwahlgrab;2' : 'Wahlgrab;2';
      return `D/${String(i + 1).padStart(2, '0')};Feld D;${place};${last}, ${HEIRS[i]};Dorfstr. ${20 + i};00000 Beispielhausen;${formatDate(addMonthsKeepDay(buried, 360))};${last}, ${FIRST[i]};${formatDate(buried)};${kind};;;;`;
    });
    const list = await read('gräber-2026.csv', [...EXAMPLE, ...MORE, ...fieldD]);
    await call('POST', `/imports/${list.id}/commit`, { expected: list.expected });
    const graves = Object.fromEntries((await db.selectFrom('grave').select(['id', 'number']).execute()).map((g) => [g.number, g.id]));
    const person = async (last: string, first: string) => (await db.selectFrom('person').select('id').where('last_name', '=', last).where('first_name', '=', first).executeTakeFirstOrThrow()).id;

    // ---- The states a list cannot say
    await call('PATCH', `/graves/${graves['C/01/04']}`, { blockedReason: 'Die Linde wird gefällt, bis dahin keine Beisetzung' });
    await call('PATCH', `/graves/${graves['C/01/05']}`, { reservedNote: 'Eine Familie überlegt noch', reservedUntil: day(12) });
    await call('PATCH', `/graves/${graves['E/01/01']}`, { permanentRest: 'war_grave' });
    const old = (await call('GET', `/cemeteries/${cemetery.id}`)).sections.find((x: { name: string }) => x.name === 'Altes Feld');
    await call('PATCH', `/sections/${old.id}`, { closedOn: day(-3000) });
    // Someone looked: nobody lies there whom the list does not name.
    await call('PATCH', `/graves/${graves['C/01/02']}`, { occupancyKnown: true });
    await call('POST', `/graves/${graves['C/01/02']}/steps`, { kind: 'sign', doneOn: day(-250), text: 'Schild am Grab' });

    // ---- Burials: one urn ready for the register, whose rest period is longer than the right, and one coffin that is planned
    const undertaker = await call('POST', '/persons', { kind: 'organisation', companyName: 'Bestattungshaus Muster', street: 'Marktplatz 5', postalCode: '00000', city: 'Beispielhausen', email: 'buero@bestattungshaus.example' });
    const erna = await person('Beispiel', 'Erna');
    const urn = { kind: 'urn', crematedOn: day(-9), proofKind: 'registered', proofShownOn: day(-10), proofSeenBy: 'Max Mustermann', registryOffice: 'Beispielhausen', registryNumber: 'S 12', undertakerPersonId: undertaker.id, announcedOn: day(-10) };
    await call('POST', '/burials', { ...urn, cemeteryId: cemetery.id, graveId: graves['A/01/01'], placeNo: 2, lastName: 'Beispiel', firstNames: 'Frieda', birthDate: '1941-03-02', birthPlace: 'Beispielhausen', diedOn: day(-14), deathPlace: 'Beispielhausen', buriedOn: today, buriedTime: '14:00', clientPersonId: erna, clientRelation: 'Schwägerin' });
    await call('POST', '/burials', { cemeteryId: cemetery.id, graveId: graves['C/01/03'], placeNo: 1, kind: 'coffin', lastName: 'Neubauer', firstNames: 'Heinz', diedOn: day(-2), buriedOn: day(5), buriedTime: '11:00', undertakerPersonId: undertaker.id });

    // ---- Money: a notice that is partly paid, and an extension without one
    const buyer = await call('POST', '/persons', { firstName: 'Lena', lastName: 'Vogt', street: 'Am Teich 9', postalCode: '00000', city: 'Beispielhausen' });
    await call('POST', `/graves/${graves['C/01/06']}/rights`, { holderPersonId: buyer.id, startsOn: day(-45) });
    const line = (await call('GET', `/fee-lines?graveId=${graves['C/01/06']}`))[0];
    const draft = await call('POST', '/fee-notices', { graveId: graves['C/01/06'], debtorPersonId: buyer.id, lineIds: [line.id] });
    // The API issues with the date of today; an overdue notice needs an earlier one.
    const u = await db.selectFrom('app_user').select(['id', 'name', 'organization_id']).where('email', '=', DEMO_LOGIN.email).executeTakeFirstOrThrow();
    const admin = { kind: 'user' as const, id: u.id, userId: u.id, name: u.name, organizationId: u.organization_id, grants: await loadGrants(db, u.id) };
    const notice = await db.transaction().execute(async (tx) => issueNotice(tx, admin, await tx.selectFrom('fee_notice').selectAll().where('id', '=', draft.id).executeTakeFirstOrThrow(), { expected: draft.expected }, day(-40)));
    await call('POST', `/fee-notices/${notice.id}/post`, { postedOn: day(-39), postedBy: 'Max Mustermann' });
    await call('POST', `/fee-notices/${notice.id}/payments`, { paidOn: day(-12), cents: 60_000 });
    const right = (await call('GET', `/graves/${graves['D/20']}/rights`))[0];
    const longer = await call('GET', `/rights/${right.id}/extension?years=5`);
    await call('POST', `/rights/${right.id}/extend`, { years: 5, expected: longer.expected });
    await call('PUT', `/persons/${await person(LAST[6]!, HEIRS[6]!)}/holder-info`, { addressUnknownSince: null, diedOn: day(-90), note: null });

    // ---- Stones: one due, one with a defect, two in order
    for (const [grave, result] of [['A/01/01', 'ok'], ['A/01/03', 'defect'], ['D/03', 'ok'], ['D/05', null]] as const) {
      const stone = await call('POST', `/graves/${graves[grave]}/markers`, { description: grave === 'D/03' ? 'Liegeplatte, Sandstein' : 'Stehender Stein, Granit', heightCm: grave === 'D/03' ? 12 : 105 });
      if (result) await call('POST', `/markers/${stone.id}/checks`, { checkedOn: day(-20), tester: 'Max Mustermann', method: 'Druckprobe von Hand', result, ...(result === 'defect' && { finding: 'Der Stein bewegt sich leicht nach vorn.', fixUntil: day(10) }) });
    }

    await read('kartei-feld-f.csv', PREVIEW);
    await call('POST', '/tasks', { title: 'Schild für B/02/01 bestellen', dueOn: day(3) });
    await call('POST', '/tasks', { title: 'Familie zu C/01/05 anrufen', note: 'Die Vormerkung läuft bald aus.' });
    await call('PUT', '/friedhof/agents', { enabled: true, understood: true });
    // The second public account: a normal user without admin rights.
    const organizationId = (await db.selectFrom('organization').select('id').executeTakeFirstOrThrow()).id;
    await db.transaction().execute((tx) => createStaffUser(tx, organizationId, { ...DEMO_STAFF_LOGIN, name: 'Max Mustermann' }));
    return { graves: Object.keys(graves).length };
  } finally {
    await app.close();
  }
}

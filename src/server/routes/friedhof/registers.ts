import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { Selectable } from 'kysely';
import { formatDate, todayIn } from '../../../shared/dates.ts';
import { idParam, type BurialCheckId, type RestWord } from '../../../shared/friedhof/common.ts';
import { directoryQuery, registerNumber, registerQuery } from '../../../shared/friedhof/burials.ts';
import { requireActor } from '../../auth/session.ts';
import { config } from '../../config.ts';
import type { Db } from '../../db.ts';
import { openRow, seesPeople, seesRestricted } from '../../friedhof/access.ts';
import type { CemeteryTable } from '../../friedhof/tables.ts';
import { factsOf } from '../../friedhof/facts.ts';
import { notFound } from '../../http/problem.ts';
import { drawGroundLine } from '../../pdf/friedhof/notice.ts';
import { COLUMN_WORDS, inWords, renderRegister, toCsv, type RegisterPaper } from '../../pdf/friedhof/register.ts';
import type { Actor } from '../../policy.ts';
import { addressLines } from '../persons.ts';
import { graveNumbers, hiddenColumns, nameOf, NAMING } from './burials.ts';

/** Register of burials and directory of graves, as PDF and CSV (design.md §2). Always German: these are papers of the office. */
const tags = ['graves'];
type Cemetery = Selectable<CemeteryTable>;

const GONE = 'gesperrter Eintrag';
const CHECK_WORDS: Partial<Record<BurialCheckId, string>> = { place_occupied: 'belegte Stelle', closed: 'geschlossener Friedhof', waiting_time: 'Wartezeit', latest_day: 'spätester Tag', ashes_period: 'Frist für die Asche' };
const words = (parts: (string | null | undefined | false)[], by = ', ') => parts.filter(Boolean).join(by);
/** Reads like the drawer of cards: A/2 before A/10. */
const byNumber = new Intl.Collator('de', { numeric: true }).compare;

/** Entries in the order of the burials, without what this reader may not see; those without a day stand last. */
async function registerOf(db: Db, actor: Actor, c: Cemetery, timeZone: string, period: { from?: string; to?: string }) {
  const rows = await db.selectFrom('burial').selectAll().where('cemetery_id', '=', c.id).where('status', '=', 'registered')
    .$if(!!period.from, (q) => q.where('buried_on', '>=', period.from!)).$if(!!period.to, (q) => q.where('buried_on', '<=', period.to!))
    .orderBy('buried_on', (o) => o.asc().nullsLast()).orderBy('register_year').orderBy('register_no').orderBy('id').execute();
  const corrections = await db.selectFrom('register_correction as k').innerJoin('burial as b', 'b.id', 'k.burial_id').leftJoin('app_user as u', 'u.id', 'k.created_by').select(['k.burial_id', 'k.reason', 'k.changed', 'k.created_at', 'u.name'])
    .where('b.cemetery_id', '=', c.id).orderBy('k.created_at').orderBy('k.id').execute();
  const ofBurial = Map.groupBy(corrections, (k) => k.burial_id);
  const graves = await graveNumbers(db, [...rows.map((r) => r.grave_id), ...corrections.flatMap((k) => ((k.changed as Record<string, [string | null, string | null]>).grave_id ?? []))]);
  const hidden = await hiddenColumns(db, actor, c.id);
  const shown = (r: (typeof rows)[number]) => !r.restricted_at || seesRestricted(actor);
  return {
    hidden,
    entries: rows.map((r) => {
      const named = shown(r);
      const see = <V>(column: (typeof NAMING)[number], v: V) => (named && !hidden.has(column) ? v : null);
      return {
        r, name: named ? nameOf(r) : GONE, see, grave: graves.get(r.grave_id ?? '') ?? '', no: registerNumber(r.register_year, r.register_no) ?? '',
        exceptions: r.exceptions.map((e) => (e.withoutDecision ? `${CHECK_WORDS[e.check]}: ohne Entscheidung einer Behörde eingetragen` : `${CHECK_WORDS[e.check]}: ${words([e.authority, e.decidedOn && `Entscheidung vom ${formatDate(e.decidedOn)}`, e.reference])}`)),
        moved: r.removed_on ? `Umgebettet am ${formatDate(r.removed_on)} nach ${r.removed_to}, ${r.removal_authority}, ${r.removal_reference} vom ${formatDate(r.removal_decided_on)}` : null,
        // The move itself is told above; what stands here are the corrections proper.
        corrections: (ofBurial.get(r.id) ?? []).flatMap((k) => {
          const changed = Object.entries(k.changed as Record<string, [unknown, unknown]>).filter(([column]) => !hidden.has(column) && !column.startsWith('remov'));
          if (!changed.length) return [];
          const value = (column: string, v: unknown) => (column === 'grave_id' ? (graves.get(v as string) ?? 'leer') : inWords(column, v, timeZone));
          const what = named ? changed.map(([column, [a, b]]) => `${COLUMN_WORDS[column] ?? column}: ${value(column, a)} → ${value(column, b)}`).join('; ') : GONE;
          return [`Berichtigt am ${formatDate(todayIn(timeZone, k.created_at))}${k.name ? ` von ${k.name}` : ''}. ${what}.${named ? ` Grund: ${k.reason}` : ''}`];
        }),
      };
    }),
  };
}

/** One line per person who rests in a grave, one for a grave where nobody does. */
async function directoryOf(db: Db, actor: Actor, c: Cemetery, graveId?: string) {
  const graves = await db.selectFrom('grave as g').innerJoin('grave_type as t', 't.id', 'g.grave_type_id').leftJoin('section as s', 's.id', 'g.section_id').leftJoin('usage_right as r', (j) => j.onRef('r.grave_id', '=', 'g.id').on('r.closed_on', 'is', null))
    .select(['g.id', 'g.number', 'g.places', 'g.permanent_rest', 't.name as type', 't.has_right', 's.name as section', 'r.id as right_id', 'r.ends_on', 'r.ends_text', 'r.holder_person_id', 'r.successor_person_id', 'r.restricted_at', 'g.former_numbers']).where('g.cemetery_id', '=', c.id).$if(!!graveId, (q) => q.where('g.id', '=', graveId!)).execute();
  const burials = Map.groupBy(await db.selectFrom('burial').selectAll().where('cemetery_id', '=', c.id).where('status', '=', 'registered').where('removed_on', 'is', null).where('cleared_on', 'is', null).orderBy('buried_on').orderBy('id').execute(), (b) => b.grave_id);
  const people = new Map(seesPeople(actor) ? (await db.selectFrom('person as p').selectAll('p').where('p.organization_id', '=', actor.organizationId)
    .where((eb) => eb.exists(eb.selectFrom('usage_right as r').innerJoin('grave as g', 'g.id', 'r.grave_id').select('r.id').where('g.cemetery_id', '=', c.id).where('r.closed_on', 'is', null).where((x) => x.or([x('r.holder_person_id', '=', x.ref('p.id')), x('r.successor_person_id', '=', x.ref('p.id'))]))))
    .execute()).map((p) => [p.id, addressLines(p).join(', ')]) : []);
  const until = (day: string | null) => (day ? formatDate(day) : 'unbekannt');
  return graves.sort((a, b) => byNumber(a.section ?? '', b.section ?? '') || byNumber(a.number, b.number)).flatMap((g) => {
    const who = (id: string | null) => (g.restricted_at && !seesRestricted(actor) ? GONE : ((id && people.get(id)) ?? ''));
    const right = !g.right_id ? '' : !g.has_right ? 'ohne eigenes Ende' : g.ends_on ? formatDate(g.ends_on) : (g.ends_text ?? 'unbekannt');
    const grave = { section: g.section ?? '', number: g.number, type: g.type, places: String(g.places), right, holder: who(g.holder_person_id), successor: who(g.successor_person_id) };
    return (burials.get(g.id) ?? [null]).map((b, i) => ({
      ...grave, former: g.former_numbers, first: i === 0,
      buried: b ? ((b.restricted_at && !seesRestricted(actor) ? GONE : nameOf(b)) ?? '') : '', place: b?.place_no ? String(b.place_no) : '', kind: inKind(b?.kind), on: b ? (b.buried_on ? formatDate(b.buried_on) : (b.buried_text ?? 'unbekannt')) : '',
      rest: b ? (g.permanent_rest ? 'dauernd' : until(b.rest_until)) : '',
    }));
  });
}
/** The two clocks of one grave as a drawing. Where a date is unknown nothing is drawn: a bar would look like an end. */
async function groundLineOf(db: Db, actor: Actor, graveId: string, rest: RestWord): Promise<RegisterPaper['below']> {
  const f = (await factsOf(db, actor.organizationId, { graveIds: [graveId] })).get(graveId)!;
  const say = (text: string) => (doc: PDFKit.PDFDocument, left: number, width: number) => void doc.font('text').fontSize(10).fillColor('#221b1d').text(text, left, doc.y, { width });
  if (f.permanent_rest) return say('Dieses Grab hat dauernde Ruhe. Es läuft nicht ab.');
  if (f.status.state === 'unclear') return say('Bei diesem Grab fehlt eine Angabe. Es ist nicht frei.');
  const resting = await db.selectFrom('burial').select(['buried_on', 'rest_until', 'kind']).where('grave_id', '=', graveId).where('status', '=', 'registered').where('removed_on', 'is', null).where('cleared_on', 'is', null).orderBy('buried_on').orderBy('id').execute();
  const end = f.has_right ? f.ends_on : null;
  // A page holds ten bars; the latest ends count.
  const rests = resting.flatMap((b) => (b.rest_until ? [{ from: b.buried_on, to: b.rest_until, kind: b.kind }] : [])).sort((a, b) => b.to.localeCompare(a.to)).slice(0, 10);
  if (!end && !rests.length) return undefined;
  return (doc, left, width) => {
    if (doc.y + 24 * (rests.length + 1) + 40 > doc.page.height - doc.page.margins.bottom) doc.addPage();
    drawGroundLine(doc, { from: f.starts_on, end, added: null, rests }, left, width, 24, rest);
    say(words([end && `Über der Linie: das Nutzungsrecht bis ${formatDate(end)}.`, rests.length > 0 && `Unter der Linie: die ${rest} bis ${rests.map((x) => formatDate(x.to)).join(' und ')}.`, f.status.over && `Geschützt bis ${formatDate(f.status.over)}.`], ' '))(doc, left, width);
  };
}
const inKind = (k: string | null | undefined) => (k === 'urn' ? 'Urne' : k === 'coffin' ? 'Sarg' : '');

export const registersRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  /** Cemetery, operator and the lines at the top of a paper. */
  const about = async (actor: Actor, id: string) => {
    const c = await openRow(db, actor, 'cemetery', id, 'graves', 'write');
    const org = await db.selectFrom('organization').select(['name', 'time_zone', 'is_demo']).where('id', '=', actor.organizationId).executeTakeFirstOrThrow();
    const statute = await db.selectFrom('friedhof_settings').select('rest_word').where('organization_id', '=', actor.organizationId).executeTakeFirst();
    return { c, org, rest: statute?.rest_word ?? 'Ruhezeit', printed: `Stand ${formatDate(todayIn(org.time_zone))}`, demo: config.demoMode || org.is_demo };
  };
  const PDF = 'application/pdf';
  const CSV = 'text/csv; charset=utf-8';
  const as = (name: string) => `attachment; filename="${name}"`;

  app.get('/cemeteries/:id/register.pdf', { schema: { tags, summary: 'Beisetzungsregister als PDF', params: idParam, querystring: registerQuery } }, async (req, reply) => {
    const actor = requireActor(req);
    const { c, org, rest, printed, demo } = await about(actor, req.params.id);
    const { entries, hidden } = await registerOf(db, actor, c, org.time_zone, req.query);
    const { from, to } = req.query;
    const pdf = await renderRegister({
      operator: org.name, heading: 'Beisetzungsregister', demo, empty: 'In diesem Zeitraum steht keine Beisetzung im Register.',
      lines: [c.name, from || to ? words([from && `ab ${formatDate(from)}`, to && `bis ${formatDate(to)}`], ' ') : 'alle Einträge', printed],
      columns: [['Nr.', 48], ['Verstorbene Person', 128], [hidden.has('birth_date') ? 'Geburtsort' : 'Geboren', 86], ['Verstorben', 86], ['Beigesetzt', 76], ['Grab, Stelle', 66], [`${rest} bis`, 58], ['Nachweis und Vermerke', 210]],
      rows: entries.flatMap(({ r, name, see, grave, no, exceptions, moved, corrections }) => [
        [
          words([no, r.legacy_no && `alt: ${r.legacy_no}`], '\n'), words([name, see('birth_name', r.birth_name && `geb. ${r.birth_name}`), see('religion', r.religion), see('last_address', r.last_address && `zuletzt ${r.last_address}`)], '\n'),
          words([see('birth_date', r.birth_date ? formatDate(r.birth_date) : r.birth_text), see('birth_place', r.birth_place)], '\n'), words([r.died_on ? formatDate(r.died_on) : r.died_text, see('death_place', r.death_place)], '\n'),
          words([r.buried_on ? formatDate(r.buried_on) : r.buried_text, r.buried_time?.slice(0, 5), inKind(r.kind)], '\n'), words([grave, r.place_no !== null && `Stelle ${r.place_no}`], '\n'), r.rest_until ? formatDate(r.rest_until) : 'unbekannt',
          words([
            words([r.proof_kind && inWords('proof_kind', r.proof_kind, org.time_zone), see('registry_office', r.registry_office), see('registry_number', r.registry_number)]), see('infectious', r.infectious && 'Infektionshinweis'),
            r.first_buried_on && `Zuerst beigesetzt am ${formatDate(r.first_buried_on)}`, r.cleared_on && `Grab geräumt am ${formatDate(r.cleared_on)}`,
          ], '\n'),
        ],
        // Each of these is a line of its own, so no row grows taller than a page.
        ...[...exceptions, ...(moved ? [moved] : []), ...corrections].map((k) => [no && `zu ${no}`, '', '', '', '', '', '', k]),
      ]),
    });
    return reply.header('content-type', PDF).header('content-disposition', as('Beisetzungsregister.pdf')).send(pdf);
  });

  app.get('/cemeteries/:id/register.csv', { schema: { tags, summary: 'Beisetzungsregister als CSV', params: idParam, querystring: registerQuery } }, async (req, reply) => {
    const actor = requireActor(req);
    const { c, org, rest } = await about(actor, req.params.id);
    const { entries, hidden } = await registerOf(db, actor, c, org.time_zone, req.query);
    type Entry = (typeof entries)[number];
    const columns: [title: string, value: (e: Entry) => string | null | undefined, needs?: (typeof NAMING)[number]][] = [
      ['Registernummer', (e) => e.no], ['Alte Nummer', (e) => e.r.legacy_no], ['Nachname', (e) => (e.name === GONE ? GONE : e.r.last_name)], ['Vornamen', (e) => e.see('first_names', e.r.first_names)], ['Geburtsname', (e) => e.see('birth_name', e.r.birth_name)],
      ['Geboren am', (e) => e.see('birth_date', e.r.birth_date ? formatDate(e.r.birth_date) : e.r.birth_text), 'birth_date'], ['Geburtsort', (e) => e.see('birth_place', e.r.birth_place)], ['Verstorben am', (e) => (e.r.died_on ? formatDate(e.r.died_on) : e.r.died_text)], ['Sterbeort', (e) => e.see('death_place', e.r.death_place)],
      ['Letzte Anschrift', (e) => e.see('last_address', e.r.last_address)], ['Religion', (e) => e.see('religion', e.r.religion), 'religion'], ['Infektionshinweis', (e) => e.see('infectious', e.r.infectious ? 'ja' : null), 'infectious'],
      ['Art', (e) => inKind(e.r.kind)], ['Beigesetzt am', (e) => (e.r.buried_on ? formatDate(e.r.buried_on) : e.r.buried_text)], ['Uhrzeit', (e) => e.r.buried_time?.slice(0, 5)], ['Zuerst beigesetzt am', (e) => formatDate(e.r.first_buried_on)], ['Grab', (e) => e.grave], ['Stelle', (e) => e.r.place_no?.toString()],
      [`${rest} Jahre`, (e) => e.r.rest_years?.toString()], [`${rest} bis`, (e) => (e.r.rest_until ? formatDate(e.r.rest_until) : 'unbekannt')],
      ['Nachweis', (e) => e.r.proof_kind && inWords('proof_kind', e.r.proof_kind, org.time_zone)], ['Standesamt', (e) => e.see('registry_office', e.r.registry_office)], ['Nummer des Standesamts', (e) => e.see('registry_number', e.r.registry_number)],
      ['Ausnahmen', (e) => e.exceptions.join('\n')], ['Umbettung', (e) => e.moved], ['Geräumt am', (e) => formatDate(e.r.cleared_on)], ['Berichtigungen', (e) => e.corrections.join('\n')],
    ];
    const shown = columns.filter(([, , needs]) => !needs || !hidden.has(needs));
    return reply.header('content-type', CSV).header('content-disposition', as('Beisetzungsregister.csv')).send(toCsv(shown.map(([t]) => t), entries.map((e) => shown.map(([, v]) => v(e) ?? ''))));
  });

  app.get('/cemeteries/:id/grave-directory.pdf', { schema: { tags, summary: 'Gräberverzeichnis als PDF, mit graveId nur ein Grab', params: idParam, querystring: directoryQuery } }, async (req, reply) => {
    const actor = requireActor(req);
    const { c, org, rest, printed, demo } = await about(actor, req.params.id);
    const { graveId } = req.query;
    // A grave of another cemetery is as unknown as one of another office.
    const one = graveId ? await openRow(db, actor, 'grave', graveId, 'graves', 'write') : undefined;
    if (one && one.cemetery_id !== c.id) throw notFound('Grab');
    const rows = await directoryOf(db, actor, c, graveId);
    const people = seesPeople(actor);
    const pdf = await renderRegister({
      operator: org.name, heading: one ? `Grab ${one.number}` : 'Gräberverzeichnis', demo, lines: [c.name, printed], ...(one && { below: await groundLineOf(db, actor, one.id, rest) }), empty: 'Auf diesem Friedhof ist noch kein Grab eingetragen.',
      columns: [['Grab', 80], ['Grabart, Stellen', 92], ['Hier ruht', 130], ['Beigesetzt', 78], [`${rest} bis`, 62], ['Recht bis', 62], ...(people ? ([['Berechtigt', 144], ['Nachfolge', 112]] as [string, number][]) : [])],
      rows: rows.map((g) => [
        ...(g.first ? [words([g.number, one && g.former.length > 0 && `früher ${g.former.join(', ')}`, g.section], '\n'), `${g.type}, ${g.places}`] : ['', '']), g.buried, words([g.on, words([g.kind, g.place && `Stelle ${g.place}`])], '\n'), g.rest,
        g.first ? g.right : '', ...(people ? (g.first ? [g.holder, g.successor] : ['', '']) : []),
      ]),
    });
    return reply.header('content-type', PDF).header('content-disposition', as(one ? 'Grabblatt.pdf' : 'Graeberverzeichnis.pdf')).send(pdf);
  });

  app.get('/cemeteries/:id/grave-directory.csv', { schema: { tags, summary: 'Gräberverzeichnis als CSV', params: idParam } }, async (req, reply) => {
    const actor = requireActor(req);
    const { c, rest } = await about(actor, req.params.id);
    const people = seesPeople(actor);
    const rows = await directoryOf(db, actor, c);
    return reply.header('content-type', CSV).header('content-disposition', as('Graeberverzeichnis.csv')).send(toCsv(
      ['Feld', 'Grab', 'Grabart', 'Stellen', 'Hier ruht', 'Art', 'Stelle', 'Beigesetzt am', `${rest} bis`, 'Recht bis', ...(people ? ['Berechtigt', 'Nachfolge'] : [])],
      rows.map((g) => [g.section, g.number, g.type, g.places, g.buried, g.kind, g.place, g.on, g.rest, g.right, ...(people ? [g.holder, g.successor] : [])]),
    ));
  });
};

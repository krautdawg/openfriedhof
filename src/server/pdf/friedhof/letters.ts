// Letters to holders, public notice and certificate of the right of use: the operator's own text on the letter of ../letter.ts.
import { degrees, PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import type { Db } from '../../db.ts';
import { config } from '../../config.ts';
import { factsOf } from '../../friedhof/facts.ts';
import { refusal } from '../../friedhof/refusals.ts';
import { Problem } from '../../http/problem.ts';
import { addressLines } from '../../routes/persons.ts';
import { formatDate, maxDate, minDate } from '../../../shared/dates.ts';
import type { TextKey } from '../../../shared/friedhof/common.ts';
import { renderLetter } from '../letter.ts';

type LetterKey = Exclude<TextKey, 'remedy' | 'notice_intro'>;
const mm = (v: number) => (v * 72) / 25.4;
const colour = (hex: number) => rgb((hex >> 16) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);

/**
 * The ground line of the grave below the facts at the right (DESIGN.md, PDF): right of use above, rest period below, from one
 * common start. The rows above it carry both days as text; the bars say which of them reaches further.
 */
async function decorate(pdf: Buffer, d: { rows: number; right: string | null; rest: string | null; draft: boolean }) {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  const ends = [d.right, d.rest].filter((x): x is string => !!x);
  if (ends.length) {
    const page = doc.getPage(0);
    const [x, width] = [mm(125), page.getWidth() - mm(20) - mm(125)];
    const y = page.getHeight() - mm(50) - 13 * d.rows - 24;
    const first = Date.parse(`${Number(ends.reduce(minDate).slice(0, 4)) - 3}-01-01`);
    const last = Date.parse(`${Number(ends.reduce(maxDate).slice(0, 4)) + 1}-01-01`);
    const bar = (end: string | null, at: number, hex: number) => end && page.drawRectangle({ x, y: at, width: (width * (Date.parse(end) - first)) / (last - first), height: 10, color: colour(hex) });
    bar(d.right, y + 1, 0x84295f);
    bar(d.rest, y - 10, 0x624a3c);
    page.drawLine({ start: { x, y }, end: { x: x + width, y }, thickness: 2, color: colour(0x221b1d) });
  }
  if (d.draft) {
    const font = await doc.embedFont(StandardFonts.HelveticaBold);
    for (const page of doc.getPages()) page.drawText('ENTWURF', { x: 90, y: 250, size: 96, font, rotate: degrees(45), color: colour(0x62565b), opacity: 0.18 });
  }
  return Buffer.from(await doc.save());
}

const SUBJECT: Record<LetterKey, (grave: string, end: string) => string> = {
  right_ending: (grave, end) => `Grab ${grave}: ${end}`,
  removal_request: (grave) => `Grab ${grave}: Grabmal und Bepflanzung entfernen`,
  public_notice: (grave, end) => `Bekanntmachung zu Grab ${grave}: ${end}`,
  right_certificate: (grave) => `Urkunde über das Nutzungsrecht an Grab ${grave}`,
  extension_certificate: (grave) => `Verlängerung des Nutzungsrechts an Grab ${grave}`,
};

/**
 * A paper about a grave from the text the operator adopted. A draft shows any text, marked "Entwurf", and without a name
 * unless the reader may see people. Everything else refuses what would reach nobody or say something unfinished.
 */
export async function gravePaper(db: Db, organizationId: string, graveId: string, key: LetterKey, o: { date: string; draft?: boolean; showPerson?: boolean }): Promise<{ bytes: Buffer; personId: string | null }> {
  const facts = (await factsOf(db, organizationId, { graveIds: [graveId] })).get(graveId)!;
  if (facts.permanent_rest) throw refusal('grave_permanent');
  const certificate = key === 'right_certificate' || key === 'extension_certificate';
  if (facts.over_on === null || facts.rest_unknown || facts.status.state === 'unclear') throw refusal('grave_unclear');
  const text = await db.selectFrom('text_template').select(['body', 'adopted_at']).where('organization_id', '=', organizationId).where('key', '=', key).executeTakeFirst();
  if (!text || (!o.draft && !text.adopted_at)) throw new Problem(409, 'text-not-adopted', 'Der Text für dieses Schreiben ist noch nicht übernommen.', 'Lies ihn durch, pass ihn an und übernimm ihn unter Einstellungen → Texte.', { key });

  const g = await db.selectFrom('grave as g').innerJoin('cemetery as c', 'c.id', 'g.cemetery_id').innerJoin('grave_type as t', 't.id', 'g.grave_type_id').select(['g.number', 'g.places', 'c.name as cemetery', 't.name as type']).where('g.id', '=', graveId).executeTakeFirstOrThrow();
  const org = await db.selectFrom('organization').selectAll().where('id', '=', organizationId).executeTakeFirstOrThrow();
  const settings = await db.selectFrom('friedhof_settings').select('rest_word').where('organization_id', '=', organizationId).executeTakeFirst();
  const rest = settings?.rest_word ?? 'Ruhezeit';
  // The open right, or the last one: who gave a right back still has a stone to take away.
  const right = await db.selectFrom('usage_right').selectAll().where('grave_id', '=', graveId).orderBy((eb) => eb('closed_on', 'is not', null)).orderBy('closed_on', 'desc').orderBy('id', 'desc').executeTakeFirst();

  let recipientLines = ['Öffentliche Bekanntmachung', g.cemetery];
  let personId: string | null = null;
  let name: string | undefined;
  if (key !== 'public_notice') {
    const p = right?.holder_person_id && right.closed_reason !== 'cleared' ? await db.selectFrom('person').selectAll().where('id', '=', right.holder_person_id).where('anonymised_at', 'is', null).executeTakeFirst() : undefined;
    const info = p && (await db.selectFrom('holder_info').selectAll().where('person_id', '=', p.id).executeTakeFirst());
    if (!o.draft && info?.died_on) throw new Problem(409, 'holder-died', 'Die nutzungsberechtigte Person ist verstorben.', 'Trag zuerst ein, auf wen das Recht übergeht, oder nimm die öffentliche Bekanntmachung.');
    if (!o.draft && (!p || !p.city || info?.address_unknown_since)) throw new Problem(409, 'address-unknown', 'Für einen Brief fehlt die Anschrift.', 'Trag sie bei der Person nach, oder nimm die öffentliche Bekanntmachung.');
    personId = p?.id ?? null;
    if (p && o.showPerson !== false) {
      recipientLines = addressLines(p);
      name = recipientLines[0];
    } else recipientLines = [p ? 'Name und Anschrift sieht nur, wer Personen lesen darf' : 'Name und Anschrift fehlen'];
  }
  const extended = key === 'extension_certificate' ? await db.selectFrom('usage_right_event').selectAll().where('right_id', '=', right!.id).where('kind', '=', 'extended').orderBy('id', 'desc').executeTakeFirst() : undefined;

  const rightUntil = facts.has_right ? (facts.ends_on ?? facts.last_right_closed_on) : null;
  // The text speaks of a right that ends; a Reihengrab has none.
  if ((certificate || key === 'right_ending') && !rightUntil) throw new Problem(409, 'no-right', 'An diesem Grab gibt es kein Nutzungsrecht mit eigenem Ende.', 'Nimm die öffentliche Bekanntmachung, oder schreib selbst und halte den Brief als Schritt fest.');
  const ende = certificate || key === 'right_ending' ? rightUntil : facts.over_on;
  // The placeholders of shared/friedhof/texts.ts. One without a value at this grave stays visible in a draft and stops the paper.
  const known: Record<string, string | null | undefined> = { name, grab: g.number, friedhof: g.cemetery, traeger: org.name, beginn: formatDate(right?.starts_on), bisher: formatDate(extended?.old_ends_on), ende: formatDate(ende) };
  const gaps = new Set<string>();
  const body = text.body.replace(/\{(\w+)\}/g, (all, k: string) => (Object.hasOwn(known, k) && known[k]) || (gaps.add(all), all));
  if (gaps.size && !o.draft) throw new Problem(409, 'text-placeholder', 'Im Text steht ein Platzhalter, für den es an diesem Grab keinen Wert gibt.', `Es geht um: ${[...gaps].join(', ')}`);

  const end = `${ende === rightUntil ? 'Ende des Nutzungsrechts' : `Ende der ${rest}`} am ${formatDate(ende)}`;
  const info: [string, string][] = [['Grab', g.number], ...(rightUntil ? [['Nutzungsrecht bis', formatDate(rightUntil)] as [string, string]] : []), ...(facts.rest_until ? [[`${rest} bis`, formatDate(facts.rest_until)] as [string, string]] : [])];
  const pdf = await renderLetter({
    org: { name: org.name, street: org.street, postalCode: org.postal_code, city: org.city, email: org.email },
    recipientLines, date: o.date, subject: SUBJECT[key](g.number, end), body, info, demo: config.demoMode || org.is_demo,
  });
  return { bytes: await decorate(pdf, { rows: info.length + 1, right: rightUntil, rest: facts.rest_until, draft: !!o.draft }), personId };
}

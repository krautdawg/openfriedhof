import PDFDocument from 'pdfkit';
import { formatDate } from '../../../shared/dates.ts';
import type { ExtensionStep } from '../../../shared/friedhof/clocks.ts';
import type { BurialKind, RestWord, TariffUnit } from '../../../shared/friedhof/common.ts';
import type { FeeLine } from '../../../shared/friedhof/notices.ts';
import { fillText, ITEMS_MARK } from '../../../shared/friedhof/texts.ts';
import { FONT, FONT_BOLD, oneLine, type LetterSender } from '../letter.ts';
import { drawTable } from '../table.ts';

/** Everything a fee notice prints, collected from the register while it is a draft (routes/friedhof/notices.ts). */
export interface NoticeContent {
  sender: LetterSender;
  recipient: string[];
  grave: { number: string; cemetery: string; type: string };
  restWord: RestWord;
  burials: { name: string | null; kind: BurialKind | null; buriedOn: string | null; restYears: number | null; restUntil: string | null }[];
  /** Grants and extensions these claims come from, oldest first. */
  rights: { kind: 'granted' | 'extended'; from: string | null; oldEnd: string | null; newEnd: string; steps: ExtensionStep[] }[];
  lines: (FeeLine & { unit: TariffUnit; taxText: string | null })[];
  totalCents: number;
  legalBasis: string[];
  intro: string;
  remedy: string;
  paymentDays: number | null;
  demo: boolean;
}
/** Frozen when the notice is issued; the PDF is made from it once and stored. A draft has no number. */
export interface NoticeSnapshot extends NoticeContent {
  number: string | null;
  issuedOn: string;
  dueOn: string | null;
  signatory: string;
}

/** The content with number, days and name, the placeholders of the operator's texts filled. */
export function noticeSnapshot(c: NoticeContent, own: Pick<NoticeSnapshot, 'number' | 'issuedOn' | 'dueOn' | 'signatory'>): NoticeSnapshot {
  const values = {
    name: c.recipient[0] ?? '', grab: c.grave.number, friedhof: c.grave.cemetery, traeger: c.sender.name, bescheid: own.number ?? '(Nummer)', summe: euro(c.totalCents), faellig: own.dueOn ? formatDate(own.dueOn) : '(Tag)',
    posten: ITEMS_MARK,
  };
  return { ...c, ...own, intro: fillText(c.intro, values), remedy: fillText(c.remedy, values) };
}

const euro = (cents: number) => (cents / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
const longDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const span = (...parts: [number, string, string][]) => parts.filter(([n]) => n > 0).map(([n, one, many]) => count(n, one, many)).join(' und ');
const duration = (months: number) => span([Math.floor(months / 12), 'Jahr', 'Jahre'], [months % 12, 'Monat', 'Monate']) || '–';
const UNIT: Record<TariffUnit, string> = { once: '', place: ' je Stelle', year: ' je Jahr', place_year: ' je Stelle und Jahr' };
const ROUND = {
  half_year: 'Ein Rest von mehr als sechs Monaten zählt als volles Jahr, ein Rest bis zu sechs Monaten zählt nicht.',
  up: 'Ein angefangenes Jahr zählt als volles Jahr.',
  months: 'Berechnet werden volle Monate.',
} as const;

/** What happened, in whole sentences. */
export function whatHappened(s: NoticeContent): string {
  const at = `im Grab ${s.grave.number} (${s.grave.type})`;
  const burials = s.burials.filter((b) => b.buriedOn).map((b) => {
    const who = `${b.kind === 'urn' ? 'die Urne' : 'der Sarg'}${b.name ? ` von ${b.name}` : ''}`;
    const rest = b.restUntil ? ` Die ${s.restWord} ${b.restYears ? `dauert ${count(b.restYears, 'Jahr', 'Jahre')} und ` : ''}endet am ${longDay(b.restUntil)}.` : '';
    return `Am ${longDay(b.buriedOn!)} wurde ${at} ${who} beigesetzt.${rest}`;
  });
  const rights = s.rights.map((r) => r.kind === 'granted'
    ? `Das Nutzungsrecht${burials.length ? '' : ` am Grab ${s.grave.number}`} ${r.from ? `beginnt am ${longDay(r.from)} und ` : ''}endet am ${longDay(r.newEnd)}.`
    : `Das Nutzungsrecht${burials.length ? ' wurde deshalb' : ` am Grab ${s.grave.number} wurde`} bis zum ${longDay(r.newEnd)} verlängert.`);
  return [...burials, ...rights].join(' ');
}

/** The dates of the drawing in words, and how the missing time was counted. */
function caption(s: NoticeContent, d: Drawing): string {
  const steps = s.rights.flatMap((r) => r.steps);
  const gap = steps.find((x) => x.kind === 'gap');
  const round = steps.find((x) => x.kind === 'round');
  return [
    d.end && `Über der Linie: das Nutzungsrecht${d.added ? `, bisher bis ${formatDate(d.end)}, verlängert bis ${formatDate(d.added)}` : ` bis ${formatDate(d.end)}`}.`,
    d.rests.length > 0 && `Unter der Linie: die ${s.restWord} bis ${d.rests.map((r) => formatDate(r.to)).join(' und ')}.`,
    gap && (gap.years > 0 || gap.days > 0) && `Dem Nutzungsrecht fehlten ${span([gap.years, 'Jahr', 'Jahre'], [gap.days, 'Tag', 'Tage'])}.`,
    round && ROUND[round.round],
  ].filter(Boolean).join(' ');
}

export interface Drawing { from: string | null; end: string | null; added: string | null; rests: { from: string | null; to: string; kind: BurialKind | null }[] }
/** The ground line of this notice, null when no period belongs to it. */
function drawingOf(s: NoticeContent): Drawing | null {
  const first = s.rights[0];
  const last = s.rights.at(-1);
  const end = first ? (first.kind === 'granted' ? first.newEnd : first.oldEnd) : null;
  const rests = s.burials.filter((b) => b.buriedOn && b.restUntil).map((b) => ({ from: b.buriedOn!, to: b.restUntil!, kind: b.kind }));
  return end || rests.length ? { from: first?.kind === 'granted' ? first.from : null, end, added: end && last!.newEnd > end ? last!.newEnd : null, rests } : null;
}

const mm = (v: number) => (v * 72) / 25.4;
const INK = '#221b1d';
const MUTED = '#62565b';
const RIGHT = '#84295f';
const ADDED = '#f3e0eb';
const REST = '#624a3c';
const PLATE = '#fcfbfd';

/**
 * The fee notice as a letter (DESIGN.md "PDF"): address in the DIN 5008 form B window, the operator's name on top, the product's
 * name nowhere. Order: what happened, the drawing, how time is rounded, the items, amount and day, legal basis, remedy, name.
 */
export function renderNotice(s: NoticeSnapshot, opts: { draft?: boolean } = {}): Promise<Buffer> {
  const title = s.number ? `Gebührenbescheid ${s.number}` : 'Gebührenbescheid, Entwurf';
  const doc = new PDFDocument({ size: 'A4', lang: 'de-DE', bufferPages: true, margins: { top: mm(20), left: mm(25), right: mm(20), bottom: mm(25) }, info: { Title: title, Author: s.sender.name } });
  doc.registerFont('text', FONT).registerFont('bold', FONT_BOLD);
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => doc.on('end', () => resolve(Buffer.concat(chunks))).on('error', reject));

  const left = mm(25);
  const width = doc.page.width - left - mm(20);
  const bottom = doc.page.height - mm(25);
  const place = [s.sender.postalCode, s.sender.city].filter(Boolean).join(' ');
  const room = (h: number) => { if (doc.y + h > bottom) doc.addPage(); };
  const say = (text: string, o: { font?: string; size?: number; color?: string; gap?: number } = {}) => {
    doc.font(o.font ?? 'text').fontSize(o.size ?? 10.5).fillColor(o.color ?? INK).text(text, left, doc.y, { width, lineGap: 1.5 });
    doc.y += o.gap ?? 7;
  };
  const paragraphs = (text: string) => text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).forEach((p) => say(p));

  // ---- Head
  doc.font('bold').fontSize(15).fillColor(INK).text(s.sender.name, left, mm(14), { width, height: mm(26), ellipsis: true });
  oneLine(doc.font('text').fillColor(MUTED), [s.sender.name, s.sender.street, place].filter(Boolean).join(' · '), left, mm(47), 7.5, mm(85));
  doc.fontSize(10.5).fillColor(INK).text(s.recipient.join('\n'), left, mm(53), { width: mm(80), lineGap: 1 });
  let y = mm(50);
  for (const [k, v] of [['Bescheid', s.number ?? 'Entwurf'], ['Grab', s.grave.number], ['Friedhof', s.grave.cemetery], ['Datum', formatDate(s.issuedOn)], ['Auskunft', s.signatory]] as const) {
    doc.fillColor(MUTED).text(k, mm(122), y, { width: mm(20) });
    doc.fillColor(INK).text(v, mm(142), y, { width: doc.page.width - mm(162) });
    y = doc.y + 2;
  }
  doc.font('bold').fontSize(20).text('Gebührenbescheid', left, Math.max(mm(93), y + 8), { width });
  doc.y += 8;

  // ---- Introduction, what happened, the drawing
  const [before, ...after] = s.intro.split(ITEMS_MARK);
  paragraphs(before!);
  const happened = whatHappened(s);
  if (happened) say(happened);
  const drawing = drawingOf(s);
  if (drawing) {
    const h = 24;
    room(h * (1 + drawing.rests.length) + 60);
    drawGroundLine(doc, drawing, left, width, h, s.restWord);
    say(caption(s, drawing), { size: 9.5, color: MUTED, gap: 10 });
  }

  // ---- Items and total
  drawTable(doc, {
    fontSize: 10,
    columns: [{ title: 'Gebühr', width: width - 312 }, { title: 'Zeit', width: 72 }, { title: 'Stellen', width: 45, align: 'right' }, { title: 'Satz', width: 130, align: 'right' }, { title: 'Betrag', width: 65, align: 'right' }],
    rows: s.lines.map((l) => ({
      cells: [
        [l.text, l.taxText, l.overrideReason && `Abweichend festgesetzt: ${l.overrideReason}`].filter(Boolean).join('\n'),
        l.unit === 'year' || l.unit === 'place_year' ? duration(l.months) : '',
        l.unit === 'place' || l.unit === 'place_year' ? String(l.places) : '',
        `${euro(l.unitCents)}${UNIT[l.unit]}`,
        euro(l.amountCents),
      ],
    })),
  });
  room(60);
  doc.y += 8;
  const top = doc.y;
  doc.font('bold').fontSize(14).fillColor(INK).text('Festgesetzte Gebühr', left + 3, top, { width: width / 2 });
  doc.text(euro(s.totalCents), left + width / 2, top, { width: width / 2 - 3, align: 'right' });
  doc.y += 12;

  // ---- Payment, legal basis, remedy, name
  doc.font('text').fontSize(10.5).text(`Bitte zahlen Sie ${euro(s.totalCents)} bis zum `, left, doc.y, { width, continued: true }).font('bold').text(s.dueOn ? formatDate(s.dueOn) : '(Tag fehlt)', { continued: true }).font('text').text('.');
  doc.y += 8;
  paragraphs(after.join(''));
  if (s.legalBasis.length) say(`Rechtsgrundlage: ${s.legalBasis.join('; ')}`);
  doc.font('text').fontSize(10.5);
  // The name never stands alone on a page.
  room(Math.min(doc.heightOfString(s.remedy, { width, lineGap: 1.5 }) + 80, bottom - mm(20)));
  say('Rechtsbehelfsbelehrung', { font: 'bold', gap: 2 });
  paragraphs(s.remedy);
  room(46);
  doc.y += 6;
  say(`Im Auftrag\n${s.signatory}`);

  // ---- Foot and marks on every page
  const pages = doc.bufferedPageRange().count;
  const footer = [s.sender.name, s.sender.street, place, s.sender.email].filter(Boolean).join(' · ');
  for (let i = 0; i < pages; i++) {
    doc.switchToPage(i);
    const at = doc.page.height - mm(16);
    // Below the margin pdfkit would start a new page.
    doc.page.margins.bottom = 0;
    doc.moveTo(left, at - 5).lineTo(left + width, at - 5).lineWidth(0.5).strokeColor('#d2ced6').stroke();
    oneLine(doc.font('text').fillColor(MUTED), footer, left, at, 8, width - 70);
    doc.fontSize(8).text(`Seite ${i + 1} von ${pages}`, left + width - 70, at, { width: 70, align: 'right' });
    const mark = opts.draft ? 'ENTWURF' : s.demo ? 'DEMO' : null;
    if (mark) {
      doc.save().rotate(-35, { origin: [doc.page.width / 2, doc.page.height / 2] }).font('bold').fontSize(90).fillColor(INK).opacity(0.1)
        .text(mark, 0, doc.page.height / 2 - 60, { width: doc.page.width, align: 'center' }).restore().opacity(1);
    }
  }
  doc.end();
  return done;
}

/** Above the line the right of use, the added time outlined so it survives a black and white printer; below it one bar per burial. */
export function drawGroundLine(doc: PDFKit.PDFDocument, d: Drawing, left: number, width: number, h: number, restWord: RestWord) {
  const days = [d.end, d.added, ...d.rests.flatMap((r) => [r.from, r.to])].filter((x): x is string => !!x).sort();
  const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
  const a = ms(`${Number(days[0]!.slice(0, 4)) - 1}-01-01`);
  const b = ms(`${Number(days.at(-1)!.slice(0, 4)) + 1}-12-31`);
  const x = (day: string) => left + Math.max(0, (ms(day) - a) / (b - a)) * width;
  const bar = (from: number, to: number, y: number, fill: string, ink: string, label: string) => {
    doc.rect(from, y, to - from, h).fill(fill);
    doc.font('bold').fontSize(9.5);
    // A label that does not fit is left out: the caption carries every date.
    if (doc.widthOfString(label) <= to - from - 12) doc.fillColor(ink).text(label, from + 6, y + h / 2 - 6, { lineBreak: false });
  };
  let y = doc.y + 4;
  if (d.end) {
    const start = d.from ? x(d.from) : left;
    bar(start, x(d.end), y, RIGHT, PLATE, `${d.added ? 'bisher ' : 'Nutzungsrecht '}bis ${formatDate(d.end)}`);
    if (d.added) {
      bar(x(d.end), x(d.added), y, ADDED, INK, `Verlängerung bis ${formatDate(d.added)}`);
      doc.rect(x(d.end) + 0.75, y + 0.75, x(d.added) - x(d.end) - 1.5, h - 0.75).lineWidth(1.5).strokeColor(RIGHT).stroke();
    }
    y += h;
  }
  doc.rect(left, y, width, 2.25).fill(INK);
  y += 2.25;
  for (const r of d.rests) {
    bar(r.from ? x(r.from) : left, x(r.to), y, REST, PLATE, `${restWord}${r.kind === 'urn' ? ' der Urne' : ''} bis ${formatDate(r.to)}`);
    y += h + 3;
  }
  doc.x = left;
  doc.y = y + 6;
}

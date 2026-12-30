import PDFDocument from 'pdfkit';
import { formatDate } from '../../../shared/dates.ts';
import { csvCell } from '../../exports/full.ts';
import { FONT, FONT_BOLD } from '../letter.ts';
import { drawTable } from '../table.ts';

export interface RegisterPaper {
  operator: string;
  heading: string;
  /** Cemetery, period, day of printing. */
  lines: string[];
  columns: [title: string, width: number][];
  rows: string[][];
  /** Printed instead of the table when there is no row. */
  empty: string;
  /** Drawn below the table. */
  below?: (doc: PDFKit.PDFDocument, left: number, width: number) => void;
  demo?: boolean;
}

/** Burial register and grave directory on paper: A4 landscape, head on every page, numbered pages. German, without the name of the product. */
export function renderRegister(p: RegisterPaper): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margins: { top: 40, left: 40, right: 40, bottom: 50 }, bufferPages: true, info: { Title: p.heading, Author: p.operator } });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => doc.on('end', () => resolve(Buffer.concat(chunks))).on('error', reject));
  doc.registerFont('text', FONT).registerFont('bold', FONT_BOLD);

  doc.font('bold').fontSize(9).fillColor('#62565b').text(p.demo ? `${p.operator} · DEMO, erfundene Angaben` : p.operator);
  doc.font('bold').fontSize(16).fillColor('#221b1d').text(p.heading);
  doc.font('text').fontSize(9.5).text(p.lines.join(' · '));
  doc.moveDown(1);
  if (p.rows.length) drawTable(doc, { columns: p.columns.map(([title, width]) => ({ title, width })), rows: p.rows.map((cells) => ({ cells })), fontSize: 8 });
  else doc.font('text').fontSize(10.5).text(p.empty);
  p.below?.(doc.moveDown(1.5), 40, doc.page.width - 80);

  const { start, count } = doc.bufferedPageRange();
  for (let i = start; i < start + count; i++) {
    doc.switchToPage(i);
    // Below the margin pdfkit would begin a new page.
    doc.page.margins.bottom = 0;
    doc.font('text').fontSize(8).fillColor('#62565b').text(`${p.heading}, ${p.lines[0]} · Seite ${i - start + 1} von ${count}`, 40, doc.page.height - 32, { width: doc.page.width - 80, align: 'right', lineBreak: false });
  }
  doc.end();
  return done;
}

/** Semicolons and a byte order mark, as spreadsheets in Germany expect them. */
export const toCsv = (head: string[], rows: string[][]) => Buffer.from(`\uFEFF${[head, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n')}\r\n`, 'utf8');

/** German words for the columns of an entry, for "alt → neu" in the printed register. */
export const COLUMN_WORDS: Record<string, string> = {
  grave_id: 'Grab', place_no: 'Stelle', kind: 'Art', last_name: 'Nachname', first_names: 'Vornamen', birth_name: 'Geburtsname', sex: 'Geschlecht', birth_date: 'Geburtstag', birth_text: 'Geburtstag, wie geschrieben', birth_place: 'Geburtsort',
  died_on: 'Todestag', died_text: 'Todestag, wie geschrieben', death_place: 'Sterbeort', last_address: 'Letzte Anschrift', religion: 'Religion', infectious: 'Infektionshinweis', death_at: 'Todeszeit', established_at: 'Tod festgestellt', cremated_on: 'Eingeäschert',
  buried_on: 'Tag der Beisetzung', buried_text: 'Tag der Beisetzung, wie geschrieben', buried_time: 'Uhrzeit', first_buried_on: 'Erste Beisetzung', rest_years: 'Jahre der Ruhezeit', rest_until: 'Ende der Ruhezeit', rest_source: 'Quelle der Ruhezeit',
  proof_kind: 'Nachweis', proof_shown_on: 'Nachweis vorgelegt', proof_seen_by: 'Nachweis gesehen von', registry_office: 'Standesamt', registry_number: 'Nummer des Standesamts', announced_on: 'Angemeldet',
  removed_on: 'Umgebettet', removed_to: 'Umgebettet nach', removal_authority: 'Behörde', removal_reference: 'Aktenzeichen', removal_decided_on: 'Entscheidung vom', exceptions: 'Ausnahmen',
};
const VALUE_WORDS: Record<string, string> = { coffin: 'Sarg', urn: 'Urne', female: 'weiblich', male: 'männlich', diverse: 'divers', none: 'ohne Angabe', registered: 'Sterbefall beurkundet', deferred: 'Beurkundung zurückgestellt', permit: 'Genehmigung der Behörde', medical: 'Ärztliche Bescheinigung', true: 'ja', false: 'nein' };
/** A stored value as someone would write it. */
export function inWords(column: string, v: unknown, timeZone: string): string {
  if (v === null || v === undefined || v === '') return 'leer';
  if (typeof v === 'object') return JSON.stringify(v);
  const s = String(v);
  if (/_at$/.test(column)) return new Date(s).toLocaleString('de-DE', { timeZone, dateStyle: 'medium', timeStyle: 'short' });
  if (/^\d{4}-\d\d-\d\d$/.test(s)) return formatDate(s);
  if (['kind', 'sex', 'proof_kind', 'infectious'].includes(column)) return VALUE_WORDS[s] ?? s;
  return column === 'buried_time' ? s.slice(0, 5) : s;
}

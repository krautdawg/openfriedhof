import { crc32, inflateRawSync } from 'node:zlib';
import { IMPORT_MAX_BYTES, IMPORT_MAX_ROWS } from '../../../shared/friedhof/imports.ts';
import { Problem } from '../../http/problem.ts';
import { all, damaged, elements, readXml, type XmlNode } from './xml.ts';

/**
 * CSV, XLSX and ODS as rows of text (design §4, step 1). The reader follows openbetreuung/src/server/betreuung/import and
 * takes one chosen sheet. The file is hostile until read: every size is bounded, and a formula is only its stored value.
 */
export interface ListRow { /** Line as the spreadsheet or the editor counts it. */ line: number; cells: string[] }
export interface ReadList { /** Empty for a CSV file. */ sheets: string[]; sheet: string | null; rows: ListRow[] }

/** Unpacked parts of a workbook: 20,000 rows of 15 cells need about 25 MB of XML. */
const MAX_UNPACKED = 80 * 1024 * 1024;
const MAX_ENTRIES = 1000;
const MAX_SHEETS = 100;
const MAX_COLUMNS = 200;
/** Text of all cells: a shared string or a repeated row costs a few bytes in the file, but every time in the database. */
const MAX_CHARS = 20 * 1024 * 1024;
/** Titles and the header may stand above the rows that count. */
const ROOM_ABOVE = 50;

export const tooLarge = () => new Problem(413, 'list-too-large', 'Die Liste ist zu groß.', 'Möglich sind 10 MB, 20.000 Zeilen und 200 Spalten. Teil sie in mehrere Dateien. Es wurde nichts eingetragen.');
const locked = () => new Problem(422, 'locked-list', 'Diese Datei lässt sich nicht öffnen.', 'Sie hat ein Passwort oder das alte Format XLS. Speichere sie in Excel oder LibreOffice ohne Passwort als XLSX, ODS oder CSV. Es wurde nichts eingetragen.');
export const notAList = () => new Problem(422, 'not-a-list', 'Das ist keine Liste, die wir lesen können.', 'Möglich sind CSV, XLSX und ODS mit einer Zeile Überschriften. Es wurde nichts eingetragen.');

export function readList(bytes: Buffer, sheet?: string): ReadList {
  if (bytes.length > IMPORT_MAX_BYTES) throw tooLarge();
  // The old Office container: .xls, and every XLSX with a password.
  if (bytes.toString('hex', 0, 8) === 'd0cf11e0a1b11ae1') throw locked();
  if (bytes.toString('latin1', 0, 4) !== 'PK\u0003\u0004') return { sheets: [], sheet: null, rows: csvRows(decode(bytes)) };
  try {
    const read = unzip(bytes);
    if (read('META-INF/manifest.xml')?.includes('encryption-data')) throw locked();
    const ods = read('content.xml');
    return ods === undefined ? xlsx(read, sheet) : odsList(ods, sheet);
  } catch (e) {
    // Reading past the end of the archive.
    if (e instanceof RangeError) throw damaged();
    throw e;
  }
}

/** UTF-8 with or without BOM, Excel's "Unicode text", else Windows-1252. */
function decode(bytes: Buffer): string {
  let text: string;
  try {
    text = new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : 'utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes);
  }
  // A PDF, a picture or another binary file.
  if (text.includes('\0') || text.startsWith('%PDF-')) throw notAList();
  return text;
}

/** Collects the filled rows of the chosen sheet and keeps them inside the limits. */
class Rows {
  readonly list: ListRow[] = [];
  private chars = MAX_CHARS;
  add(line: number, cells: string[]) {
    const clean = cells.map((c) => c.replace(/\s+/g, ' ').trim());
    if (!clean.some(Boolean)) return;
    this.chars -= clean.reduce((n, c) => n + c.length, 0);
    if (clean.length > MAX_COLUMNS || this.list.length >= IMPORT_MAX_ROWS + ROOM_ABOVE || this.chars < 0) throw tooLarge();
    this.list.push({ line, cells: clean });
  }
}

// ---- CSV
/** The separator that occurs most often outside quotes; names with a comma do not beat the semicolons of a German Excel. */
function separatorOf(text: string) {
  const bare = text.slice(0, 50_000).replace(/"[^"]*"/g, '');
  return [';', '\t', ',', '|'].map((s) => [s, bare.split(s).length] as const).reduce((a, b) => (b[1] > a[1] ? b : a))[0];
}
/** RFC 4180 with any separator. Quotes count only at the start of a cell; the line is the one a text editor shows. */
function csvRows(text: string): ListRow[] {
  const separator = separatorOf(text);
  const out = new Rows();
  let [line, start, cell, quoted] = [1, 1, '', false];
  let cells: string[] = [];
  const endCell = () => {
    if (cells.length === MAX_COLUMNS) throw tooLarge();
    cells.push(cell);
    cell = '';
  };
  const endRow = () => { endCell(); out.add(start, cells); cells = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    const newline = c === '\n' || (c === '\r' && text[i + 1] !== '\n');
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === separator) endCell();
    else if (newline) endRow();
    else if (c !== '\r') cell += c;
    if (newline) {
      line++;
      if (!quoted) start = line;
    }
  }
  if (quoted) throw new Problem(422, 'unreadable-line', `Zeile ${start} der Datei lässt sich nicht lesen.`, 'Ein Anführungszeichen ist nicht geschlossen. Es wurde nichts eingetragen.', { line: start });
  if (cell !== '' || cells.length) endRow();
  return out.list;
}

// ---- Workbooks
type Read = (name: string) => string | undefined;
/** Reads entries of a ZIP archive by name; together they may not unpack to more than the bound. */
function unzip(b: Buffer): Read {
  const end = b.lastIndexOf('PK\u0005\u0006');
  if (end < 0) throw damaged();
  const count = b.readUInt16LE(end + 10);
  if (count > MAX_ENTRIES) throw tooLarge();
  const entries = new Map<string, number>();
  for (let i = 0, p = b.readUInt32LE(end + 16); i < count; i++) {
    if (b.readUInt32LE(p) !== 0x02014b50) throw damaged();
    const name = p + 46;
    entries.set(b.toString('utf8', name, name + b.readUInt16LE(p + 28)), p);
    p = name + b.readUInt16LE(p + 28) + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  let left = MAX_UNPACKED;
  return (name) => {
    const p = entries.get(name);
    if (p === undefined) return undefined;
    if (b.readUInt16LE(p + 8) & 1) throw locked();
    const local = b.readUInt32LE(p + 42);
    const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    const packed = b.subarray(start, start + b.readUInt32LE(p + 20));
    let data = packed;
    if (b.readUInt16LE(p + 10) !== 0) {
      try {
        data = inflateRawSync(packed, { maxOutputLength: Math.max(left, 1) });
      } catch (e) {
        throw (e as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ? tooLarge() : damaged();
      }
    }
    left -= data.length;
    if (left < 0) throw tooLarge();
    if (crc32(data) !== b.readUInt32LE(p + 16)) throw damaged();
    return decode(data);
  };
}

/** The sheet asked for, or the first one. */
function pick(names: string[], wanted: string | undefined) {
  if (!names.length || names.length > MAX_SHEETS) throw names.length ? tooLarge() : notAList();
  const index = wanted === undefined ? 0 : names.indexOf(wanted);
  if (index < 0) throw new Problem(422, 'sheet-missing', 'Dieses Tabellenblatt gibt es in der Datei nicht.', undefined, { sheets: names });
  return index;
}

/** Days since 1970 as a German day, without the time. */
function dayText(days: number) {
  const [y, m, d] = new Date(Math.floor(days) * 86_400_000).toISOString().slice(0, 10).split('-');
  return `${d}.${m}.${y}`;
}
const isoText = (iso: string) => (/^\d{4}-\d\d-\d\d/.test(iso) ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : iso);
/** Spreadsheets keep 12.3 as 12.300000000000001. */
const numberText = (raw: string) => (raw !== '' && Number.isFinite(Number(raw)) ? String(Number(Number(raw).toPrecision(12))).replace('.', ',') : raw);
const isDateFormat = (id: number, code = '') => (id >= 14 && id <= 17) || id === 22 || /[dy]/i.test(code.slice(0, 255).replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''));

/** Text of a shared or inline string; formatted text comes in several runs. */
const runs = (n: XmlNode) => n.children.flatMap((c) => (c.name === 't' ? [c] : c.name === 'r' ? all(c, 't') : [])).map((t) => t.text).join('');
/** "BC12" → 54 */
const columnOf = (ref: string) => {
  const letters = /^[A-Z]{1,3}/.exec(ref)?.[0];
  return letters ? [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : null;
};
function put(cells: string[], column: number, value: string) {
  if (!value.trim()) return;
  if (column >= MAX_COLUMNS) throw tooLarge();
  while (cells.length < column) cells.push('');
  cells[column] = value;
}

function xlsx(read: Read, wanted: string | undefined): ReadList {
  const book = read('xl/workbook.xml');
  if (book === undefined) throw notAList();
  const workbook = readXml(book);
  const parts = all(readXml(read('xl/_rels/workbook.xml.rels') ?? '<r/>'), 'Relationship').map((r) => r.attrs);
  const part = (is: (r: Record<string, string>) => boolean | undefined) => {
    const target = parts.find(is)?.Target;
    return target && read(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  };
  const tabs = all(workbook, 'sheets/sheet').map((s) => s.attrs);
  const sheets = tabs.map((s) => s.name ?? '');
  const index = pick(sheets, wanted);
  const strings = [...elements(part((r) => r.Type?.endsWith('/sharedStrings')) || '', 'si')].map((s) => runs(readXml(s)));
  const styles = readXml(part((r) => r.Type?.endsWith('/styles')) || '<styleSheet/>');
  const formats = new Map(all(styles, 'numFmts/numFmt').map((f) => [f.attrs.numFmtId, f.attrs.formatCode]));
  const dates = all(styles, 'cellXfs/xf').map(({ attrs: { numFmtId } }) => isDateFormat(Number(numFmtId), formats.get(numFmtId)));
  const mac = /^(1|true)$/.test(all(workbook, 'workbookPr')[0]?.attrs.date1904 ?? '');
  /** Excel counts a 29 February 1900 that never was, so its days before March 1900 are one off; on old Macs day 0 is 1904-01-01. */
  const serialDay = (n: number) => dayText(mac ? n - 24_107 : n - (n < 60 ? 25_568 : 25_569));
  const value = (c: XmlNode) => {
    const v = all(c, 'v')[0]?.text.trim() ?? '';
    switch (c.attrs.t ?? 'n') {
      case 's': {
        const text = strings[Number(v)];
        if (text === undefined) throw damaged();
        return text;
      }
      case 'inlineStr': return all(c, 'is').map(runs).join('');
      case 'd': return isoText(v);
      // Excel knows days up to the year 9999.
      case 'n': return dates[Number(c.attrs.s ?? 0)] && Number(v) >= 1 && Number(v) < 2_958_466 ? serialDay(Number(v)) : numberText(v);
      default: return v;
    }
  };
  const xml = part((r) => r.Id === Object.entries(tabs[index]!).find(([k]) => k.endsWith(':id'))?.[1]);
  if (!xml) throw damaged();
  const out = new Rows();
  let line = 0;
  for (const text of elements(xml, 'row')) {
    const row = readXml(text);
    line = row.attrs.r ? Number(row.attrs.r) : line + 1;
    if (!(line > 0)) throw damaged();
    const cells: string[] = [];
    let column = -1;
    for (const c of all(row, 'c')) {
      column = columnOf(c.attrs.r ?? '') ?? column + 1;
      put(cells, column, value(c));
    }
    out.add(line, cells);
  }
  return { sheets, sheet: sheets[index]!, rows: out.list };
}

const repeated = (n: XmlNode, name: string) => {
  const times = Number(n.attrs[name] ?? 1);
  if (!Number.isSafeInteger(times) || times < 1) throw damaged();
  return times;
};
function odsValue(c: XmlNode) {
  switch (c.attrs['office:value-type']) {
    case 'date': return isoText(c.attrs['office:date-value'] ?? '');
    case 'float': return numberText(c.attrs['office:value'] ?? '');
    default: return all(c, 'p').map((p) => p.text).join(' ');
  }
}
function odsList(xml: string, wanted: string | undefined): ReadList {
  // Links and formatting inside a cell go, their words stay in place; comments on cells are not part of the list.
  const plain = xml.replace(/<text:(?:s|tab|line-break)\b[^<>]*>/g, ' ').replace(/<\/?text:(?:span|a)\b[^<>]*>/g, '');
  const tables = [...elements(plain, 'table')];
  const sheets = tables.map((t) => readXml(`${t.slice(0, t.indexOf('>')).replace(/\/$/, '')}/>`).attrs['table:name'] ?? '');
  const index = pick(sheets, wanted);
  const out = new Rows();
  let line = 1;
  for (const text of elements(tables[index]!, 'table-row')) {
    const row = readXml(text);
    const cells: string[] = [];
    let column = 0;
    for (const c of row.children) {
      if (c.name !== 'table-cell' && c.name !== 'covered-table-cell') continue;
      const value = odsValue(c);
      const next = column + repeated(c, 'table:number-columns-repeated');
      if (value.trim()) for (; column < next; column++) put(cells, column, value);
      column = next;
    }
    const times = repeated(row, 'table:number-rows-repeated');
    // Two equal rows one below the other are one repeated row.
    if (cells.length) for (let i = 0; i < times; i++) out.add(line + i, cells);
    line += times;
  }
  return { sheets, sheet: sheets[index]!, rows: out.list };
}

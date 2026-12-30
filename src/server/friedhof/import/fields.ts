import { addDays } from '../../../shared/dates.ts';
import type { BurialKind, ImportLayout } from '../../../shared/friedhof/common.ts';
import { IMPORT_MAX_ROWS, MAX_BURIALS_PER_ROW, type BurialField, type GraveField } from '../../../shared/friedhof/imports.ts';
import { notAList, tooLarge, type ListRow } from './read.ts';

/** From cells to meaning (design §4, steps 2 to 5): the header, what its words stand for, days, kinds. Nothing is guessed about a value. */

const plain = (s: string) => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');
/** "2. Verstorbener", "beigesetzt 2" → the word without punctuation, and the 2. */
function wordOf(header: string) {
  const s = plain(header);
  const index = Number(/^\s*(\d)\s*\.?\s*\D|\D\s*(\d)\s*\.?\s*$/.exec(s)?.slice(1).find(Boolean) ?? 0);
  return { word: s.replace(/[^a-z]/g, ''), index: index <= MAX_BURIALS_PER_ROW ? index : 0 };
}

/** Words of the header, the surer ones first; the first column that fits gets the field. */
const GRAVE_WORDS: [RegExp, GraveField][] = [
  [/^grab(stelle|bezeichnung)?$/, 'number'], [/^(grab|stellen)(nr|nummer|kennung)$/, 'number'],
  [/^(grab)?(feld|abteilung|quartier)$/, 'section'],
  [/^(grab(art|typ|stellenart)|art(des)?grab(es)?)$/, 'type'],
  [/^((anzahl)?(grab)?stellen(zahl)?|breite)$/, 'places'],
  [/^(status|zustand|belegung|belegt)$/, 'occupancy'],
  [/^(bemerkung(en)?|notiz(en)?|hinweise?|anmerkung(en)?)$/, 'note'],
  [/^(nutzungs?(recht)?|rechts?|pacht)(beginn|von|ab|seit|start)$|^erwerb(am|sdatum)?$/, 'rightStartsOn'],
  [/^(nutzungs?(recht|zeit)?|rechts?|pacht)(bis|ende|ablauf)$|^ablauf(datum)?$/, 'rightEndsOn'],
  [/^(laengste|letzte)?(ruhe(zeit|frist)?)(bis|ende|ablauf)?$/, 'restUntil'],
  [/^(nutzungsber(echtigte?r?)?|nutzer|berechtigte?r?|paechter|inhaber)(name)?$/, 'holderName'],
  [/^(strasse|anschrift|adresse)(hausnr|hausnummer|nr|undhausnummer|undnr)?$/, 'holderStreet'],
  [/^(plzort|plzundort|plzwohnort)$/, 'holderPlace'], [/^(plz|postleitzahl)$/, 'holderPostalCode'], [/^(ort|wohnort)$/, 'holderCity'],
];
const BURIAL_WORDS: [RegExp, BurialField][] = [
  [/^(der|die)?(verstorbener?|bestatteter?|beigesetzter?|tote)(name)?$|^namede[sr]verstorbenen$/, 'name'],
  [/^(geburtsname|geborene|gebname)$/, 'birthName'],
  [/^(geb|geburtsdatum|geburtstag|geborenam|geboren|gebdatum|gebam)$/, 'birthDate'],
  [/^(gest|gestorben(am)?|sterbedatum|sterbetag|todestag|todesdatum|verstorbenam)$/, 'diedOn'],
  [/^(beigesetzt(am)?|beisetzung(sdatum|stag|am)?|bestattet(am)?|bestattung(sdatum|stag|am)?|begraben(am)?|beerdigt(am)?)$/, 'buriedOn'],
  [/^(sargurne|art|bestattungsart|beisetzungsart|artder(beisetzung|bestattung))$/, 'kind'],
  [/^(lfdnr|laufendenummer|registernr|registernummer|nrimregister)$/, 'legacyNo'],
];
const NAMES: [RegExp, 'name' | 'lastName' | 'firstName'][] = [[/^(nachname|familienname|zuname)$/, 'lastName'], [/^(vorname|vornamen|rufname)$/, 'firstName'], [/^name$/, 'name']];

/** The proposal for a header line. "Name" is the holder in a list of graves and the deceased in a list of burials. */
export function guessColumns(header: string[], layout: ImportLayout): Record<string, string> {
  const words = header.map((h) => ({ h, ...wordOf(h) }));
  const has = (re: RegExp) => words.some((w) => re.test(w.word));
  const out: Record<string, string> = {};
  const taken = new Set<string>();
  const give = (h: string, field: string) => {
    if (out[h] || taken.has(field)) return;
    out[h] = field;
    taken.add(field);
  };
  for (const [re, field] of GRAVE_WORDS) for (const w of words) if (!w.index && re.test(w.word)) give(w.h, layout === 'burials' && field === 'restUntil' ? 'burial.1.restUntil' : field);
  for (const [re, field] of BURIAL_WORDS) for (const w of words) if (re.test(w.word)) give(w.h, `burial.${w.index || 1}.${field}`);
  for (const [re, field] of NAMES) {
    for (const w of words) {
      if (!re.test(w.word)) continue;
      // Beside a column of its own for the first name, "Name" is the last name.
      const part = field === 'name' && has(/^(vorname|vornamen)$/) ? 'lastName' : field;
      if (w.index || layout === 'burials') give(w.h, `burial.${w.index || 1}.${part === 'firstName' ? 'firstNames' : part}`);
      else give(w.h, part === 'name' ? 'holderName' : part === 'lastName' ? 'holderLastName' : 'holderFirstName');
    }
  }
  // Without a holder an address in a list of burials is where the deceased lived.
  if (layout === 'burials' && ![...taken].some((f) => /^holder.*Name$/.test(f))) for (const [h, f] of Object.entries(out)) if (f.startsWith('holder')) delete out[h];
  return out;
}

// ---- Bank data stay outside
const BANK_HEADER = /iban|konto|^bic$|^blz$|^kto|bankverb|bankleit|bankname|^bank$|geldinstitut|kreditinstitut|sepa|mandat|lastschrift|swift/;
/** Characters of an account number in the countries next door; elsewhere only a cell that is nothing else counts. */
const IBAN_LENGTH: Record<string, number> = { DE: 22, AT: 20, CH: 21, LI: 21, LU: 20, NL: 18, BE: 16, FR: 27, DK: 18, PL: 28, CZ: 24, IT: 27, ES: 24, GB: 22 };
function isIban(s: string) {
  const v = s.replace(/ /g, '').toUpperCase();
  if (/^DE\d{20}$/.test(v)) return true; // also with a slip in the check digits
  return /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(v) && [...(v.slice(4) + v.slice(0, 4))].reduce((n, c) => Number(`${n}${parseInt(c, 36)}`) % 97, 0) === 1;
}
export const BANK_MARK = '(Bankverbindung entfernt)';
/** An account number inside other words is taken out, the words stay. */
export function withoutBank(s: string) {
  if (s.length < 15) return s;
  if (isIban(s)) return BANK_MARK;
  return s.replace(/\b([a-z]{2})\d{2}(?: ?[a-z0-9]){11,30}/gi, (m, country: string) => {
    let n = 0;
    for (let left = IBAN_LENGTH[country.toUpperCase()] ?? Infinity; left > 0; n++) {
      if (n >= m.length) return m;
      if (m[n] !== ' ') left--;
    }
    return isIban(m.slice(0, n)) ? BANK_MARK + m.slice(n) : m;
  });
}

export interface List { header: string[]; dropped: string[]; rows: { rowNo: number; raw: Record<string, string> }[] }
/** Finds the header line, names its columns and leaves out what is a bank account, before anything is stored. */
export function listOf(rows: ListRow[], layout: ImportLayout): List {
  // A title may stand above the header: the line whose words we know best, else the first with two filled cells.
  const top = rows.slice(0, 20);
  const known = top.map((r) => Object.keys(guessColumns(r.cells, layout)).length);
  const best = Math.max(...known, 0);
  const at = best >= 2 ? known.indexOf(best) : top.findIndex((r) => r.cells.filter(Boolean).length >= 2);
  if (at < 0) throw notAList();
  const body = rows.slice(at + 1);
  if (!body.length) throw notAList();
  if (body.length > IMPORT_MAX_ROWS) throw tooLarge();
  const width = Math.max(...rows.slice(at).map((r) => r.cells.length));
  const names: string[] = [];
  for (let c = 0; c < width; c++) {
    const name = withoutBank(rows[at]!.cells[c] ?? '').slice(0, 180).toWellFormed() || `Spalte ${c + 1}`;
    let free = name;
    for (let n = 2; names.includes(free); n++) free = `${name} (${n})`;
    names.push(free);
  }
  const bank = names.map((n, c) => BANK_HEADER.test(wordOf(n).word) || body.some((r) => r.cells[c] && withoutBank(r.cells[c]) === BANK_MARK));
  // Empty columns at the edge of a sheet are no columns.
  const used = names.map((_, c) => !bank[c] && (!!rows[at]!.cells[c] || body.some((r) => r.cells[c])));
  return {
    header: names.filter((_, c) => used[c]), dropped: names.filter((_, c) => bank[c]),
    rows: body.map((r) => ({ rowNo: r.line, raw: Object.fromEntries(names.flatMap((n, c) => (used[c] && r.cells[c] ? [[n, withoutBank(r.cells[c])]] : []))) })),
  };
}

// ---- Values
export type Day = { day: string } | { text: string; problem: 'date_text' | 'two_digit_year' };
/** A day that exists, or the text as written: "1989", "?", 31.02. and the filler 01.01.1900 are no days. A two-digit year is an error. */
export function dayOf(cell: string): Day {
  const s = cell.replace(/[ T]00:00(:00(\.0+)?)?$/, '');
  if (/^\d{1,2}\.\d{1,2}\.\d{2}$/.test(s)) return { text: cell, problem: 'two_digit_year' };
  const m = /^(?<d>\d{1,2})\.(?<m>\d{1,2})\.(?<y>\d{4})$/.exec(s) ?? /^(?<y>\d{4})-(?<m>\d{2})-(?<d>\d{2})$/.exec(s);
  const day = m && `${m.groups!.y}-${m.groups!.m!.padStart(2, '0')}-${m.groups!.d!.padStart(2, '0')}`;
  // addDays goes through the calendar: a day that is not in it comes back as another one. 9999 and the like stand for "no end".
  if (!day || day < '1500-01-01' || day > '2300-01-01' || day === '1900-01-01' || Number.isNaN(Date.parse(day)) || addDays(day, 0) !== day) return { text: cell, problem: 'date_text' };
  return { day };
}

export function kindOf(cell: string): BurialKind | null {
  const s = plain(cell).replace(/[^a-z]/g, '');
  if (/^(s|sarg|erde?|erd(bestattung|begraebnis)|sarg(bestattung|beisetzung))$/.test(s)) return 'coffin';
  return /^(u|urne|urnen?(bestattung|beisetzung)|feuerbestattung)$/.test(s) ? 'urn' : null;
}
/** Only these words, alone in the cell, say that nobody rests there (design §4, step 5). */
export const saysFree = (cell: string) => /^(frei|leer|unbelegt)$/i.test(cell);
export const saysAddressUnknown = (street: string) => /^((anschrift|adresse) )?(unbekannt|unbek\.)( \(?verzogen\)?)?$|^verzogen$/i.test(street);
/** "Beispiel, Otto" → both parts; without a comma the whole is the last name. */
export function nameOf(cell: string): { last: string; first: string | null } {
  const at = cell.indexOf(',');
  return at > 0 ? { last: cell.slice(0, at).trim(), first: cell.slice(at + 1).trim() || null } : { last: cell, first: null };
}
/** Cells with nothing but dashes are empty; a row without the word "frei" stays unclear anyway. */
export const cellOf = (s: string | undefined) => (s === undefined || /^[-–—\s]*$/.test(s) ? '' : s.trim());

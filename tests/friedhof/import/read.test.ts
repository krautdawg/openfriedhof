import { describe, expect, it } from 'vitest';
import { zip } from '../../../src/server/exports/zip.ts';
import { BANK_MARK, dayOf, guessColumns, kindOf, listOf, saysAddressUnknown, withoutBank } from '../../../src/server/friedhof/import/fields.ts';
import { readList } from '../../../src/server/friedhof/import/read.ts';
import { IMPORT_MAX_BYTES } from '../../../src/shared/friedhof/imports.ts';
import { csv } from './helpers.ts';

const type = (f: () => unknown) => { try { f(); return 'ok'; } catch (e) { return (e as { type?: string }).type ?? String(e); } };
const part = (name: string, data: string) => ({ name, data: Buffer.from(data) });
const xlsx = (sheet: string, more: { name: string; data: Buffer }[] = []) => zip([
  part('xl/workbook.xml', '<workbook xmlns:r="r"><sheets><sheet name="Liste" sheetId="1" r:id="rId1"/></sheets></workbook>'),
  part('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Type="x/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
  part('xl/worksheets/sheet1.xml', `<worksheet><sheetData>${sheet}</sheetData></worksheet>`), ...more,
]);
const ods = (tables: string, manifest = '') => zip([part('mimetype', 'application/vnd.oasis.opendocument.spreadsheet'), part('META-INF/manifest.xml', `<manifest>${manifest}</manifest>`),
  part('content.xml', `<office:document-content xmlns:office="o" xmlns:table="t" xmlns:text="x"><office:body><office:spreadsheet>${tables}</office:spreadsheet></office:body></office:document-content>`)]);
const td = (text: string, attrs = '') => `<table:table-cell office:value-type="string"${attrs}><text:p>${text}</text:p></table:table-cell>`;

describe('reader', () => {
  it('reads CSV with either encoding, any separator, quotes over two lines, and counts lines like an editor', () => {
    expect(readList(Buffer.from('Grab;Name\r\nA/1;"Müster; Jörg"\r\n\r\nA/2;"zwei\nZeilen ""so"""\nA/3;x', 'latin1')).rows).toEqual([
      { line: 1, cells: ['Grab', 'Name'] }, { line: 2, cells: ['A/1', 'Müster; Jörg'] }, { line: 4, cells: ['A/2', 'zwei Zeilen "so"'] }, { line: 6, cells: ['A/3', 'x'] },
    ]);
    expect(readList(Buffer.from('\ufeffGrab\tName\nA/1\tJörg', 'utf16le')).rows[1]!.cells).toEqual(['A/1', 'Jörg']);
    expect(type(() => readList(Buffer.from('Grab;Name\nA/1;"offen')))).toBe('unreadable-line');
  });

  it('reads ODS: the chosen sheet, days, repeated rows and cells, and a million empty rows at the end', () => {
    const file = ods(`<table:table table:name="Leer"/><table:table table:name="Gräber"><table:table-row>${td('Grab')}${td('Nutzung <text:span>bis</text:span>')}</table:table-row>
      <table:table-row table:number-rows-repeated="2">${td('B', ' table:number-columns-repeated="2"')}<table:table-cell office:value-type="date" office:date-value="2031-05-14T00:00:00"/></table:table-row>
      <table:table-row table:number-rows-repeated="1048000"><table:table-cell table:number-columns-repeated="1024"/></table:table-row></table:table>`);
    expect(readList(file, 'Gräber')).toEqual({ sheets: ['Leer', 'Gräber'], sheet: 'Gräber', rows: [{ line: 1, cells: ['Grab', 'Nutzung bis'] }, { line: 2, cells: ['B', 'B', '14.05.2031'] }, { line: 3, cells: ['B', 'B', '14.05.2031'] }] });
    expect(type(() => readList(file, 'Fehlt'))).toBe('sheet-missing');
  });

  it('refuses what is too large, locked, broken or no list', () => {
    expect(type(() => readList(Buffer.alloc(IMPORT_MAX_BYTES + 1, 'a')))).toBe('list-too-large');
    expect(type(() => listOf(readList(Buffer.from(`Grab;Name\n${'A;B\n'.repeat(20_001)}`)).rows, 'graves'))).toBe('list-too-large');
    expect(type(() => listOf(readList(Buffer.from(`Grab;Name\n${'A;B\n'.repeat(20_000)}`)).rows, 'graves'))).toBe('ok');
    // A few kilobytes that unpack to 100 MB, as a sheet nobody asked for and as the one that is read; and rows by repetition.
    expect(type(() => readList(xlsx(' '.repeat(100 * 1024 * 1024))))).toBe('list-too-large');
    expect(type(() => readList(ods(`<table:table table:name="A"><table:table-row table:number-rows-repeated="900000">${td('x')}</table:table-row></table:table>`)))).toBe('list-too-large');
    expect(type(() => readList(ods('<table:table table:name="A"/>', '<manifest:encryption-data/>')))).toBe('locked-list');
    expect(type(() => readList(Buffer.from('d0cf11e0a1b11ae100000000', 'hex')))).toBe('locked-list');
    expect(type(() => readList(xlsx('<row r="1"><c r="A1"><v>1</v></c></row>').subarray(0, 200)))).toBe('damaged-list');
    expect(type(() => readList(xlsx('<row r="1"><c r="A1"><v>1</v></c>')))).toBe('damaged-list');
    expect(type(() => readList(Buffer.from('%PDF-1.7 x')))).toBe('not-a-list');
    expect(type(() => listOf(readList(Buffer.from('nur ein Satz')).rows, 'graves'))).toBe('not-a-list');
  });

  it('takes the stored value of a formula, never the formula', () => {
    expect(readList(xlsx('<row r="1"><c r="A1" t="str"><f>HYPERLINK("http://x.example")</f><v>A/1</v></c><c r="C1"><v>12.300000000000001</v></c></row>')).rows).toEqual([{ line: 1, cells: ['A/1', '', '12,3'] }]);
  });
});

describe('header and values', () => {
  const list = (text: string, layout: 'graves' | 'burials' = 'graves') => listOf(readList(Buffer.from(text)).rows, layout);

  it('finds the header below a title and gives every column a name of its own', () => {
    const l = list(csv('Friedhof Beispielhausen;;;', 'Stand;2026;;', 'Grab-Nr.;Grabart;Name;Name;', 'A/1;Wahlgrab;Probe;Hanna;x'));
    expect(l.header).toEqual(['Grab-Nr.', 'Grabart', 'Name', 'Name (2)', 'Spalte 5']);
    expect(l.rows).toEqual([{ rowNo: 4, raw: { 'Grab-Nr.': 'A/1', Grabart: 'Wahlgrab', Name: 'Probe', 'Name (2)': 'Hanna', 'Spalte 5': 'x' } }]);
  });

  it('leaves bank data out: by the header, by what is in the column, and inside other words', () => {
    const l = list(csv('Grab;IBAN;Kontoinhaber;BIC;Zahlweise;Bemerkung', 'A/1;x;Probe;X;DE02 1203 0000 0000 2020 51;zahlt per DE02120300000000202051 jährlich', 'A/2;;;;;Akte 12'));
    expect(l.dropped).toEqual(['IBAN', 'Kontoinhaber', 'BIC', 'Zahlweise']);
    expect(l.header).toEqual(['Grab', 'Bemerkung']);
    expect(JSON.stringify(l)).not.toMatch(/1203/);
    expect(l.rows[0]!.raw.Bemerkung).toBe(`zahlt per ${BANK_MARK} jährlich`);
    expect(withoutBank('Lindenweg 3, 00000 Beispielhausen')).toBe('Lindenweg 3, 00000 Beispielhausen');
  });

  it('reads "Name" as the holder in a list of graves and as the deceased in a list of burials', () => {
    expect(guessColumns(['Grab', 'Name', 'Vorname'], 'graves')).toEqual({ Grab: 'number', Name: 'holderLastName', Vorname: 'holderFirstName' });
    expect(guessColumns(['Grab', 'Name', 'Vorname'], 'burials')).toEqual({ Grab: 'number', Name: 'burial.1.lastName', Vorname: 'burial.1.firstNames' });
    expect(guessColumns(['Grab', 'Name'], 'graves')).toEqual({ Grab: 'number', Name: 'holderName' });
  });

  it('guesses no day', () => {
    expect(dayOf('4.2.1921')).toEqual({ day: '1921-02-04' });
    expect(dayOf('2031-05-14 00:00:00')).toEqual({ day: '2031-05-14' });
    for (const text of ['?', '1928', '01.01.1900', '31.02.2001', '00.00.1987', 'um 1950', '31.12.9999']) expect(dayOf(text), text).toEqual({ text, problem: 'date_text' });
    expect(dayOf('04.02.21')).toEqual({ text: '04.02.21', problem: 'two_digit_year' });
    expect(['S', 'Erdbestattung', 'U', 'Urnenbeisetzung', 'x'].map(kindOf)).toEqual(['coffin', 'coffin', 'urn', 'urn', null]);
    expect(['unbekannt', 'unbekannt (verzogen)', 'verzogen', 'Unbekannter Weg 3'].map(saysAddressUnknown)).toEqual([true, true, true, false]);
  });
});

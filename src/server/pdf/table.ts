import { FONT, FONT_BOLD } from './letter.ts';

type Doc = PDFKit.PDFDocument;
export interface TableColumn {
  title: string;
  /** points; the sum should not exceed the space between the margins */
  width: number;
  align?: 'left' | 'right';
}
export interface TableOptions {
  columns: TableColumn[];
  rows: { cells: string[]; bold?: boolean }[];
  /** The carry-over after the first `n` rows, printed at the foot of a full page and again on top of the next one. */
  carry?: (n: number) => string[];
  fontSize?: number;
}

const PAD = 3;

/**
 * A table over as many pages as it needs: the head repeats on every page, a row is never split, and with `carry` each page
 * ends and starts with the carry-over. It begins at doc.y and leaves doc.y below its last row.
 * shortcut: a single row taller than a page would overflow; cells hold at most a few hundred characters.
 */
export function drawTable(doc: Doc, { columns, rows, carry, fontSize = 9 }: TableOptions) {
  doc.registerFont('table', FONT).registerFont('table-bold', FONT_BOLD);
  const left = doc.page.margins.left;
  const width = columns.reduce((n, c) => n + c.width, 0);
  const bottom = () => doc.page.height - doc.page.margins.bottom;
  const height = (cells: string[], bold: boolean) => {
    doc.font(bold ? 'table-bold' : 'table').fontSize(fontSize);
    return Math.max(...columns.map((c, i) => doc.heightOfString(cells[i] || ' ', { width: c.width - 2 * PAD }))) + 2 * PAD;
  };
  const line = (cells: string[], bold: boolean) => {
    const h = height(cells, bold);
    const y = doc.y;
    let x = left;
    columns.forEach((c, i) => {
      doc.fillColor('#221b1d').text(cells[i] ?? '', x + PAD, y + PAD, { width: c.width - 2 * PAD, align: c.align ?? 'left' });
      x += c.width;
    });
    doc.moveTo(left, y + h).lineTo(left + width, y + h).lineWidth(bold ? 0.8 : 0.3).strokeColor('#82767c').stroke();
    doc.x = left;
    doc.y = y + h;
  };
  const head = () => line(columns.map((c) => c.title), true);
  // The head needs at least one row below it.
  if (doc.y + height(columns.map((c) => c.title), true) + (rows[0] ? height(rows[0].cells, !!rows[0].bold) : 0) > bottom()) doc.addPage();
  head();
  rows.forEach((r, n) => {
    const reserve = carry && n < rows.length - 1 ? height(carry(n + 1), true) : 0;
    if (doc.y + height(r.cells, !!r.bold) + reserve > bottom()) {
      if (carry) line(carry(n), true);
      doc.addPage();
      head();
      if (carry) line(carry(n), true);
    }
    line(r.cells, !!r.bold);
  });
}

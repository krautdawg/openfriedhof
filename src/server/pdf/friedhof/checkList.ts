import PDFDocument from 'pdfkit';
import { formatDate } from '../../../shared/dates.ts';
import type { Marker } from '../../../shared/friedhof/markers.ts';
import { msg } from '../../lang/index.ts';
import type { UiLang } from '../../../shared/lang.ts';
import { FONT, FONT_BOLD } from '../letter.ts';
import { drawTable } from '../table.ts';

/** Paper list for the round of stability checks: what is known, and room to write down what was found. No names of people buried or of holders. */
export function checkListPdf(list: { cemetery: string; day: string; markers: Marker[] }, lang: UiLang): Promise<Buffer> {
  const title = `${msg(lang, 'import.list.title')}, ${list.cemetery}`;
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margins: { top: 40, left: 40, right: 40, bottom: 44 }, info: { Title: title }, bufferPages: true });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  doc.registerFont('text', FONT).registerFont('bold', FONT_BOLD);
  doc.fillColor('#221b1d').font('bold').fontSize(15).text(title);
  doc.font('text').fontSize(9.5).text(msg(lang, 'import.list.stand', { day: formatDate(list.day), count: list.markers.length })).moveDown(0.8);
  // Whoever walks the round fills these in by hand.
  doc.fontSize(10).text(['day', 'tester', 'method'].map((k) => `${msg(lang, `import.list.${k as 'day'}`)}: ${'_'.repeat(k === 'day' ? 16 : 34)}`).join('     ')).moveDown(0.9);
  if (list.markers.length) {
    const last = ({ lastCheck: c, dueOn }: Marker) => (c ? [`${formatDate(c.checkedOn)}, ${msg(lang, `import.list.result.${c.result}`)}`, c.finding, dueOn && msg(lang, 'import.list.due', { day: formatDate(dueOn) })].filter(Boolean).join('\n') : msg(lang, 'import.list.never'));
    const choices = (['ok', 'defect', 'danger'] as const).map((k) => `[  ]  ${msg(lang, `import.list.result.${k}`)}`).join('\n');
    drawTable(doc, {
      columns: [{ title: msg(lang, 'import.list.grave'), width: 90 }, { title: msg(lang, 'import.list.stone'), width: 150 }, { title: msg(lang, 'import.list.last'), width: 160 }, { title: msg(lang, 'import.list.result'), width: 120 }, { title: msg(lang, 'import.list.finding'), width: 172 }, { title: msg(lang, 'import.list.until'), width: 70 }],
      rows: list.markers.map((m) => ({ cells: [[m.grave.number, m.sectionName].filter(Boolean).join('\n'), [m.description, m.heightCm && `${m.heightCm} cm`].filter(Boolean).join('\n'), last(m), choices, '', ''] })),
    });
  } else doc.fontSize(11).text(msg(lang, 'import.list.empty'));
  const pages = doc.bufferedPageRange().count;
  for (let i = 0; i < pages; i++) {
    doc.switchToPage(i);
    // The foot stands in the margin; without this pdfkit would start another page for it.
    doc.page.margins.bottom = 0;
    doc.font('text').fontSize(8.5).fillColor('#62565b').text(msg(lang, 'import.list.page', { page: i + 1, pages }), 40, doc.page.height - 30, { width: doc.page.width - 80, align: 'right', lineBreak: false });
  }
  doc.end();
  return done;
}

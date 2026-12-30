import { Problem } from '../http/problem.ts';

/** What an uploaded file really is, by its first bytes: never by its name or header. */
export const FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const;
export type FileType = (typeof FILE_TYPES)[number];
const LABEL: Record<FileType, string> = { 'application/pdf': 'PDF', 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/webp': 'WebP' };

const at = (b: Buffer, offset: number, ascii: string) => b.toString('latin1', offset, offset + ascii.length) === ascii;
const PNG = '\u0089PNG\r\n\u001a\n';

function typeOf(b: Buffer): FileType | null {
  // Some programs put a byte order mark or a line break before the header.
  if (/^(\u00ef\u00bb\u00bf)?\s*%PDF-/.test(b.toString('latin1', 0, 16))) return 'application/pdf';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (at(b, 0, PNG)) return 'image/png';
  if (at(b, 0, 'RIFF') && at(b, 8, 'WEBP')) return 'image/webp';
  return null;
}

/** EXIF orientation (1 to 8) of an APP1 segment, 1 when there is none. */
function orientationOf(seg: Buffer): number {
  try {
    const little = at(seg, 10, 'II');
    const u16 = (o: number) => (little ? seg.readUInt16LE(o) : seg.readUInt16BE(o));
    const ifd = 10 + (little ? seg.readUInt32LE(14) : seg.readUInt32BE(14));
    for (let i = 0, n = u16(ifd); i < n; i++) if (u16(ifd + 2 + i * 12) === 0x0112) return Math.min(8, Math.max(1, u16(ifd + 10 + i * 12)));
  } catch {
    // Offsets that point outside the segment: no orientation.
  }
  return 1;
}
/** An EXIF segment that says only which way is up. */
const orientationSegment = (o: number) => Buffer.from([0xff, 0xe1, 0, 34, ...Buffer.from('Exif\0\0MM\0*'), 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0]);

/** Keeps the picture, drops where and with what it was taken: EXIF, XMP, IPTC, comments, and whatever a phone appends. */
function cleanJpeg(b: Buffer): Buffer {
  const out = [b.subarray(0, 2)];
  let orientation = 1;
  for (let p = 2; ;) {
    while (b[p] === 0xff && b[p + 1] === 0xff) p++; // fill bytes
    if (b[p] !== 0xff) throw new RangeError('marker');
    const marker = b[p + 1]!;
    if (marker === 0xd9) {
      out.push(b.subarray(p, p + 2));
      break;
    }
    const size = b.readUInt16BE(p + 2);
    let end = p + 2 + size;
    if (size < 2 || end > b.length) throw new RangeError('segment');
    const seg = b.subarray(p, end);
    if (marker === 0xda) {
      // Picture data runs to the next marker that is neither a stuffed byte nor a restart.
      while (end < b.length && !(b[end] === 0xff && b[end + 1] !== 0 && b[end + 1] !== 0xff && !(b[end + 1]! >= 0xd0 && b[end + 1]! <= 0xd7))) end++;
      out.push(b.subarray(p, end));
      // Cut off without an end marker: still a picture every viewer shows.
      if (end >= b.length) break;
    } else if (marker === 0xe1) {
      if (at(seg, 4, 'Exif\0\0')) orientation = orientationOf(seg);
    } else if (!(marker >= 0xe0 && marker <= 0xef) && marker !== 0xfe) out.push(seg);
    // Colour needs the JFIF header, the ICC profile and Adobe's transform flag.
    else if (marker === 0xe0 && at(seg, 4, 'JFIF\0') || (marker === 0xe2 && at(seg, 4, 'ICC_PROFILE\0')) || (marker === 0xee && at(seg, 4, 'Adobe'))) out.push(seg);
    p = end;
  }
  if (orientation > 1) out.splice(1, 0, orientationSegment(orientation));
  return Buffer.concat(out);
}

const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'cICP', 'pHYs', 'bKGD']);
const MAX_PIXELS = 50_000_000;
function cleanPng(b: Buffer): Buffer {
  if (b.readUInt32BE(16) * b.readUInt32BE(20) > MAX_PIXELS) throw new Problem(413, 'image-too-large', 'Dieses Bild ist zu groß.', 'Möglich sind PNG-Bilder bis 50 Megapixel. Speichere es kleiner oder als JPEG oder PDF.');
  const out = [b.subarray(0, 8)];
  for (let p = 8; ;) {
    const end = p + 12 + b.readUInt32BE(p);
    if (end > b.length) throw new RangeError('chunk');
    const type = b.toString('latin1', p + 4, p + 8);
    if (PNG_KEEP.has(type)) out.push(b.subarray(p, end));
    if (type === 'IEND') return Buffer.concat(out);
    p = end;
  }
}

/** shortcut: a WebP loses its EXIF orientation with the rest and may lie on its side; phones write JPEG. */
function cleanWebp(b: Buffer): Buffer {
  const out: Buffer[] = [];
  const end = Math.min(b.length, 8 + b.readUInt32LE(4));
  for (let p = 12; p + 8 <= end;) {
    const size = b.readUInt32LE(p + 4);
    const next = p + 8 + size + (size % 2);
    if (p + 8 + size > b.length) throw new RangeError('chunk');
    const type = b.toString('latin1', p, p + 4);
    if (['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP'].includes(type)) {
      const chunk = Buffer.from(b.subarray(p, next));
      if (type === 'VP8X') chunk[8] = chunk[8]! & ~0x0c; // no EXIF, no XMP
      out.push(chunk);
    }
    p = next;
  }
  if (!out.length) throw new RangeError('empty');
  const body = Buffer.concat(out);
  const head = Buffer.from('RIFF\0\0\0\0WEBP', 'latin1');
  head.writeUInt32LE(body.length + 4, 4);
  return Buffer.concat([head, body]);
}

/**
 * Reads an upload for a grave or a plan: one of the allowed types, pictures without place, camera and comments.
 * A PDF stays as it is.
 */
export function readUpload(bytes: Buffer, allowed: readonly FileType[] = FILE_TYPES): { mimeType: FileType; bytes: Buffer } {
  const mimeType = typeOf(bytes);
  if (!mimeType || !allowed.includes(mimeType)) {
    const names = allowed.map((t) => LABEL[t]).join(', ');
    throw new Problem(415, 'file-type', 'Diese Datei können wir nicht lesen.', `Möglich sind: ${names}. Es zählt der Inhalt der Datei, nicht ihr Name.`);
  }
  if (mimeType === 'application/pdf') return { mimeType, bytes };
  try {
    return { mimeType, bytes: (mimeType === 'image/jpeg' ? cleanJpeg : mimeType === 'image/png' ? cleanPng : cleanWebp)(bytes) };
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
    // Not stored as it is: it could still say where it was taken.
    throw new Problem(422, 'file-damaged', 'Dieses Bild ist beschädigt.', 'Öffne es einmal am Computer oder Telefon und speichere es neu.');
  }
}

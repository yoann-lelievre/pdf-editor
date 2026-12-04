// Generates test PDFs (sizes, rotations, crop boxes) and a PNG signature into tests/fixtures/generated/.
import { PDFDocument, StandardFonts, degrees, rgb } from '@cantoo/pdf-lib';
import { mkdir, writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const OUT = join(dirname(fileURLToPath(import.meta.url)), 'generated');

/** Pages of multi.pdf: visual size = after rotation, relative to the crop box. */
export const MULTI = [
  { label: 'P1', media: [0, 0, 595, 842], rotate: 0, visual: { w: 595, h: 842 } },
  { label: 'P2', media: [0, 0, 595, 842], rotate: 90, visual: { w: 842, h: 595 } },
  { label: 'P3', media: [0, 0, 792, 612], rotate: 180, visual: { w: 792, h: 612 } },
  { label: 'P4', media: [0, 0, 700, 900], crop: [50, 100, 650, 800], rotate: 270, visual: { w: 700, h: 600 } },
];

async function labelled(pages, font) {
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.HelveticaBold);
  for (const spec of pages) {
    const p = doc.addPage([spec.media[2] - spec.media[0], spec.media[3] - spec.media[1]]);
    p.setMediaBox(...spec.media.slice(0, 2), spec.media[2] - spec.media[0], spec.media[3] - spec.media[1]);
    const box = spec.crop || spec.media;
    if (spec.crop) p.setCropBox(box[0], box[1], box[2] - box[0], box[3] - box[1]);
    p.drawRectangle({ x: box[0] + 10, y: box[1] + 10, width: box[2] - box[0] - 20, height: box[3] - box[1] - 20,
      borderColor: rgb(0.2, 0.4, 0.8), borderWidth: 3 });
    p.drawText(spec.label, { x: box[0] + 40, y: box[1] + 40, size: 48, font: f, color: rgb(0.1, 0.1, 0.1) });
    if (spec.rotate) p.setRotation(degrees(spec.rotate));
  }
  return doc.save();
}

function png(width, height, pixel) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    for (let x = 0; x < width; x++) raw.set(pixel(x, y), y * (width * 4 + 1) + 1 + x * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

export async function makeFixtures() {
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, 'multi.pdf'), await labelled(MULTI));
  await writeFile(join(OUT, 'merge.pdf'), await labelled([
    { label: 'M1', media: [0, 0, 420, 595], rotate: 0 },
    { label: 'M2', media: [0, 0, 420, 595], rotate: 0 },
  ]));
  await writeFile(join(OUT, 'big.pdf'), await labelled(
    Array.from({ length: 80 }, (_, i) => ({ label: `B${i + 1}`, media: [0, 0, 595, 842], rotate: 0 }))));
  // Signature-like PNG: transparent background, dark wave.
  await writeFile(join(OUT, 'signature.png'), png(300, 100, (x, y) => {
    const wave = 50 + 30 * Math.sin(x / 18);
    return Math.abs(y - wave) < 4 ? [20, 20, 120, 255] : [0, 0, 0, 0];
  }));
  await writeFile(join(OUT, 'not-a-pdf.pdf'), 'hello, I am not a PDF');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await makeFixtures();

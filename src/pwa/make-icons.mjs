// Draws the Lucid brand mark (an orange square on ink) as the PWA icons and favicons.
// No dependencies: PNGs are written by hand with node:zlib. Run: node src/pwa/make-icons.mjs
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

const INK = [0x14, 0x14, 0x14], ACCENT = [0xff, 0x4f, 0x1a];
const out = new URL('../../public/icons/', import.meta.url);
mkdirSync(out, { recursive: true });

/** The mark's square as a fraction of the icon: 0.4 keeps it inside the maskable safe zone. */
const markFor = (size) => (size <= 48 ? 0.5 : 0.4);

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

function png(size) {
  const side = Math.round(size * markFor(size));
  const lo = Math.floor((size - side) / 2), hi = lo + side;
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    const row = y * (size * 3 + 1);
    raw[row] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const c = x >= lo && x < hi && y >= lo && y < hi ? ACCENT : INK;
      raw.set(c, row + 1 + x * 3);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function svg(size) {
  const side = size * markFor(size), at = (size - side) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" fill="#141414"/><rect x="${at}" y="${at}" width="${side}" height="${side}" fill="#ff4f1a"/></svg>\n`;
}

for (const [name, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180], ['favicon-32.png', 32]])
  writeFileSync(new URL(name, out), png(size));
writeFileSync(new URL('icon.svg', out), svg(512));
writeFileSync(new URL('favicon.svg', out), svg(32));
console.log('icons written to', out.pathname);

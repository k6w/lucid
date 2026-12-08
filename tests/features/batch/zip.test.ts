import { describe, expect, it } from 'vitest';
import { ZipWriter, crc32, crc32Blob, dosDateTime } from '../../../src/features/batch/zip';

const enc = new TextEncoder();
const dec = new TextDecoder();

interface ReadEntry {
  name: string;
  crc: number;
  method: number;
  flags: number;
  data: Uint8Array;
}

/** Minimal reader: walks the central directory from the end record and checks each local header against it. */
function readZip(buf: Uint8Array): ReadEntry[] {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('no end of central directory');
  const count = v.getUint16(eocd + 10, true);
  expect(v.getUint16(eocd + 8, true)).toBe(count);
  const cdSize = v.getUint32(eocd + 12, true);
  let p = v.getUint32(eocd + 16, true);
  expect(p + cdSize).toBe(eocd);
  const out: ReadEntry[] = [];
  for (let n = 0; n < count; n++) {
    expect(v.getUint32(p, true)).toBe(0x02014b50);
    const flags = v.getUint16(p + 8, true);
    const method = v.getUint16(p + 10, true);
    const crc = v.getUint32(p + 16, true);
    const csize = v.getUint32(p + 20, true);
    const usize = v.getUint32(p + 24, true);
    const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nlen));
    expect(csize).toBe(usize);
    // local header agrees with the central record
    expect(v.getUint32(local, true)).toBe(0x04034b50);
    expect(v.getUint32(local + 14, true)).toBe(crc);
    expect(v.getUint32(local + 18, true)).toBe(csize);
    const lnlen = v.getUint16(local + 26, true), lxlen = v.getUint16(local + 28, true);
    expect(dec.decode(buf.subarray(local + 30, local + 30 + lnlen))).toBe(name);
    const start = local + 30 + lnlen + lxlen;
    out.push({ name, crc, method, flags, data: buf.subarray(start, start + csize) });
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

describe('crc32', () => {
  it('matches the standard check values', () => {
    expect(crc32(new Uint8Array())).toBe(0);
    expect(crc32(enc.encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(enc.encode('The quick brown fox jumps over the lazy dog'))).toBe(0x414fa339);
    expect(crc32(enc.encode('a'))).toBe(0xe8b7be43);
    expect(crc32(new Uint8Array(32))).toBe(0x190a55ad);
    expect(crc32(new Uint8Array(32).fill(0xff))).toBe(0xff6cab0b);
  });

  it('continues a running CRC across chunks', () => {
    const all = enc.encode('The quick brown fox jumps over the lazy dog');
    expect(crc32(all.subarray(10), crc32(all.subarray(0, 10)))).toBe(0x414fa339);
  });

  it('reads blobs in chunks', async () => {
    expect(await crc32Blob(new Blob([enc.encode('123456789')]), 2)).toBe(0xcbf43926);
  });
});

describe('dosDateTime', () => {
  it('packs local date and time', () => {
    const { date, time } = dosDateTime(new Date(2026, 11, 8, 14, 30, 59));
    expect(date).toBe(((2026 - 1980) << 9) | (12 << 5) | 8);
    expect(time).toBe((14 << 11) | (30 << 5) | 29);
  });
  it('clamps years before 1980', () => {
    expect(dosDateTime(new Date(1970, 0, 1)).date >> 9).toBe(0);
  });
});

describe('ZipWriter', () => {
  it('writes an empty archive as a lone end record', async () => {
    const buf = new Uint8Array(await new ZipWriter().finish().arrayBuffer());
    expect(buf.length).toBe(22);
    expect(readZip(buf)).toEqual([]);
  });

  it('round-trips stored entries from bytes and blobs', async () => {
    const zip = new ZipWriter();
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    zip.add('manifest.json', enc.encode('{"a":1}'));
    await zip.addBlob('frame-000001.png', new Blob([png]));
    await zip.addBlob('given-crc.png', new Blob([png]), crc32(png));
    zip.add('naïve café.txt', enc.encode('ünïcode'));
    zip.add('empty', new Uint8Array());
    expect(zip.count).toBe(5);
    const blob = zip.finish();
    expect(blob.type).toBe('application/zip');
    const entries = readZip(new Uint8Array(await blob.arrayBuffer()));
    expect(entries.map((e) => e.name)).toEqual(['manifest.json', 'frame-000001.png', 'given-crc.png', 'naïve café.txt', 'empty']);
    for (const e of entries) {
      expect(e.method).toBe(0);
      expect(e.flags & 0x0800).toBe(0x0800);
      expect(crc32(e.data)).toBe(e.crc);
    }
    expect(dec.decode(entries[0]!.data)).toBe('{"a":1}');
    expect([...entries[1]!.data]).toEqual([...png]);
    expect(dec.decode(entries[3]!.data)).toBe('ünïcode');
    expect(entries[4]!.data.length).toBe(0);
  });

  it('handles a few hundred entries', async () => {
    const zip = new ZipWriter();
    for (let i = 0; i < 300; i++) zip.add(`frame-${String(i).padStart(6, '0')}.png`, new Uint8Array(64).fill(i & 0xff));
    const entries = readZip(new Uint8Array(await zip.finish().arrayBuffer()));
    expect(entries).toHaveLength(300);
    expect(entries[299]!.data[0]).toBe(299 & 0xff);
  });

  it('rejects duplicate and unsafe names', () => {
    const zip = new ZipWriter();
    zip.add('a.png', new Uint8Array(1));
    expect(() => zip.add('a.png', new Uint8Array(1))).toThrow(/Duplicate/);
    expect(() => zip.add('../x', new Uint8Array(1))).toThrow(/Invalid/);
    expect(() => zip.add('/abs', new Uint8Array(1))).toThrow(/Invalid/);
    expect(() => zip.add('a\\b', new Uint8Array(1))).toThrow(/Invalid/);
    expect(() => zip.add('', new Uint8Array(1))).toThrow(/Invalid/);
  });
});

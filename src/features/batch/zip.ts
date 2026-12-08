/**
 * Minimal store-only ZIP writer (no compression: PNG is already deflated).
 *
 * Entries are kept as Blob parts, so the browser may page them to disk; the archive is one
 * `new Blob(parts)` at the end. Pass a precomputed CRC with `addBlob` to avoid re-reading data.
 * No ZIP64: the archive must stay under 4 GiB and 65,535 entries.
 */

const CRC_TABLE = /* @__PURE__ */ (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 (IEEE 802.3, as used by ZIP and PNG). Pass the previous result to continue a running CRC. */
export function crc32(bytes: Uint8Array, previous = 0): number {
  let c = ~previous >>> 0;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

/** CRC-32 of a Blob, read in chunks. */
export async function crc32Blob(blob: Blob, chunk = 1 << 22): Promise<number> {
  let c = 0;
  for (let at = 0; at < blob.size; at += chunk) {
    c = crc32(new Uint8Array(await blob.slice(at, at + chunk).arrayBuffer()), c);
  }
  return c;
}

/** MS-DOS date and time fields (local time, 2-second resolution, years 1980–2107). */
export function dosDateTime(d: Date): { date: number; time: number } {
  const year = Math.min(2107, Math.max(1980, d.getFullYear()));
  return {
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
  };
}

const MAX32 = 0xffffffff;
const encoder = new TextEncoder();

interface CentralEntry {
  name: Uint8Array<ArrayBuffer>;
  crc: number;
  size: number;
  offset: number;
  date: number;
  time: number;
}

export class ZipWriter {
  private parts: BlobPart[] = [];
  private entries: CentralEntry[] = [];
  private offset = 0;
  private names = new Set<string>();

  /** Number of entries added so far. */
  get count(): number {
    return this.entries.length;
  }

  /** Adds bytes held in memory. */
  add(name: string, data: Uint8Array, modified = new Date()): void {
    // Blob parts must sit on a plain ArrayBuffer; copy views of shared memory.
    const own: Uint8Array<ArrayBuffer> = data.buffer instanceof ArrayBuffer ? (data as Uint8Array<ArrayBuffer>) : new Uint8Array(data);
    this.push(name, own, own.length, crc32(own), modified);
  }

  /** Adds a Blob. With `crc` given the data is not read at all. */
  async addBlob(name: string, blob: Blob, crc?: number, modified = new Date()): Promise<void> {
    this.push(name, blob, blob.size, crc ?? (await crc32Blob(blob)), modified);
  }

  /** Writes the central directory and returns the archive. The writer can't be used afterwards. */
  finish(): Blob {
    const start = this.offset;
    for (const e of this.entries) {
      const h = new DataView(new ArrayBuffer(46));
      h.setUint32(0, 0x02014b50, true); // central file header signature
      h.setUint16(4, 0x0314, true); // made by: version 2.0, Unix
      h.setUint16(6, 20, true); // version needed
      h.setUint16(8, 0x0800, true); // flags: UTF-8 names
      h.setUint16(10, 0, true); // method: stored
      h.setUint16(12, e.time, true);
      h.setUint16(14, e.date, true);
      h.setUint32(16, e.crc, true);
      h.setUint32(20, e.size, true);
      h.setUint32(24, e.size, true);
      h.setUint16(28, e.name.length, true);
      // extra, comment, disk start, internal attrs = 0
      h.setUint32(38, (0o100644 << 16) >>> 0, true); // external attrs: regular file rw-r--r--
      h.setUint32(42, e.offset, true);
      this.write(h.buffer, 46);
      this.write(e.name, e.name.length);
    }
    const size = this.offset - start;
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, this.entries.length, true);
    end.setUint16(10, this.entries.length, true);
    end.setUint32(12, size, true);
    end.setUint32(16, start, true);
    this.write(end.buffer, 22);
    const blob = new Blob(this.parts, { type: 'application/zip' });
    this.parts = [];
    this.entries = [];
    return blob;
  }

  private push(name: string, data: BlobPart, size: number, crc: number, modified: Date): void {
    if (!name || name.startsWith('/') || name.includes('\\') || name.split('/').includes('..')) {
      throw new Error(`Invalid entry name: ${name}`);
    }
    if (this.names.has(name)) throw new Error(`Duplicate entry name: ${name}`);
    const bytes = encoder.encode(name);
    if (bytes.length > 0xffff) throw new Error('Entry name is too long');
    if (this.entries.length >= 0xffff) throw new Error('Too many entries for a ZIP without ZIP64');
    if (this.offset + 30 + bytes.length + size + 46 + bytes.length + 22 > MAX32) {
      throw new Error('Archive would exceed 4 GiB');
    }
    const { date, time } = dosDateTime(modified);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); // local file header signature
    h.setUint16(4, 20, true);
    h.setUint16(6, 0x0800, true);
    h.setUint16(8, 0, true);
    h.setUint16(10, time, true);
    h.setUint16(12, date, true);
    h.setUint32(14, crc, true);
    h.setUint32(18, size, true);
    h.setUint32(22, size, true);
    h.setUint16(26, bytes.length, true);
    h.setUint16(28, 0, true);
    this.names.add(name);
    this.entries.push({ name: bytes, crc, size, offset: this.offset, date, time });
    this.write(h.buffer, 30);
    this.write(bytes, bytes.length);
    this.write(data, size);
  }

  private write(part: BlobPart, length: number): void {
    this.parts.push(part);
    this.offset += length;
  }
}

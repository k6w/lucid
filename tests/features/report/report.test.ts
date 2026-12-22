import { describe, expect, it } from 'vitest';
import type { RenderRecord } from '../../../src/app/context';
import { DEFAULT_PARAMS } from '../../../src/engine/types';
import { escapeHtml } from '../../../src/features/report/escape';
import { isSha256Hex, sha256Hex, toHex } from '../../../src/features/report/hash';
import { renderReportHtml } from '../../../src/features/report/html';
import { buildReport, enhancedFileName, NEURAL_STATEMENT, reportToJson, SCHEMA_VERSION, STATEMENT, type ReportInput } from '../../../src/features/report/model';
import { matchHash, parseReport, verifyFile } from '../../../src/features/report/verify';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const bytes = (s: string) => new TextEncoder().encode(s);

const record = (over: Partial<RenderRecord> = {}): RenderRecord => ({
  id: 'r1',
  params: { ...DEFAULT_PARAMS, method: 'wiener', strength: 0.02, sharpen: 25 },
  region: null,
  result: { width: 8, height: 6, data: new Uint8ClampedArray(8 * 6 * 4) },
  elapsedMs: 123.6,
  createdAt: '2026-03-04T05:06:07.000Z',
  ...over,
});

const input = (over: Partial<ReportInput> = {}): ReportInput => ({
  appVersion: '0.1.0',
  userAgent: 'TestAgent/1.0',
  generatedAt: new Date('2026-03-04T06:00:00.000Z'),
  caseFields: { reference: ' C-1 ', operator: 'Sam', notes: 'n' },
  original: { name: 'car.jpg', mediaType: 'image/jpeg', byteSize: 1000, sha256: A, width: 8, height: 6 },
  record: record(),
  enhanced: { byteSize: 200, sha256: B },
  ...over,
});

describe('hashing', () => {
  it('hex-encodes bytes', () => {
    expect(toHex(new Uint8Array([0, 1, 15, 16, 255]))).toBe('00010f10ff');
  });
  it('matches known SHA-256 vectors', async () => {
    expect(await sha256Hex(new Uint8Array())).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(await sha256Hex(bytes('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await sha256Hex(bytes('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
  });
  it('hashes blobs like bytes', async () => {
    expect(await sha256Hex(new Blob([bytes('abc')]))).toBe(await sha256Hex(bytes('abc')));
  });
  it('validates hex digests', () => {
    expect(isSha256Hex(A)).toBe(true);
    expect(isSha256Hex('ABC')).toBe(false);
    expect(isSha256Hex(5)).toBe(false);
  });
});

describe('escapeHtml', () => {
  it('escapes markup characters', () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&\``)).toBe('&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&#96;');
  });
  it('handles null and numbers', () => {
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(3)).toBe('3');
  });
});

describe('buildReport', () => {
  it('maps a render record to the schema', () => {
    const r = buildReport(input());
    expect(r.schemaVersion).toBe(SCHEMA_VERSION);
    expect(r.generator).toEqual({ name: 'Lucid', version: '0.1.0', userAgent: 'TestAgent/1.0' });
    expect(r.generatedAt).toBe('2026-03-04T06:00:00.000Z');
    expect(r.case).toEqual({ reference: 'C-1', operator: 'Sam', notes: 'n' });
    expect(r.original).toMatchObject({ fileName: 'car.jpg', sha256: A, byteSize: 1000 });
    expect(r.enhanced).toEqual({ fileName: 'car-enhanced.png', mediaType: 'image/png', byteSize: 200, sha256: B, width: 8, height: 6 });
    expect(r.render).toEqual({ id: 'r1', renderedAt: '2026-03-04T05:06:07.000Z', elapsedMs: 124 });
    expect(r.settings).toEqual({ blurKind: 'motion', size: 15, angle: 0, method: 'wiener', scale: null, backend: null, model: null, strength: 0.02, iterations: null, sharpen: 25, region: null });
    expect(r.statement).toBe(STATEMENT);
  });
  it('records iterations for Richardson-Lucy and the region', () => {
    const r = buildReport(input({ record: record({ params: { ...DEFAULT_PARAMS, method: 'rl', iterations: 40 }, region: { x: 1, y: 2, width: 3, height: 4 } }) }));
    expect(r.settings.strength).toBeNull();
    expect(r.settings.iterations).toBe(40);
    expect(r.settings.region).toEqual({ x: 1, y: 2, width: 3, height: 4 });
  });
  it('records the network instead of a kernel for neural renders', () => {
    const neural = { scale: 0.5, backend: 'wasm' as const, model: 'nafnet-0123456789ab' };
    const r = buildReport(input({ record: record({ params: { ...DEFAULT_PARAMS }, neural }) }));
    expect(r.settings).toEqual({ blurKind: null, size: null, angle: null, method: 'neural', ...neural, strength: null, iterations: null, sharpen: 0, region: null });
    expect(r.statement).toBe(NEURAL_STATEMENT);
    const html = renderReportHtml(r, { original: 'data:image/png;base64,AAAA', enhanced: 'data:image/png;base64,BBBB' });
    expect(html).toContain('Neural network');
    expect(html).toContain('CPU (WebAssembly)');
    expect(html).toContain('nafnet-0123456789ab');
    expect(html).toContain(NEURAL_STATEMENT);
    expect(html).not.toContain('Blur angle');
  });
  it('derives the enhanced file name', () => {
    expect(enhancedFileName('a.b.JPG')).toBe('a.b-enhanced.png');
    expect(enhancedFileName('noext')).toBe('noext-enhanced.png');
  });
  it('serialises to stable JSON with the documented top-level keys and no images', () => {
    const json = reportToJson(buildReport(input()));
    const parsed = JSON.parse(json) as Record<string, unknown>;
    expect(Object.keys(parsed)).toEqual(['schemaVersion', 'generator', 'generatedAt', 'case', 'original', 'enhanced', 'render', 'settings', 'statement']);
    expect(json).not.toContain('data:image');
    expect(json.endsWith('\n')).toBe(true);
  });
});

describe('renderReportHtml', () => {
  const images = { original: 'data:image/png;base64,AAAA', enhanced: 'data:image/png;base64,BBBB' };
  it('contains the key facts and no scripts', () => {
    const html = renderReportHtml(buildReport(input()), images);
    expect(html).toContain(A);
    expect(html).toContain(B);
    expect(html).toContain('Wiener filter');
    expect(html).toContain('2026-03-04T05:06:07.000Z');
    expect(html).toContain('TestAgent/1.0');
    expect(html).toContain(STATEMENT);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toContain('class="box"');
  });
  it('escapes hostile file names, notes and user agents', () => {
    const evil = '<img src=x onerror=alert(1)>.jpg';
    const html = renderReportHtml(
      buildReport(input({ userAgent: '"><script>1</script>', caseFields: { notes: '<b>hi</b> & <script>x</script>' }, original: { name: evil, mediaType: 'image/jpeg', byteSize: 1, sha256: A, width: 8, height: 6 } })),
      images,
    );
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;.jpg');
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toContain('<b>hi</b>');
  });
  it('shows the region and crop when a region was used', () => {
    const html = renderReportHtml(buildReport(input({ record: record({ region: { x: 2, y: 3, width: 4, height: 3 } }) })), { ...images, crop: 'data:image/png;base64,CCCC', enhancedCrop: 'data:image/png;base64,DDDD' });
    expect(html).toContain('class="box"');
    expect(html).toContain('CCCC');
    expect(html).toContain('DDDD');
    expect(html).toContain('region deblurred, rest unchanged');
    expect(html).toContain('x 2, y 3, 4 × 3 px');
  });
});

describe('verify', () => {
  const report = buildReport(input());
  it('parses a valid report and rejects broken ones', () => {
    expect(parseReport(reportToJson(report)).ok).toBe(true);
    expect(parseReport('nope').ok).toBe(false);
    expect(parseReport('[]').ok).toBe(false);
    expect(parseReport(JSON.stringify({ ...report, schemaVersion: 99 }))).toMatchObject({ ok: false });
    expect(parseReport(JSON.stringify({ ...report, original: { sha256: 'xyz' } }))).toMatchObject({ ok: false });
  });
  it('still reads version 1 reports', () => {
    const v1 = parseReport(JSON.stringify({ ...report, schemaVersion: 1 }));
    expect(v1.ok).toBe(true);
    if (v1.ok) expect(matchHash(v1.report, A)).toBe('original');
  });
  it('classifies hashes', () => {
    expect(matchHash(report, A)).toBe('original');
    expect(matchHash(report, B.toUpperCase())).toBe('enhanced');
    expect(matchHash(report, 'c'.repeat(64))).toBe('neither');
  });
  it('hashes a file and compares it', async () => {
    const original = new Blob([bytes('abc')]);
    const r = buildReport(input({ original: { name: 'x.jpg', mediaType: '', byteSize: 3, sha256: await sha256Hex(original), width: 1, height: 1 } }));
    expect(await verifyFile(r, original)).toMatchObject({ outcome: 'original' });
    expect((await verifyFile(r, new Blob([bytes('abd')]))).outcome).toBe('neither');
  });
});

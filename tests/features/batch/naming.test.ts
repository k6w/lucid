import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from '../../../src/engine/types';
import {
  baseName, buildManifest, clampRegion, frameOutputName, imageOutputName, settingsSummary, uniqueName,
} from '../../../src/features/batch/naming';

describe('output names', () => {
  it('names image outputs after the source file', () => {
    expect(imageOutputName('police_blur.jpg')).toBe('police_blur.png');
    expect(imageOutputName('archive.tar.gz')).toBe('archive.tar.png');
    expect(imageOutputName('C:\\photos\\IMG 1.JPG')).toBe('IMG 1.png');
    expect(imageOutputName('noext')).toBe('noext.png');
  });

  it('strips unsafe characters and never returns an empty name', () => {
    expect(baseName('a<b>:c?.png')).toBe('a_b__c_');
    expect(baseName('.jpg')).toBe('image');
    expect(baseName('...')).toBe('image');
    expect(baseName('x'.repeat(300) + '.jpg')).toHaveLength(120);
  });

  it('pads frame numbers to six digits', () => {
    expect(frameOutputName(123)).toBe('frame-000123.png');
    expect(frameOutputName(0)).toBe('frame-000000.png');
    expect(frameOutputName(1234567)).toBe('frame-1234567.png');
  });

  it('de-duplicates names case-insensitively', () => {
    const taken = new Set<string>();
    expect(uniqueName('a.png', taken)).toBe('a.png');
    expect(uniqueName('A.png', taken)).toBe('A-2.png');
    expect(uniqueName('a.png', taken)).toBe('a-3.png');
    expect(uniqueName('manifest', taken)).toBe('manifest');
    expect(uniqueName('manifest', taken)).toBe('manifest-2');
  });
});

describe('clampRegion', () => {
  it('passes null through and intersects with the image', () => {
    expect(clampRegion(null, 10, 10)).toBeNull();
    expect(clampRegion({ x: 5, y: -2, width: 20, height: 6 }, 10, 10)).toEqual({ x: 5, y: 0, width: 5, height: 4 });
    expect(clampRegion({ x: 50, y: 0, width: 5, height: 5 }, 10, 10)).toBe('outside');
  });
});

const CLASSIC = { ...DEFAULT_PARAMS, method: 'wiener' as const };

describe('manifest and summary', () => {
  it('builds a manifest with settings, region and files', () => {
    const m = buildManifest(CLASSIC, { x: 1, y: 2, width: 3, height: 4 },
      [{ file: 'frame-000030.png', source: 'clip.webm', frameTime: 1.0166, frameIndex: 30, width: 3, height: 4, region: { x: 1, y: 2, width: 3, height: 4 }, settings: CLASSIC, ms: 12 }],
      [{ source: 'bad.jpg', error: 'decode failed' }], new Date('2026-12-08T10:00:00Z'));
    expect(m.createdAt).toBe('2026-12-08T10:00:00.000Z');
    expect(m.settings).toEqual(CLASSIC);
    expect(m.settings).not.toBe(CLASSIC);
    expect(JSON.parse(JSON.stringify(m)).files[0].frameTime).toBe(1.0166);
  });

  it('records no kernel for the neural engine', () => {
    const m = buildManifest(DEFAULT_PARAMS, null, []);
    expect(m.settings).toEqual({ method: 'neural', scale: 0, sharpen: 0 });
    expect(settingsSummary(DEFAULT_PARAMS, null)).toBe('Neural, Auto blur length, whole frame');
    expect(settingsSummary({ ...DEFAULT_PARAMS, scale: 0.35, sharpen: 10 }, null)).toBe('Neural, Very long blur length, sharpen 10%, whole frame');
  });

  it('summarises settings on one line', () => {
    expect(settingsSummary(CLASSIC, null)).toBe('Motion 15 px at 0°, Wiener 0.01, whole frame');
    expect(settingsSummary({ ...DEFAULT_PARAMS, kind: 'gaussian', size: 2.5, method: 'rl', iterations: 40, sharpen: 20 }, { x: 4, y: 5, width: 100, height: 80 }))
      .toBe('Gaussian σ 2.5 px, Richardson–Lucy, 40 iterations, sharpen 20%, region 100 × 80 at 4, 5');
  });
});

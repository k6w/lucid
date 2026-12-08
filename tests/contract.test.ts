import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from '../src/engine/types';

describe('engine contract', () => {
  it('has sane defaults', () => {
    expect(DEFAULT_PARAMS.size).toBeGreaterThan(0);
    expect(['wiener', 'rl', 'tikhonov']).toContain(DEFAULT_PARAMS.method);
  });
});

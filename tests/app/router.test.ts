import { describe, expect, it } from 'vitest';
import { parseRoute } from '../../src/ui/router';

describe('parseRoute', () => {
  it.each([
    ['', { view: 'site', anchor: null }],
    ['#', { view: 'site', anchor: null }],
    ['#/', { view: 'site', anchor: null }],
    ['#/studio', { view: 'studio' }],
    ['#/studio?x=1', { view: 'studio' }],
    ['#method', { view: 'site', anchor: 'method' }],
    ['#samples', { view: 'site', anchor: 'samples' }],
    ['#/unknown', { view: 'site', anchor: null }],
  ])('%s', (hash, route) => {
    expect(parseRoute(hash)).toEqual(route);
  });
});

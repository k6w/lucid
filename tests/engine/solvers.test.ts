import { describe, expect, it } from 'vitest';
import { Deconvolver, padLayout, padSymmetric } from '../../src/engine/deconv';
import { motionPsf } from '../../src/engine/psf';
import { caseOf, fixture } from './helpers';

/**
 * Solver-level comparison on one padded channel (values in 0..1) from the Python reference.
 *
 * Tolerance: 1e-5 absolute (0.0026 grey levels). scipy computes these in float32/complex64;
 * we store Float32 and do the arithmetic in doubles, so both sides carry float32 round-off
 * (eps 6e-8) amplified by the inverse filter's gain (up to 1/sqrt(K) = 10 for K = 0.01) and,
 * for Richardson-Lucy, compounded over 30 multiplicative iterations. Measured: Wiener and
 * Tikhonov max 1e-6, Richardson-Lucy max 1.6e-6 (rms 3e-7). The limit leaves ~6x headroom
 * and is still far below the 1/255 step that could change an output pixel.
 */
const c = caseOf<{ size: number; angle: number; wiener: number; tikhonov: number; iterations: number }>('solver');
const input = fixture('solver_input');
const [H, W] = input.shape as [number, number];
const ch = Float32Array.from(input.data);
const deconv = new Deconvolver(motionPsf(c.size, c.angle), H, W);

function stats(got: Float32Array, want: Float64Array) {
  let max = 0;
  let se = 0;
  for (let i = 0; i < got.length; i++) {
    const d = Math.abs(got[i]! - want[i]!);
    max = Math.max(max, d);
    se += d * d;
  }
  return { max, rms: Math.sqrt(se / got.length) };
}

describe('solvers against the Python reference', () => {
  it('Wiener matches within 1e-5', () => {
    const out = new Float32Array(H * W);
    deconv.apply(ch, deconv.gain(c.wiener), out);
    const s = stats(out, fixture('solver_wiener').data);
    expect(s.max).toBeLessThan(1e-5);
  });

  it('Tikhonov matches within 1e-5', () => {
    const out = new Float32Array(H * W);
    deconv.apply(ch, deconv.gain(0, c.tikhonov, 1e-8), out);
    const s = stats(out, fixture('solver_tikhonov').data);
    expect(s.max).toBeLessThan(1e-5);
  });

  it('Richardson-Lucy (30 iterations) matches within 1e-5', async () => {
    const out = new Float32Array(H * W);
    await deconv.richardsonLucy(ch, c.iterations, out);
    const s = stats(out, fixture('solver_rl').data);
    expect(s.max).toBeLessThan(1e-5);
  });
});

describe('symmetric padding', () => {
  it('pads to 5-smooth sizes with the image centred, like _pad_fast', () => {
    expect(padLayout(64, 96, 9)).toEqual({ H: 90, W: 120, top: 13, left: 12 });
  });

  it('mirrors edges including the edge sample (numpy mode="symmetric")', () => {
    const src = [1, 2, 3];
    const L = { H: 1, W: 9, top: 0, left: 3 };
    const dst = new Float32Array(9);
    padSymmetric(src, 1, 3, L, dst);
    expect(Array.from(dst)).toEqual([3, 2, 1, 1, 2, 3, 3, 2, 1]);
  });
});

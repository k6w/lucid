import type { DeblurParams } from '../engine/types';
import { sliderFromStrength, strengthFromSlider, type StudioState } from '../app/state';
import { drawDial, bindDial } from './dial';
import { all, byId } from './dom';

/** Segmented control: buttons with data-v inside `el`. */
export function bindSegment(el: HTMLElement, onPick: (value: string) => void): void {
  el.setAttribute('role', 'group');
  el.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button[data-v]');
    if (b?.dataset.v) onPick(b.dataset.v);
  });
}

export function setSegment(el: HTMLElement, value: string): void {
  for (const b of all<HTMLButtonElement>('button[data-v]', el)) {
    const on = b.dataset.v === value;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  }
}

/** Paints the filled part of a range track. */
export const fillRange = (r: HTMLInputElement): void => {
  const min = +r.min, max = +r.max;
  r.style.setProperty('--v', `${((+r.value - min) / (max - min)) * 100}%`);
};

const setIfIdle = (input: HTMLInputElement, value: number) => {
  if (document.activeElement !== input && +input.value !== value) input.value = String(value);
};

export interface ControlsCallbacks {
  onParams(patch: Partial<DeblurParams>): void;
  onLive(on: boolean): void;
}

/** The left panel's engine controls. Writes go out through callbacks; `render` reflects state back. */
export function createControls(cb: ControlsCallbacks) {
  const kindSeg = byId('kindSeg'), methodSeg = byId('methodSeg');
  const size = byId('size', HTMLInputElement), sizeN = byId('sizeN', HTMLInputElement);
  const angle = byId('angle', HTMLInputElement), angleN = byId('angleN', HTMLInputElement);
  const str = byId('str', HTMLInputElement), iters = byId('iters', HTMLInputElement), sharpen = byId('sharpen', HTMLInputElement);
  const live = byId('live', HTMLInputElement);
  const dial = byId('dial', HTMLCanvasElement);
  const out = { str: byId('strO'), it: byId('itO'), sh: byId('shO') };
  const read = { type: byId('rType'), size: byId('rSize'), angle: byId('rAngle'), conf: byId('rConf'), src: byId('src') };
  const fields = { ang: byId('angF'), it: byId('itF'), str: byId('strF') };
  let current: DeblurParams | null = null;

  bindSegment(kindSeg, (v) => cb.onParams({ kind: v as DeblurParams['kind'] }));
  bindSegment(methodSeg, (v) => cb.onParams({ method: v as DeblurParams['method'] }));
  size.addEventListener('input', () => cb.onParams({ size: +size.value }));
  angle.addEventListener('input', () => cb.onParams({ angle: +angle.value }));
  str.addEventListener('input', () => cb.onParams({ strength: strengthFromSlider(+str.value) }));
  iters.addEventListener('input', () => cb.onParams({ iterations: +iters.value }));
  sharpen.addEventListener('input', () => cb.onParams({ sharpen: +sharpen.value }));
  // Number boxes commit on change (Enter or blur), then hand focus back.
  const commitNumber = (input: HTMLInputElement, key: 'size' | 'angle') =>
    input.addEventListener('change', () => {
      const v = parseFloat(input.value);
      if (Number.isFinite(v)) cb.onParams({ [key]: v });
      input.blur();
      if (current) input.value = String(current[key]);
    });
  commitNumber(sizeN, 'size');
  commitNumber(angleN, 'angle');
  live.addEventListener('change', () => cb.onLive(live.checked));
  bindDial(dial, () => current?.kind === 'motion', (deg) => cb.onParams({ angle: deg }));

  function render(s: StudioState): void {
    const p = s.params;
    current = p;
    setSegment(kindSeg, p.kind);
    setSegment(methodSeg, p.method);
    setIfIdle(size, p.size);
    setIfIdle(angle, p.angle);
    setIfIdle(sizeN, p.size);
    setIfIdle(angleN, p.angle);
    const strSlider = sliderFromStrength(p.strength);
    if (Math.abs(+str.value - strSlider) > 1e-9 && document.activeElement !== str) str.value = String(strSlider);
    setIfIdle(iters, p.iterations);
    setIfIdle(sharpen, p.sharpen);
    live.checked = s.live;

    out.str.textContent = p.strength.toPrecision(2);
    out.it.textContent = String(p.iterations);
    out.sh.textContent = `${p.sharpen}%`;
    fields.ang.hidden = p.kind !== 'motion';
    fields.it.hidden = p.method !== 'rl';
    fields.str.hidden = p.method === 'rl';

    const motion = p.kind === 'motion';
    read.type.textContent = motion ? 'Motion' : 'Gaussian';
    read.size.textContent = `${motion ? '' : 'σ '}${p.size} px`;
    read.angle.textContent = motion ? `${p.angle}°` : '—';
    read.src.textContent = s.source;
    read.conf.textContent = s.confidence == null ? '—' : `${Math.round(s.confidence * 100)}%`;
    read.conf.classList.toggle('hot', s.confidence != null && s.confidence < 0.5);

    for (const r of all<HTMLInputElement>('.panel input[type=range]')) fillRange(r);
    drawDial(dial, p);
  }

  return { render };
}

import type { ClassicMethod, DeblurParams } from '../engine/types';
import { matchReadout, SCALE_LABEL, sliderFromStrength, strengthFromSlider, type StudioState } from '../app/state';
import { isDefaultSettings } from '../app/settings';
import { drawDial, bindDial } from './dial';
import { all, byId } from './dom';

/**
 * Segmented control: buttons with data-v inside `el`, exposed as a radio group.
 * One tab stop; arrow keys move the choice (and pick it), as native radios do.
 * `el` needs an aria-label in the markup.
 */
export function bindSegment(el: HTMLElement, onPick: (value: string) => void): void {
  el.setAttribute('role', 'radiogroup');
  const buttons = () => all<HTMLButtonElement>('button[data-v]', el).filter((b) => !b.disabled);
  for (const b of buttons()) {
    b.type = 'button';
    b.setAttribute('role', 'radio');
  }
  el.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button[data-v]');
    if (b?.dataset.v) onPick(b.dataset.v);
  });
  el.addEventListener('keydown', (e) => {
    const list = buttons();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    let j: number;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') j = (i + 1) % list.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') j = (i + list.length - 1) % list.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = list.length - 1;
    else return;
    e.preventDefault();
    // Keep the arrows away from window-level shortcuts (region nudging).
    e.stopPropagation();
    const next = list[j]!;
    next.focus();
    if (next.dataset.v) onPick(next.dataset.v);
  });
}

export function setSegment(el: HTMLElement, value: string): void {
  for (const b of all<HTMLButtonElement>('button[data-v]', el)) {
    const on = b.dataset.v === value;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
  }
}

/** Paints the filled part of a range track. */
export const fillRange = (r: HTMLInputElement): void => {
  const min = +r.min, max = +r.max;
  r.style.setProperty('--v', `${((+r.value - min) / (max - min)) * 100}%`);
};

const setIfIdle = (input: HTMLInputElement, value: number) => {
  // An empty box reads as 0, so check for it explicitly or a zero never gets written.
  if (document.activeElement !== input && (input.value === '' || +input.value !== value)) input.value = String(value);
};

export interface ControlsCallbacks {
  onParams(patch: Partial<DeblurParams>): void;
  onLive(on: boolean): void;
  onReset(): void;
}

/** The left panel's engine controls. Writes go out through callbacks; `render` reflects state back. */
export function createControls(cb: ControlsCallbacks) {
  const kindSeg = byId('kindSeg'), methodSeg = byId('methodSeg');
  const engineSeg = byId('engineSeg'), scaleSeg = byId('scaleSeg');
  const groups = { neural: byId('neuralF'), classic: [byId('classicHelp'), byId('kernelBlk'), byId('solverF'), byId('benchBlk')] };
  const used = { scale: byId('rScale'), backend: byId('rBackend') };
  /** What "Classical" returns to. */
  let lastClassic: ClassicMethod = 'rl';
  const size = byId('size', HTMLInputElement), sizeN = byId('sizeN', HTMLInputElement);
  const angle = byId('angle', HTMLInputElement), angleN = byId('angleN', HTMLInputElement);
  const str = byId('str', HTMLInputElement), iters = byId('iters', HTMLInputElement), sharpen = byId('sharpen', HTMLInputElement);
  const live = byId('live', HTMLInputElement);
  const dial = byId('dial', HTMLCanvasElement);
  const out = { str: byId('strO'), it: byId('itO'), sh: byId('shO') };
  const read = { type: byId('rType'), size: byId('rSize'), angle: byId('rAngle'), conf: byId('rConf'), src: byId('src') };
  const fields = { ang: byId('angF'), it: byId('itF'), str: byId('strF') };
  const note = byId('noBlur');
  const kern = dial.closest<HTMLElement>('.kern')!;
  const reset = byId('resetSettings', HTMLButtonElement);
  reset.addEventListener('click', () => cb.onReset());
  let current: DeblurParams | null = null;

  bindSegment(kindSeg, (v) => cb.onParams({ kind: v as DeblurParams['kind'] }));
  bindSegment(methodSeg, (v) => cb.onParams({ method: v as DeblurParams['method'] }));
  bindSegment(engineSeg, (v) => cb.onParams({ method: v === 'neural' ? 'neural' : lastClassic }));
  bindSegment(scaleSeg, (v) => cb.onParams({ scale: +v }));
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
  bindDial(dial, () => current?.kind === 'motion', (deg) => cb.onParams({ angle: deg }), () => current?.angle ?? 0);

  function render(s: StudioState): void {
    const p = s.params;
    current = p;
    setSegment(kindSeg, p.kind);
    const neural = p.method === 'neural';
    if (p.method !== 'neural') lastClassic = p.method;
    setSegment(engineSeg, neural ? 'neural' : 'classic');
    setSegment(methodSeg, lastClassic);
    setSegment(scaleSeg, String(p.scale));
    groups.neural.hidden = !neural;
    for (const el of groups.classic) el.hidden = neural;
    const info = s.shown?.neural;
    used.scale.textContent = info ? `${SCALE_LABEL[info.scale] ?? 'Reduced'}${p.scale === 0 ? ' (auto)' : ''}` : '—';
    used.backend.textContent = info ? (info.backend === 'webgpu' ? 'GPU' : 'CPU') : '—';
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
    const match = matchReadout(s);
    read.conf.textContent = match.text;
    read.conf.title = match.title;
    read.conf.dataset.tone = match.tone;
    note.hidden = !s.noBlur;
    kern.classList.toggle('idle', s.noBlur);

    const motionDial = p.kind === 'motion';
    dial.setAttribute('aria-valuenow', String(p.angle));
    dial.setAttribute('aria-valuetext', motionDial ? `${p.angle} degrees` : 'No angle for focus blur');
    dial.setAttribute('aria-disabled', String(!motionDial));
    reset.disabled = isDefaultSettings(p);

    for (const r of all<HTMLInputElement>('.panel input[type=range]')) fillRange(r);
    drawDial(dial, p);
  }

  return { render };
}

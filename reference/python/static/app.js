const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const S = { file: null, w: 0, h: 0, kind: 'motion', method: 'wiener', mode: 'split', source: 'Manual', conf: null,
  hist: [], cur: null, origUrl: null, scale: 1, tx: 0, ty: 0, busy: 0, ctl: null, timer: null };
const SAMPLES = {
  police: { kind: 'motion', size: 26, angle: 4, method: 'rl', iters: 60 },
  sign: { kind: 'gaussian', size: 4, angle: 0, method: 'rl', iters: 80 },
  cafe: { kind: 'motion', size: 16, angle: 40, method: 'rl', iters: 60 },
};
const inStudio = () => location.hash.startsWith('#/studio');

/* ── routing ── */
function route() {
  const st = inStudio();
  $('#site').hidden = st; $('#studio').hidden = !st; document.body.classList.toggle('in-studio', st);
  $('#topCta').textContent = st ? 'Back to site' : 'Open studio'; $('#topCta').href = st ? '#/' : '#/studio';
  $('#topCta').className = st ? 'sb' : 'b solid s';
  if (st) requestAnimationFrame(() => S.w && fit());
  else if (location.hash.length > 2 && !location.hash.startsWith('#/')) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  else scrollTo(0, 0);
}
addEventListener('hashchange', route);

/* ── helpers ── */
let toastT;
function toast(msg, err) { const t = $('#toast'); t.textContent = msg; t.className = 'show' + (err ? ' err' : ''); clearTimeout(toastT); toastT = setTimeout(() => t.className = '', 3000); }
const fillRange = r => r.style.setProperty('--v', ((r.value - r.min) / (r.max - r.min) * 100) + '%');
const strength = () => 10 ** +$('#str').value;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/* ── hero compare ── */
(() => {
  const el = $('#heroCmp'); let d = false;
  const set = x => { const r = el.getBoundingClientRect(); el.style.setProperty('--p', clamp((x - r.left) / r.width * 100, 0, 100) + '%'); };
  el.addEventListener('pointerdown', e => { d = true; el.setPointerCapture(e.pointerId); set(e.clientX); });
  el.addEventListener('pointermove', e => d && set(e.clientX));
  el.addEventListener('pointerup', () => d = false);
  el.style.setProperty('--p', '46%');
})();

/* ── controls ── */
function seg(id, cb) { $(id).addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; setSeg(id, b.dataset.v); cb(b.dataset.v); }); }
function setSeg(id, v) { $$(id + ' button').forEach(x => x.classList.toggle('on', x.dataset.v === v)); }
function syncUI() {
  const size = +$('#size').value, ang = +$('#angle').value;
  if (document.activeElement !== $('#sizeN')) $('#sizeN').value = size;
  if (document.activeElement !== $('#angleN')) $('#angleN').value = ang;
  $('#strO').textContent = strength().toPrecision(2); $('#itO').textContent = $('#iters').value; $('#shO').textContent = $('#sharpen').value + '%';
  $('#angF').hidden = S.kind !== 'motion'; $('#itF').hidden = S.method !== 'rl'; $('#strF').hidden = S.method === 'rl';
  $('#rType').textContent = S.kind === 'motion' ? 'Motion' : 'Gaussian';
  $('#rSize').textContent = (S.kind === 'motion' ? '' : 'σ ') + size + ' px'; $('#rAngle').textContent = S.kind === 'motion' ? ang + '°' : '—';
  $('#src').textContent = S.source;
  const c = $('#rConf'); c.textContent = S.conf == null ? '—' : Math.round(S.conf * 100) + '%'; c.classList.toggle('hot', S.conf != null && S.conf < .5);
  $$('input[type=range]').forEach(fillRange); drawDial();
}
function setParams(p) {
  S.kind = p.kind; setSeg('#kindSeg', p.kind);
  $('#size').value = clamp(p.size, 1, 100); $('#angle').value = clamp(p.angle ?? 0, -90, 90);
  if (p.method) { S.method = p.method; setSeg('#methodSeg', p.method); }
  if (p.iters) $('#iters').value = p.iters;
}
function manual() { S.source = 'Manual'; S.conf = null; changed(); }
function changed() { syncUI(); if (S.file && $('#live').checked) { clearTimeout(S.timer); S.timer = setTimeout(() => render(true), 260); } }
seg('#kindSeg', v => { S.kind = v; manual(); });
seg('#methodSeg', v => { S.method = v; changed(); });
seg('#modeSeg', v => setMode(v));
['#size', '#angle'].forEach(id => $(id).addEventListener('input', manual));
['#str', '#iters', '#sharpen'].forEach(id => $(id).addEventListener('input', changed));
[['#sizeN', '#size'], ['#angleN', '#angle']].forEach(([n, r]) => $(n).addEventListener('change', () => { $(r).value = $(n).value; $(n).blur(); manual(); }));
$('#live').addEventListener('change', () => $('#live').checked && S.file && render(true));

/* ── kernel dial ── */
const dial = $('#dial');
function drawDial() {
  const x = dial.getContext('2d'), N = dial.width, R = N / 2 - 6; x.clearRect(0, 0, N, N); x.save(); x.translate(N / 2, N / 2);
  x.strokeStyle = '#3a3a3a'; x.lineWidth = 2; x.beginPath(); x.arc(0, 0, R, 0, 7); x.stroke();
  for (let i = 0; i < 24; i++) { const a = i * Math.PI / 12, l = i % 6 ? 6 : 12; x.strokeStyle = i % 6 ? '#3a3a3a' : '#666'; x.beginPath(); x.moveTo(Math.cos(a) * (R - l), Math.sin(a) * (R - l)); x.lineTo(Math.cos(a) * R, Math.sin(a) * R); x.stroke(); }
  const size = +$('#size').value;
  if (S.kind === 'motion') {
    const a = +$('#angle').value * Math.PI / 180, hl = 14 + (R - 34) * Math.min(size / 100, 1) ** .6, dx = Math.cos(a) * hl, dy = -Math.sin(a) * hl;
    x.strokeStyle = '#f2f2f2'; x.lineWidth = 6; x.lineCap = 'round'; x.beginPath(); x.moveTo(-dx, -dy); x.lineTo(dx, dy); x.stroke();
    x.fillStyle = '#ff4f1a'; x.beginPath(); x.arc(Math.cos(a) * (R - 22) , -Math.sin(a) * (R - 22), 5, 0, 7); x.fill();
  } else {
    const r = 10 + (R - 26) * Math.min(size / 30, 1) ** .6, g = x.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, 'rgba(242,242,242,1)'); g.addColorStop(.5, 'rgba(242,242,242,.35)'); g.addColorStop(1, 'rgba(242,242,242,0)');
    x.fillStyle = g; x.beginPath(); x.arc(0, 0, r, 0, 7); x.fill();
  }
  x.restore();
}
let dialDrag = false;
function dialSet(e) {
  if (S.kind !== 'motion') return; const r = dial.getBoundingClientRect();
  let a = Math.atan2(-(e.clientY - r.top - r.height / 2), e.clientX - r.left - r.width / 2) * 180 / Math.PI;
  if (a > 90) a -= 180; if (a < -90) a += 180; $('#angle').value = Math.round(a); manual();
}
dial.addEventListener('pointerdown', e => { dialDrag = true; dial.setPointerCapture(e.pointerId); dialSet(e); });
dial.addEventListener('pointermove', e => dialDrag && dialSet(e));
dial.addEventListener('pointerup', () => dialDrag = false);

/* ── viewer ── */
const view = $('#view'), stage = $('#stage');
function applyT() {
  stage.style.transform = `translate(${S.tx}px,${S.ty}px) scale(${S.scale})`;
  stage.style.setProperty('--inv', 1 / S.scale); stage.classList.toggle('px', S.scale > 2.5);
  $('#hZoom').textContent = Math.round(S.scale * 100) + '%';
}
function fit() {
  if (!S.w) return; const r = view.getBoundingClientRect(); if (!r.width) return;
  S.scale = Math.min((r.width - 48) / S.w, (r.height - 48) / S.h); S.tx = (r.width - S.w * S.scale) / 2; S.ty = (r.height - S.h * S.scale) / 2; applyT();
}
function zoomAt(f, cx, cy) { const ns = clamp(S.scale * f, .03, 32); f = ns / S.scale; S.tx = cx - (cx - S.tx) * f; S.ty = cy - (cy - S.ty) * f; S.scale = ns; applyT(); }
view.addEventListener('wheel', e => { if (!S.w) return; e.preventDefault(); const r = view.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY * .0016), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
let pan = null;
view.addEventListener('pointerdown', e => {
  if (!S.w || e.target.id === 'divider' || e.target.closest('button')) return;
  pan = { x: e.clientX, y: e.clientY, tx: S.tx, ty: S.ty }; view.setPointerCapture(e.pointerId); view.classList.add('pan');
});
view.addEventListener('pointermove', e => { if (pan) { S.tx = pan.tx + e.clientX - pan.x; S.ty = pan.ty + e.clientY - pan.y; applyT(); } });
view.addEventListener('pointerup', () => { pan = null; view.classList.remove('pan'); });
view.addEventListener('dblclick', fit);
const divider = $('#divider'); let dd = false;
divider.addEventListener('pointerdown', e => { dd = true; divider.setPointerCapture(e.pointerId); e.stopPropagation(); });
divider.addEventListener('pointermove', e => { if (!dd) return; const r = stage.getBoundingClientRect(); stage.style.setProperty('--p', clamp((e.clientX - r.left) / r.width * 100, 0, 100) + '%'); });
divider.addEventListener('pointerup', () => dd = false);
function setMode(m) { S.mode = m; stage.dataset.mode = m; setSeg('#modeSeg', m); }
$('#fit').onclick = fit;
const actual = () => { const r = view.getBoundingClientRect(); zoomAt(1 / S.scale, r.width / 2, r.height / 2); };
$('#z100').onclick = actual;
let held = null;
addEventListener('keydown', e => {
  if (!inStudio() || !S.w || e.target.type === 'number') return;
  if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) { held = S.mode; stage.dataset.mode = 'orig'; } }
  else if (e.key === 'f') fit(); else if (e.key === '1') actual();
});
addEventListener('keyup', e => { if (e.code === 'Space' && held) { stage.dataset.mode = held; held = null; } });
addEventListener('resize', () => inStudio() && fit());

/* ── loading ── */
function loadFile(f, preset) {
  if (!f || !f.type.startsWith('image/')) return toast('That file is not an image', true);
  const url = URL.createObjectURL(f), im = new Image();
  im.onload = () => {
    S.file = f; S.w = im.naturalWidth; S.h = im.naturalHeight; S.cur = null; S.origUrl = url; S.hist = []; drawFilm();
    stage.style.width = S.w + 'px'; stage.style.height = S.h + 'px';
    $('#before').src = url; $('#after').src = url; stage.hidden = false; $('#empty').hidden = true; $('#hud').hidden = false;
    $('#hDim').textContent = `${S.w} × ${S.h}`; setState('');
    ['#auto', '#run', '#sim'].forEach(s => $(s).disabled = false); $('#dl').disabled = true;
    stage.style.setProperty('--p', '50%'); setMode('split');
    if (!inStudio()) location.hash = '#/studio'; requestAnimationFrame(fit);
    if (preset) { setParams(preset); S.source = 'Sample'; S.conf = null; syncUI(); render(true); }
    else detect();
  };
  im.onerror = () => toast('Could not read that image', true); im.src = url;
}
async function loadSample(name) {
  try { const b = await (await fetch(`/static/samples/${name}_blur.jpg`)).blob(); loadFile(new File([b], name + '.jpg', { type: 'image/jpeg' }), SAMPLES[name]); }
  catch { toast('Could not load the sample', true); }
}
$$('[data-sample]').forEach(el => el.addEventListener('click', () => loadSample(el.dataset.sample)));
$('#pick').onclick = $('#replace').onclick = () => $('#file').click();
$('#file').onchange = e => { loadFile(e.target.files[0]); e.target.value = ''; };
['dragenter', 'dragover'].forEach(t => view.addEventListener(t, e => { e.preventDefault(); view.classList.add('over'); }));
['dragleave', 'drop'].forEach(t => view.addEventListener(t, e => { e.preventDefault(); view.classList.remove('over'); }));
view.addEventListener('drop', e => loadFile(e.dataTransfer.files[0]));
addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])][0]; if (f) loadFile(f); });

/* ── API ── */
function body(extra = {}) {
  const f = new FormData(); f.append('image', S.file); f.append('kind', S.kind); f.append('size', $('#size').value);
  f.append('angle', $('#angle').value); f.append('method', S.method); f.append('strength', strength());
  f.append('iters', $('#iters').value); f.append('sharpen', $('#sharpen').value);
  Object.entries(extra).forEach(([k, v]) => f.append(k, v)); return f;
}
function setState(t, working) { const s = $('#hState'); s.textContent = t; s.classList.toggle('on', !!working); }
async function fail(r) { const t = await r.text(); return new Error(t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || r.statusText); }
async function detect() {
  if (!S.file) return; $('#auto').disabled = true; setState('Measuring blur', true);
  try {
    const r = await fetch('/api/estimate', { method: 'POST', body: body() }); if (!r.ok) throw await fail(r);
    const p = await r.json(); setParams(p); S.source = 'Detected'; S.conf = p.confidence; syncUI(); await render(true);
  } catch (e) { toast('Detection failed. ' + e.message, true); setState(''); } finally { $('#auto').disabled = false; }
}
$('#auto').onclick = detect;

async function render(preview) {
  if (!S.file) return; S.ctl?.abort(); const ctl = S.ctl = new AbortController();
  setState(preview ? 'Preview' : 'Rendering', true);
  try {
    const r = await fetch('/api/deblur', { method: 'POST', body: body({ max_side: preview ? 640 : 2400 }), signal: ctl.signal });
    if (!r.ok) throw await fail(r);
    const blob = await r.blob(), url = URL.createObjectURL(blob), ms = +r.headers.get('X-Time-Ms') || 0;
    $('#after').src = url; S.cur = { url, blob }; $('#dl').disabled = false;
    setState(`${preview ? 'Preview' : 'Full quality'} · ${ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' s'}`);
    if (S.mode === 'orig') setMode('split');
    if (!preview) addHist(url, blob, ms);
  } catch (e) { if (e.name !== 'AbortError') { toast('Render failed. ' + e.message, true); setState(''); } }
}
$('#run').onclick = () => render(false);
$('#sim').onclick = async () => {
  setState('Applying blur', true);
  try {
    const r = await fetch('/api/blur', { method: 'POST', body: body({ noise: 0.002 }) }); if (!r.ok) throw await fail(r);
    loadFile(new File([await r.blob()], 'blurred.png', { type: 'image/png' }));
  } catch (e) { toast(e.message, true); setState(''); }
};
$('#dl').onclick = () => { if (!S.cur) return; const a = document.createElement('a'); a.href = S.cur.url; a.download = 'lucid-' + (S.file.name.replace(/\.[^.]+$/, '') || 'result') + '.png'; a.click(); };

/* ── filmstrip ── */
function addHist(url, blob, ms) {
  const label = { wiener: 'Wiener', rl: 'Richardson–Lucy', tikhonov: 'Tikhonov' }[S.method];
  const detail = S.kind === 'motion' ? `${$('#size').value}px ${$('#angle').value}°` : `σ ${$('#size').value}px`;
  const it = { url, blob, label, detail }; S.hist.push(it); if (S.hist.length > 24) S.hist.shift(); S.cur = it; drawFilm(it);
}
function drawFilm(active) {
  const f = $('#film'), was = f.childElementCount; f.innerHTML = ''; if (!S.hist.length) return;
  const cell = (url, title, sub, on, click, dbl) => {
    const b = document.createElement('button'); b.className = 'cell' + (on ? ' on' : '');
    const img = new Image(); img.src = url; const d = document.createElement('div'); const t = document.createElement('b'); t.textContent = title; d.append(t, sub);
    b.append(img, d); b.onclick = click; if (dbl) { b.ondblclick = dbl; b.title = 'Double-click to use as the new input'; } f.appendChild(b);
  };
  cell(S.origUrl, 'Original', `${S.w}×${S.h}`, false, () => setMode('orig'));
  S.hist.forEach((it, i) => cell(it.url, `${i + 1}. ${it.label}`, it.detail, it === active,
    () => { $('#after').src = it.url; S.cur = it; $('#dl').disabled = false; setMode('split'); drawFilm(it); },
    () => loadFile(new File([it.blob], 'pass.png', { type: 'image/png' }))));
  f.scrollLeft = f.scrollWidth;
  if (!was) requestAnimationFrame(fit);
}

syncUI(); route();

import type { AppContext, RenderRecord } from '../../app/context';
import { downloadBlob } from '../../ui/image-io';
import { buildBundle, saveText } from './bundle';
import { parseReport, verifyFile, type VerifyOutcome } from './verify';
import type { ReportData } from './model';
import { kernelDetail, METHOD_LABEL } from '../../app/state';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text?: string): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
};

let uid = 0;
function field(label: string, control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): HTMLElement {
  const id = `rp-f${++uid}`;
  control.id = id;
  const wrap = el('div', { class: 'rp-field' });
  wrap.append(el('label', { for: id }, label), control);
  return wrap;
}

const describe = (r: RenderRecord, i: number, n: number): string => {
  const t = new Date(r.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p = r.params;
  const how = p.method === 'neural' ? kernelDetail(p, r.neural) : `${p.kind} ${p.size}px`;
  return `#${i + 1} ${i === n - 1 ? '(latest) ' : ''}${METHOD_LABEL[p.method]}, ${how}${r.region ? ', region' : ''}, ${t}`;
};

export interface ReportDialog {
  open(): void;
}

export function createReportDialog(app: AppContext): ReportDialog {
  const dlg = el('dialog', { class: 'rp', 'aria-labelledby': 'rp-title' });
  const form = el('div', { class: 'rp-body' });
  const head = el('div', { class: 'rp-head' });
  head.append(el('h2', { id: 'rp-title' }, 'Case report'));
  const close = el('button', { type: 'button', class: 'sb flat', 'aria-label': 'Close' }, 'Close');
  close.addEventListener('click', () => dlg.close());
  head.append(close);

  const tabs = el('div', { class: 'tabs rp-tabs', role: 'tablist' });
  const tabExport = el('button', { type: 'button', role: 'tab', class: 'on', 'aria-selected': 'true' }, 'Export');
  const tabVerify = el('button', { type: 'button', role: 'tab', 'aria-selected': 'false' }, 'Verify');
  tabs.append(tabExport, tabVerify);

  /* ── export ── */
  const exp = el('div', { class: 'rp-pane', role: 'tabpanel' });
  const select = el('select');
  const ref = el('input', { type: 'text', autocomplete: 'off' });
  const operator = el('input', { type: 'text', autocomplete: 'off' });
  const notes = el('textarea', { rows: '3' });
  const privacy = el('p', { class: 'rp-hint' }, 'Optional. Nothing typed here is stored or sent anywhere; it only goes into the exported files.');
  const actions = el('div', { class: 'rp-actions' });
  const btnHtml = el('button', { type: 'button', class: 'sb go' }, 'Download report (HTML)');
  const btnJson = el('button', { type: 'button', class: 'sb' }, 'Download data (JSON)');
  const btnPng = el('button', { type: 'button', class: 'sb' }, 'Enhanced image (PNG)');
  actions.append(btnHtml, btnJson, btnPng);
  exp.append(field('Render to report', select), privacy, field('Case reference', ref), field('Operator', operator), field('Notes', notes), actions);

  const selected = (): RenderRecord | undefined => app.getHistory()[Number(select.value)];
  function fillSelect(): void {
    const hist = app.getHistory();
    select.replaceChildren(...hist.map((r, i) => el('option', { value: String(i) }, describe(r, i, hist.length))));
    select.value = String(hist.length - 1);
  }

  async function run(kind: 'html' | 'json' | 'png', button: HTMLButtonElement): Promise<void> {
    const image = app.getImage();
    const record = selected();
    if (!image || !record) return app.toast('Render an image first.', 'error');
    button.disabled = true;
    try {
      const b = await buildBundle(image, record, { reference: ref.value, operator: operator.value, notes: notes.value });
      if (kind === 'html') saveText(b.html, 'text/html', `${b.baseName}.html`);
      else if (kind === 'json') saveText(b.json, 'application/json', `${b.baseName}.json`);
      else downloadBlob(b.png, b.report.enhanced.fileName);
      app.toast(kind === 'html' ? 'Report saved.' : kind === 'json' ? 'Report data saved.' : 'Enhanced image saved.');
    } catch (err) {
      app.toast(`Export failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      button.disabled = false;
    }
  }
  btnHtml.addEventListener('click', () => void run('html', btnHtml));
  btnJson.addEventListener('click', () => void run('json', btnJson));
  btnPng.addEventListener('click', () => void run('png', btnPng));

  /* ── verify ── */
  const ver = el('div', { class: 'rp-pane', role: 'tabpanel', hidden: '' });
  const drop = el('label', { class: 'rp-drop' });
  const pick = el('input', { type: 'file', multiple: '', accept: '.json,application/json,image/*' });
  drop.append(el('span', {}, 'Drop the report JSON and an image here, or choose files'), pick);
  const slotReport = el('p', { class: 'rp-slot mono' }, 'Report JSON: none');
  const slotImage = el('p', { class: 'rp-slot mono' }, 'Image: none');
  const result = el('div', { class: 'rp-result', role: 'status', 'aria-live': 'polite' });
  const verHint = el('p', { class: 'rp-hint' }, 'To check the enhanced image, use the exact PNG saved with "Enhanced image (PNG)" on the Export tab. Re-exporting from the studio can produce different bytes.');
  ver.append(verHint, drop, slotReport, slotImage, result);

  let report: ReportData | null = null;
  let image: File | null = null;

  async function check(): Promise<void> {
    result.className = 'rp-result';
    result.replaceChildren();
    if (!report || !image) return;
    const { sha256, outcome } = await verifyFile(report, image);
    const text: Record<VerifyOutcome, string> = {
      original: 'Matches the original. This file is byte-identical to the original in the report.',
      enhanced: 'Matches the enhanced image. This file is byte-identical to the exported PNG in the report.',
      neither: 'No match. This file is neither the original nor the enhanced image from this report.',
    };
    result.classList.add(outcome === 'neither' ? 'bad' : 'ok');
    result.append(el('strong', {}, outcome === 'neither' ? 'Does not match' : 'Match'), el('p', {}, text[outcome]), el('code', { class: 'mono' }, `SHA-256 ${sha256}`));
  }

  async function take(files: FileList | File[]): Promise<void> {
    let bad = false;
    for (const f of Array.from(files)) {
      if (/\.json$/i.test(f.name) || f.type === 'application/json') {
        const parsed = parseReport(await f.text());
        if (parsed.ok) {
          report = parsed.report;
          slotReport.textContent = `Report JSON: ${f.name}`;
        } else {
          report = null;
          slotReport.textContent = 'Report JSON: none';
          result.className = 'rp-result bad';
          result.replaceChildren(el('strong', {}, 'Cannot read report'), el('p', {}, parsed.error));
          bad = true;
        }
      } else {
        image = f;
        slotImage.textContent = `Image: ${f.name}`;
      }
    }
    if (!bad) await check();
  }
  pick.addEventListener('change', () => { if (pick.files) void take(pick.files); pick.value = ''; });
  for (const t of ['dragenter', 'dragover']) drop.addEventListener(t, (ev) => { ev.preventDefault(); drop.classList.add('over'); });
  for (const t of ['dragleave', 'drop']) drop.addEventListener(t, () => drop.classList.remove('over'));
  drop.addEventListener('drop', (ev) => { ev.preventDefault(); if (ev.dataTransfer) void take(ev.dataTransfer.files); });

  function show(which: 'export' | 'verify'): void {
    const isExp = which === 'export';
    exp.hidden = !isExp;
    ver.hidden = isExp;
    tabExport.classList.toggle('on', isExp);
    tabVerify.classList.toggle('on', !isExp);
    tabExport.setAttribute('aria-selected', String(isExp));
    tabVerify.setAttribute('aria-selected', String(!isExp));
  }
  tabExport.addEventListener('click', () => show('export'));
  tabVerify.addEventListener('click', () => show('verify'));

  form.append(head, tabs, exp, ver);
  dlg.append(form);
  // Keep keys inside the modal: window-level studio shortcuts (region Escape, F, R...) must not fire behind it.
  dlg.addEventListener('keydown', (ev) => ev.stopPropagation());
  dlg.addEventListener('click', (ev) => { if (ev.target === dlg) dlg.close(); });
  document.body.append(dlg);

  return {
    open() {
      fillSelect();
      show('export');
      dlg.showModal();
    },
  };
}

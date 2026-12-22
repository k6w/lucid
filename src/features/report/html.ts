import { escapeHtml as e } from './escape';
import { METHOD_LABEL, SCALE_LABEL } from '../../app/state';
import type { ReportData } from './model';

export interface ReportImages {
  /** Data URLs. */
  original: string;
  enhanced: string;
  /** The original cropped to the region, when a region was used. */
  crop?: string;
  /** The enhanced image cropped to the region. */
  enhancedCrop?: string;
}

const CSS = `
@page{size:auto;margin:16mm}
*{box-sizing:border-box}
html{background:#e9e8e4}
body{margin:0;font-variant-numeric:lining-nums;color:#161616;font:11pt/1.5 Georgia,"Times New Roman",serif}
main{max-width:190mm;margin:0 auto;background:#fff;padding:18mm 16mm}
h1{font:600 22pt/1.15 "Segoe UI",Helvetica,Arial,sans-serif;letter-spacing:-.01em;margin:0 0 4mm}
h2{font:600 8.5pt/1 "Segoe UI",Helvetica,Arial,sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#555;margin:9mm 0 3mm;padding-top:3mm;border-top:1.5px solid #161616}
.lede{margin:0;color:#444}
table{width:100%;border-collapse:collapse;font-size:10pt}
th,td{text-align:left;vertical-align:top;padding:1.6mm 0;border-bottom:.5px solid #cfcdc6}
th{width:34%;padding-right:4mm;font:500 9pt/1.5 "Segoe UI",Helvetica,Arial,sans-serif;color:#555}
td.m,.m{font-family:Consolas,"Courier New",monospace;font-size:9pt;overflow-wrap:anywhere;word-break:break-all}
td.t{white-space:pre-wrap;overflow-wrap:anywhere}
.imgs{display:grid;grid-template-columns:1fr 1fr;gap:5mm;margin:0}
figure{margin:0;break-inside:avoid}
figure.wide{grid-column:1/-1}
.frame{position:relative;border:.5px solid #999;background:#ddd;line-height:0}
.frame img{width:100%;height:auto;max-height:110mm;object-fit:contain;background:#ddd}
.box{position:absolute;border:1.5px solid #ff4f1a;pointer-events:none}
figcaption{font:9pt/1.4 "Segoe UI",Helvetica,Arial,sans-serif;color:#444;margin-top:1.5mm}
.note{border-left:3px solid #161616;padding:1mm 0 1mm 4mm;margin:0}
footer{margin-top:9mm;font:8pt/1.4 "Segoe UI",Helvetica,Arial,sans-serif;color:#777}
@media(max-width:640px){main{padding:7mm 5mm}.imgs{grid-template-columns:1fr}}
@media print{html{background:none}main{max-width:none;padding:0}.frame img{max-height:95mm}}
`;

const row = (label: string, value: string, cls = ''): string =>
  `<tr><th scope="row">${e(label)}</th><td${cls ? ` class="${cls}"` : ''}>${value}</td></tr>`;

const fmtBytes = (n: number): string => `${n.toLocaleString('en-US')} bytes`;

/** Builds the whole self-contained report document. Every dynamic string goes through escapeHtml. */
export function renderReportHtml(r: ReportData, images: ReportImages): string {
  const s = r.settings;
  const region = s.region;
  const caseRows = [
    row('Case reference', r.case.reference ? e(r.case.reference) : '—'),
    row('Operator', r.case.operator ? e(r.case.operator) : '—'),
    row('Notes', r.case.notes ? e(r.case.notes) : '—', 't'),
  ].join('');

  const box = region
    ? `<span class="box" style="left:${(region.x / r.original.width) * 100}%;top:${(region.y / r.original.height) * 100}%;width:${(region.width / r.original.width) * 100}%;height:${(region.height / r.original.height) * 100}%"></span>`
    : '';

  const figures = [
    `<figure><div class="frame"><img src="${e(images.original)}" alt="Original image">${box}</div><figcaption>Original, ${r.original.width} × ${r.original.height} px${region ? ' (region outlined)' : ''}</figcaption></figure>`,
    `<figure><div class="frame"><img src="${e(images.enhanced)}" alt="Enhanced image"></div><figcaption>Enhanced, ${r.enhanced.width} × ${r.enhanced.height} px${region ? ' (region deblurred, rest unchanged)' : ''}</figcaption></figure>`,
    images.crop
      ? `<figure><div class="frame"><img src="${e(images.crop)}" alt="Region of the original"></div><figcaption>Original, region crop, ${region ? `${region.width} × ${region.height}` : ''} px</figcaption></figure>`
      : '',
    images.enhancedCrop
      ? `<figure><div class="frame"><img src="${e(images.enhancedCrop)}" alt="Region of the enhanced image"></div><figcaption>Enhanced, region crop, ${region ? `${region.width} × ${region.height}` : ''} px</figcaption></figure>`
      : '',
  ].join('');

  const engineRows =
    s.method === 'neural'
      ? [
          row('Engine', 'Neural network'),
          row('Model', s.model ? e(s.model) : 'not recorded', 'm'),
          row('Blur length setting', s.scale !== null ? `${e(SCALE_LABEL[s.scale] ?? 'Reduced')}, working scale ${e(s.scale)}` : 'not recorded'),
          row('Ran on', s.backend === 'webgpu' ? 'GPU (WebGPU)' : s.backend === 'wasm' ? 'CPU (WebAssembly)' : 'not recorded'),
        ]
      : [
          row('Blur type', s.blurKind === 'motion' ? 'Linear motion' : 'Gaussian'),
          row(s.blurKind === 'motion' ? 'Blur length' : 'Blur sigma', `${e(s.size)} px`),
          row('Blur angle', s.blurKind === 'motion' ? `${e(s.angle)}°` : 'not applicable'),
          row('Engine', e(s.method === 'wiener' ? 'Wiener filter' : METHOD_LABEL[s.method].replace('–', '-'))),
          s.strength !== null ? row('Strength', e(s.strength)) : '',
          s.iterations !== null ? row('Iterations', e(s.iterations)) : '',
        ];

  const settingRows = [
    ...engineRows,
    row('Sharpen', s.sharpen ? `${e(s.sharpen)}%` : 'off'),
    row('Region', region ? `x ${e(region.x)}, y ${e(region.y)}, ${e(region.width)} × ${e(region.height)} px` : 'whole image'),
    row('Original dimensions', `${e(r.original.width)} × ${e(r.original.height)} px`),
    row('Enhanced dimensions', `${e(r.enhanced.width)} × ${e(r.enhanced.height)} px`),
  ].join('');

  const provenanceRows = [
    row('Original file name', e(r.original.fileName)),
    row('Original size', e(fmtBytes(r.original.byteSize))),
    row('Original SHA-256', e(r.original.sha256), 'm'),
    row('Enhanced file name', e(r.enhanced.fileName)),
    row('Enhanced PNG size', e(fmtBytes(r.enhanced.byteSize))),
    row('Enhanced PNG SHA-256', e(r.enhanced.sha256), 'm'),
    row('Render time', `${e(r.render.elapsedMs)} ms`),
    row('Rendered at', e(r.render.renderedAt), 'm'),
    row('Report exported at', e(r.generatedAt), 'm'),
    row('Software', `${e(r.generator.name)} ${e(r.generator.version)}`),
    row('Browser', e(r.generator.userAgent), 'm'),
  ].join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Image enhancement report${r.case.reference ? ` – ${e(r.case.reference)}` : ''}</title>
<style>${CSS}</style>
</head>
<body>
<main>
<h1>Image enhancement report</h1>
<p class="lede">Record of one deblurring run, with the settings and file hashes needed to check the result.</p>
<h2>Case</h2>
<table>${caseRows}</table>
<h2>Images</h2>
<div class="imgs">${figures}</div>
<h2>Settings</h2>
<table>${settingRows}</table>
<h2>Provenance</h2>
<table>${provenanceRows}</table>
<h2>Statement</h2>
<p class="note">${e(r.statement)}</p>
<footer>Report schema version ${e(r.schemaVersion)}. A matching JSON file has the same data without the images.</footer>
</main>
</body>
</html>
`;
}

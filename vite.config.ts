import { copyFileSync, createReadStream, mkdirSync, readFileSync } from 'node:fs';
import { defaultClientConditions, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/**
 * Files in public/ that belong to the offline shell. Sample photographs are cached on first use
 * instead. Listed by hand so a missing file fails the build rather than the install.
 */
const PUBLIC_SHELL = [
  'fonts/geist.woff2', 'fonts/geist-mono.woff2', 'manifest.webmanifest',
  'icons/favicon.svg', 'icons/favicon-32.png', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon.svg',
  'samples/street_thumb.jpg', 'samples/menu_thumb.jpg', 'samples/police_thumb.jpg',
  // The model's small files. Kept with each build, so a new deploy still works offline with the cached weights.
  'models/nafnet64/model.json', 'models/nafnet64/nafnet64.fp16.onnx', 'models/nafnet64/nafnet64.fp32.onnx',
];

const ORT = 'node_modules/onnxruntime-web';
const ORT_VERSION = (JSON.parse(readFileSync(`${ORT}/package.json`, 'utf8')) as { version: string }).version;
/** The runtime build that has both the WebGPU and the CPU backend. */
const ORT_FILES = ['ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm'];

/**
 * Serves ONNX Runtime's WebAssembly from ort/<version>/. It is copied, not bundled: the runtime
 * starts its threads from its own script, so that script has to keep its own URL.
 */
function onnxRuntime(): Plugin {
  let outDir = 'dist';
  return {
    name: 'lucid-ort',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = ORT_FILES.find((f) => req.url?.split('?')[0]?.endsWith(`/ort/${ORT_VERSION}/${f}`));
        if (!file) return next();
        res.setHeader('content-type', file.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
        for (const [name, value] of Object.entries(ISOLATION)) res.setHeader(name, value);
        createReadStream(`${ORT}/dist/${file}`).pipe(res);
      });
    },
    writeBundle() {
      const dir = `${outDir}/ort/${ORT_VERSION}`;
      mkdirSync(dir, { recursive: true });
      for (const f of ORT_FILES) copyFileSync(`${ORT}/dist/${f}`, `${dir}/${f}`);
      copyFileSync('public/models/ONNXRUNTIME-LICENSE.txt', `${dir}/LICENSE.txt`);
    },
  };
}

/** What a page needs for WebAssembly threads. On GitHub Pages the service worker adds these. */
const ISOLATION = { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' };

/** 64-bit FNV-1a over everything that ships, as 16 hex digits. Enough to tell builds apart. */
function contentHash() {
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n, mask = (1n << 64n) - 1n;
  const enc = new TextEncoder();
  return {
    update(data: string | Uint8Array) {
      for (const b of typeof data === 'string' ? enc.encode(data) : data) h = ((h ^ BigInt(b)) * prime) & mask;
      return this;
    },
    hex: () => h.toString(16).padStart(16, '0'),
  };
}

/**
 * Emits sw.js from src/pwa/sw.js with this build's file list and a version hashed from the
 * file contents, so every deploy gets its own cache name. No plugin dependency: ~30 lines here.
 */
function serviceWorker(): Plugin {
  let publicDir = 'public';
  let root = '.';
  return {
    name: 'lucid-sw',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      publicDir = config.publicDir;
      root = config.root;
    },
    generateBundle(_options, bundle) {
      const hash = contentHash();
      const files: string[] = ['./'];
      for (const [fileName, out] of Object.entries(bundle).sort(([a], [b]) => a.localeCompare(b))) {
        if (fileName.endsWith('.map')) continue;
        files.push(fileName);
        hash.update(fileName).update(out.type === 'chunk' ? out.code : out.source);
      }
      for (const rel of PUBLIC_SHELL) {
        files.push(rel);
        hash.update(rel).update(readFileSync(`${publicDir}/${rel}`));
      }
      const template = readFileSync(`${root}/src/pwa/sw.js`, 'utf8');
      hash.update(template);
      const source = template
        .replace("'__LUCID_VERSION__'", JSON.stringify(hash.hex()))
        .replace('__LUCID_ORT__', `ort/${ORT_VERSION}/`)
        .replace('__LUCID_PRECACHE__', JSON.stringify(files));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

// Relative base so the build works from any GitHub Pages sub-path.
export default defineConfig({
  base: './',
  plugins: [onnxRuntime(), serviceWorker()],
  // Picks the ONNX Runtime entry that loads its WebAssembly from ort/ instead of bundling it.
  resolve: { conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions] },
  server: { headers: ISOLATION },
  preview: { headers: ISOLATION },
  worker: { format: 'es' },
  build: { target: 'es2022', sourcemap: true },
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
});

import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vitest/config';

/**
 * Files in public/ that belong to the offline shell. Sample photographs are cached on first use
 * instead. Listed by hand so a missing file fails the build rather than the install.
 */
const PUBLIC_SHELL = [
  'fonts/geist.woff2', 'fonts/geist-mono.woff2', 'manifest.webmanifest',
  'icons/favicon.svg', 'icons/favicon-32.png', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon.svg',
  'samples/police_thumb.jpg', 'samples/sign_thumb.jpg', 'samples/cafe_thumb.jpg',
];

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
        .replace('__LUCID_PRECACHE__', JSON.stringify(files));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

// Relative base so the build works from any GitHub Pages sub-path.
export default defineConfig({
  base: './',
  plugins: [serviceWorker()],
  worker: { format: 'es' },
  build: { target: 'es2022', sourcemap: true },
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
});

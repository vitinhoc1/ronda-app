import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };
/** Identificador único de cada build: o app compara com /version.json para saber se há versão nova. */
const BUILD_ID = createHash('sha256').update(pkg.version + Date.now()).digest('hex').slice(0, 12);
/** Arquivos grandes (OCR e leitor de PDF): fora da instalação, guardados sob demanda num cache próprio. */
const isHeavy = (f: string) => f.startsWith('ocr/') || /pdf\.worker/.test(f);

const CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; connect-src 'self' https: blob: data:; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'";

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** CSP only in the production build (the dev server needs an inline preamble) + offline service worker with a precache list. */
function pwa(): Plugin {
  return {
    name: 'ronda-pwa',
    apply: 'build',
    transformIndexHtml: (html) => html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
    generateBundle(_opts, bundle) {
      const publicDir = join(process.cwd(), 'public');
      const files = [...Object.keys(bundle), ...walk(publicDir).map((p) => relative(publicDir, p).split('\\').join('/'))]
        .filter((f) => !f.endsWith('.map') && f !== 'sw.js')
        .sort();
      const tpl = readFileSync(join(process.cwd(), 'src/sw-template.js'), 'utf8');
      const core = ['./', './index.html', ...files.filter((f) => f !== 'index.html' && !isHeavy(f)).map((f) => './' + f)];
      const heavy = files.filter(isHeavy).map((f) => './' + f);
      const source = tpl.replace('__VERSION__', BUILD_ID).replace('__FILES__', JSON.stringify(core)).replace('__HEAVY__', JSON.stringify(heavy));
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD_ID, version: pkg.version }) });
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), pwa()],
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID), __APP_VERSION__: JSON.stringify(`${pkg.version} · ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`) },
  build: { target: ['es2020', 'safari15', 'chrome100'], chunkSizeWarningLimit: 1500 },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
} as never);

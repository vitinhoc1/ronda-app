import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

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
      const version = createHash('sha256').update(files.join('|') + pkg.version + Date.now()).digest('hex').slice(0, 12);
      const tpl = readFileSync(join(process.cwd(), 'src/sw-template.js'), 'utf8');
      const source = tpl.replace('__VERSION__', version).replace('__FILES__', JSON.stringify(['./', './index.html', ...files.filter((f) => f !== 'index.html').map((f) => './' + f)]));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), pwa()],
  define: { __APP_VERSION__: JSON.stringify(`${pkg.version} · ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`) },
  build: { target: ['es2020', 'safari15', 'chrome100'], chunkSizeWarningLimit: 1500 },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
} as never);

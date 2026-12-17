// Copia worker, núcleo WASM e dados de idioma do Tesseract para public/ocr,
// para que o OCR funcione 100% offline e sem enviar imagens a terceiros.
import { copyFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const out = 'public/ocr';
mkdirSync(out, { recursive: true });
const files = [
  ['node_modules/tesseract.js/dist/worker.min.js', 'worker.min.js'],
  ['node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js'],
  ['node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js', 'tesseract-core-lstm.wasm.js'],
  ['node_modules/@tesseract.js-data/por/4.0.0_best_int/por.traineddata.gz', 'por.traineddata.gz'],
];
for (const [src, dst] of files) {
  if (!existsSync(src)) { console.warn('[ocr] ausente:', src); continue; }
  copyFileSync(src, join(out, dst));
}
console.log('[ocr] recursos copiados para', out);

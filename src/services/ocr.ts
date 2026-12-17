// OCR 100% local (Tesseract WASM + dados de português servidos pelo próprio app).
// As imagens não saem do aparelho.
import type { Worker } from 'tesseract.js';

let workerP: Promise<Worker> | null = null;

async function getWorker(onProgress?: (p: number) => void): Promise<Worker> {
  if (!workerP) {
    workerP = (async () => {
      const { createWorker } = await import('tesseract.js');
      const base = new URL('./ocr/', document.baseURI).href;
      return createWorker('por', 1, {
        workerPath: base + 'worker.min.js',
        corePath: base,
        langPath: base,
        gzip: true,
        logger: (m: { status: string; progress: number }) => { if (m.status === 'recognizing text') progressCb?.(m.progress); },
      });
    })();
    workerP.catch(() => { workerP = null; });
  }
  progressCb = onProgress;
  return workerP;
}

let progressCb: ((p: number) => void) | undefined;

/** Reduz imagens grandes (fotos de 12 MP) para acelerar o OCR. */
async function prepare(file: Blob): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const max = 2400;
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (scale === 1) return file;
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    const ctx = c.getContext('2d')!;
    ctx.filter = 'grayscale(1) contrast(1.15)';
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise((res) => c.toBlob((b) => res(b ?? file), 'image/png'));
  } catch {
    return file;
  }
}

export async function recognizeImages(files: Blob[], onProgress?: (done: number, total: number, p: number) => void): Promise<string> {
  const out: string[] = [];
  for (let i = 0; i < files.length; i++) {
    const w = await getWorker((p) => onProgress?.(i, files.length, p));
    const img = await prepare(files[i]);
    const { data } = await w.recognize(img);
    out.push(data.text);
    onProgress?.(i + 1, files.length, 1);
  }
  return out.join('\n\n');
}

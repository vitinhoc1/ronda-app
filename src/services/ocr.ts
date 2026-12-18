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

/**
 * Reconhece regiões (células de uma tabela) uma a uma: cada recorte é ampliado para o texto
 * pequeno da planilha ficar legível e lido como bloco único de texto.
 */
export async function recognizeRegions(img: ImageBitmap, regions: { x: number; y: number; w: number; h: number }[], onProgress?: (done: number, total: number) => void): Promise<string[]> {
  const w = await getWorker();
  const out: string[] = [];
  // Texto de planilha costuma ter 8–12 px: amplia até ~3x (limitado pelo tamanho do recorte)
  const scale = Math.max(1, Math.min(3, 3600 / img.width));
  await w.setParameters({ tessedit_pageseg_mode: '6' as never, preserve_interword_spaces: '1' });
  try {
    for (let i = 0; i < regions.length; i++) {
      onProgress?.(i, regions.length);
      const r = regions[i];
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(r.w * scale));
      c.height = Math.max(1, Math.round(r.h * scale));
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.filter = 'grayscale(1) contrast(1.2)';
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
      const { data } = await w.recognize(c);
      out.push(data.text);
    }
  } finally {
    await w.setParameters({ tessedit_pageseg_mode: '3' as never, preserve_interword_spaces: '0' });
  }
  onProgress?.(regions.length, regions.length);
  return out;
}

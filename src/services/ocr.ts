// OCR 100% local (Tesseract WASM + dados de português servidos pelo próprio app).
// As imagens não saem do aparelho.
import type { Worker } from 'tesseract.js';
import { grayToRgba, preprocess, toGray, type PrepInfo } from './imgproc';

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

/**
 * Como o Tesseract segmenta a página, por tipo de documento:
 * - 'tabela' (laboratório, prescrição, lista de pacientes, sinais vitais): PSM 6, bloco único — mantém as linhas inteiras;
 * - 'colunas' (tela do prontuário em colunas): PSM 4, uma coluna de texto de tamanhos variados;
 * - 'texto' (laudos, descrição cirúrgica): PSM 3, automático.
 * Em todos, preserve_interword_spaces mantém o espaçamento entre colunas.
 */
export type OcrMode = 'tabela' | 'colunas' | 'texto';
const PSM: Record<OcrMode, string> = { tabela: '6', colunas: '4', texto: '3' };

/** Palavra com confiança baixa (0–100), para destacar na conferência. */
export interface OcrWord { text: string; conf: number }
export interface OcrResult { text: string; lowConf: OcrWord[]; info: PrepInfo[] }

/** Abaixo disto a palavra é destacada para conferência. */
export const LOW_CONF = 70;

/** Prepara a imagem: perspectiva, escala (letras com ~26 px), inclinação e binarização de Sauvola. Sempre roda. */
async function prepare(file: Blob): Promise<{ img: HTMLCanvasElement | Blob; info?: PrepInfo }> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
    // fotos de 12 MP: reduz antes de medir (a escala final é decidida pelo tamanho das letras)
    const k = Math.min(1, 3200 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    const g = toGray(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
    const { img, info } = preprocess(g, { maxSide: 4000 });
    const out = document.createElement('canvas');
    out.width = img.w;
    out.height = img.h;
    out.getContext('2d')!.putImageData(new ImageData(grayToRgba(img) as Uint8ClampedArray<ArrayBuffer>, img.w, img.h), 0, 0);
    return { img: out, info };
  } catch {
    return { img: file };
  }
}

function lowWords(data: { words?: { text: string; confidence: number }[] }): OcrWord[] {
  return (data.words ?? []).filter((w) => w.text.trim().length > 1 && w.confidence < LOW_CONF && /[\p{L}\d]/u.test(w.text)).map((w) => ({ text: w.text.trim(), conf: Math.round(w.confidence) }));
}

export async function recognizeImagesDetailed(files: Blob[], onProgress?: (done: number, total: number, p: number) => void, mode: OcrMode = 'texto'): Promise<OcrResult> {
  const out: string[] = [];
  const low: OcrWord[] = [];
  const info: PrepInfo[] = [];
  const w0 = await getWorker();
  await w0.setParameters({ tessedit_pageseg_mode: PSM[mode] as never, preserve_interword_spaces: '1' });
  try {
    for (let i = 0; i < files.length; i++) {
      const w = await getWorker((p) => onProgress?.(i, files.length, p));
      const { img, info: inf } = await prepare(files[i]);
      if (inf) info.push(inf);
      const { data } = await w.recognize(img);
      out.push(data.text);
      low.push(...lowWords(data as never));
      onProgress?.(i + 1, files.length, 1);
    }
  } finally {
    await w0.setParameters({ tessedit_pageseg_mode: '3' as never, preserve_interword_spaces: '0' });
  }
  return { text: out.join('\n\n'), lowConf: low, info };
}

export async function recognizeImages(files: Blob[], onProgress?: (done: number, total: number, p: number) => void, mode: OcrMode = 'texto'): Promise<string> {
  return (await recognizeImagesDetailed(files, onProgress, mode)).text;
}

/**
 * Reconhece regiões (células de uma tabela) uma a uma: cada recorte é ampliado para o texto
 * pequeno da planilha ficar legível e lido como bloco único de texto.
 */
export async function recognizeRegions(img: ImageBitmap, regions: { x: number; y: number; w: number; h: number }[], onProgress?: (done: number, total: number) => void, low?: OcrWord[]): Promise<string[]> {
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
      low?.push(...lowWords(data as never));
    }
  } finally {
    await w.setParameters({ tessedit_pageseg_mode: '3' as never, preserve_interword_spaces: '0' });
  }
  onProgress?.(regions.length, regions.length);
  return out;
}

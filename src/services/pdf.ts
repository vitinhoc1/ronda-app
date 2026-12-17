// Extração de texto de PDF no próprio aparelho (pdf.js), reconstruindo linhas
// pela posição vertical dos itens. PDFs escaneados (sem texto) caem no OCR.
// Build "legacy" do pdf.js (compatível com Safari/iOS mais antigos) e carregado sob demanda,
// para que o leitor de PDF nunca impeça a abertura do app.
import { itemsToLines, type RawPdfItem } from './pdfLines';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

type PdfJs = typeof import('pdfjs-dist');
let lib: Promise<PdfJs> | undefined;
function loadPdfJs(): Promise<PdfJs> {
  lib ??= (import('pdfjs-dist/legacy/build/pdf.mjs') as unknown as Promise<PdfJs>).then((m) => {
    m.GlobalWorkerOptions.workerSrc = workerUrl;
    return m;
  });
  return lib;
}

export interface PdfTextItem { x: number; y: number; w: number; s: string }

export async function pdfToText(file: Blob): Promise<{ text: string; pages: number; scanned: boolean; items: PdfTextItem[][] }> {
  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
  const pages: string[] = [];
  const positioned: PdfTextItem[][] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const raw: RawPdfItem[] = [];
    const pageItems: PdfTextItem[] = [];
    for (const it of content.items as { str: string; transform: number[]; width?: number }[]) {
      if (!('str' in it)) continue;
      if (it.str.trim()) pageItems.push({ x: it.transform[4], y: it.transform[5], w: it.width ?? 0, s: it.str });
      raw.push({ x: it.transform[4], y: it.transform[5], s: it.str });
    }
    const lines = itemsToLines(raw);
    pages.push(lines.join('\n'));
    positioned.push(pageItems);
  }
  const text = pages.join('\n\n');
  return { text, pages: doc.numPages, scanned: text.replace(/\s/g, '').length < 30, items: positioned };
}

/** Renderiza páginas de PDF escaneado em imagens para OCR. */
export async function pdfToImages(file: Blob, maxPages = 10): Promise<Blob[]> {
  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
  const out: Blob[] = [];
  for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 2 });
    const c = document.createElement('canvas');
    c.width = vp.width;
    c.height = vp.height;
    await page.render({ canvasContext: c.getContext('2d')!, viewport: vp }).promise;
    out.push(await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/png')));
  }
  return out;
}

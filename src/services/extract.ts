// Obtém texto de qualquer origem: texto colado, PDF (com ou sem camada de texto) ou imagens.
import { pdfToImages, pdfToText, type PdfTextItem } from './pdf';
import { recognizeImages } from './ocr';
import { ocrTable } from './tableOcr';

export type Origin = 'texto' | 'pdf' | 'imagem';

/** Tabela em texto legível (para "Ver texto reconhecido"). */
export function tableText(t: string[][]): string {
  return t.map((r) => r.map((c, i) => (c ? `[${i + 1}] ${c}` : '')).filter(Boolean).join('\n')).filter(Boolean).join('\n\n────────\n\n');
}

/** opts.tables: imagens com grade (print de planilha, como o censo) são lidas célula por célula. */
export async function textFromFiles(files: File[], onProgress?: (msg: string) => void, opts: { tables?: boolean } = {}): Promise<{ text: string; origin: Origin; names: string; pdfPages?: PdfTextItem[][]; tables?: string[][][] }> {
  const tables: string[][][] = [];
  const parts: string[] = [];
  const pdfPages: PdfTextItem[][] = [];
  let origin: Origin = 'imagem';
  const images: File[] = [];
  for (const f of files) {
    if (f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')) {
      origin = 'pdf';
      onProgress?.(`Lendo PDF ${f.name}…`);
      const r = await pdfToText(f);
      if (r.scanned) {
        onProgress?.('PDF escaneado: reconhecendo texto (OCR)…');
        const imgs = await pdfToImages(f);
        parts.push(await recognizeImages(imgs, (d, t, p) => onProgress?.(`OCR página ${Math.min(d + 1, t)}/${t} – ${Math.round(p * 100)}%`)));
      } else { parts.push(r.text); pdfPages.push(...r.items); }
    } else if (f.type.startsWith('text/') || /\.(txt|html?|csv)$/i.test(f.name)) {
      origin = 'texto';
      parts.push(await f.text());
    } else {
      if (opts.tables) {
        onProgress?.(`Procurando tabela em ${f.name}…`);
        const t = await ocrTable(f, onProgress).catch(() => undefined);
        if (t) { tables.push(t); parts.push(tableText(t)); continue; }
      }
      images.push(f);
    }
  }
  if (images.length) {
    onProgress?.('Reconhecendo texto das imagens…');
    parts.push(await recognizeImages(images, (d, t, p) => onProgress?.(`OCR imagem ${Math.min(d + 1, t)}/${t} – ${Math.round(p * 100)}%`)));
  }
  return { text: parts.join('\n\n'), origin, names: files.map((f) => f.name).join(', '), pdfPages: pdfPages.length ? pdfPages : undefined, tables: tables.length ? tables : undefined };
}

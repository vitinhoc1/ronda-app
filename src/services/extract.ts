// Obtém texto de qualquer origem: texto colado, PDF (com ou sem camada de texto) ou imagens.
import { pdfToImages, pdfToText, type PdfTextItem } from './pdf';
import { recognizeImagesDetailed, type OcrMode, type OcrWord } from './ocr';
import { fixOcrText, type OcrFix } from '../core/ocrFix';
import { applyFixes } from '../core/abbrev';
import { ocrLooseTable, ocrTable } from './tableOcr';

export type Origin = 'texto' | 'pdf' | 'imagem';

/** Tabela em texto legível (para "Ver texto reconhecido"). */
export function tableText(t: string[][]): string {
  return t.map((r) => r.map((c, i) => (c ? `[${i + 1}] ${c}` : '')).filter(Boolean).join('\n')).filter(Boolean).join('\n\n────────\n\n');
}

export interface ExtractOptions {
  /** Imagens com grade (print de planilha, como o censo) são lidas célula por célula. */
  tables?: boolean;
  /** Só aceita a tabela se ela passar no filtro (ex.: só o censo); senão a imagem é lida inteira. */
  tableFilter?: (t: string[][]) => boolean;
  /** Também tenta tabela sem divisórias verticais (tela de sistema: linhas claras, colunas por espaço). */
  looseTables?: boolean;
  /** Segmentação do Tesseract para o tipo de documento. */
  ocr?: OcrMode;
  /** Trocas aprendidas ("OCR leu X → era Y"), aplicadas antes do dicionário. */
  rules?: { from: string; to: string }[];
  /** Palavras do glossário do usuário que também valem como corretas. */
  words?: string[];
}

/** Texto do OCR: trocas aprendidas + correção pelo dicionário médico e nos números. */
export function correctOcr(text: string, o: ExtractOptions, fixes: OcrFix[]): string {
  const learned = applyFixes(text, o.rules ?? []);
  const r = fixOcrText(learned, o.words);
  fixes.push(...r.fixes);
  return r.text;
}

export async function textFromFiles(files: File[], onProgress?: (msg: string) => void, opts: ExtractOptions = {}): Promise<{ text: string; origin: Origin; names: string; pdfPages?: PdfTextItem[][]; tables?: string[][][]; lowConf?: OcrWord[]; ocrFixes?: OcrFix[] }> {
  const tables: string[][][] = [];
  const lowConf: OcrWord[] = [];
  const ocrFixes: OcrFix[] = [];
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
        const r2 = await recognizeImagesDetailed(imgs, (d, t, p) => onProgress?.(`OCR página ${Math.min(d + 1, t)}/${t} – ${Math.round(p * 100)}%`), opts.ocr);
        lowConf.push(...r2.lowConf);
        parts.push(correctOcr(r2.text, opts, ocrFixes));
      } else { parts.push(r.text); pdfPages.push(...r.items); }
    } else if (f.type.startsWith('text/') || /\.(txt|html?|csv)$/i.test(f.name)) {
      origin = 'texto';
      parts.push(await f.text());
    } else {
      if (opts.tables) {
        onProgress?.(`Procurando tabela em ${f.name}…`);
        const low: OcrWord[] = [];
        const t = await ocrTable(f, onProgress, low).catch(() => undefined);
        if (t && (!opts.tableFilter || opts.tableFilter(t))) {
          lowConf.push(...low);
          const fixed = t.map((r) => r.map((c) => correctOcr(c, opts, ocrFixes)));
          tables.push(fixed); parts.push(tableText(fixed)); continue;
        }
        if (opts.looseTables) {
          const low2: OcrWord[] = [];
          const t2 = await ocrLooseTable(f, onProgress, low2).catch(() => undefined);
          if (t2 && (!opts.tableFilter || opts.tableFilter(t2))) {
            lowConf.push(...low2);
            tables.push(t2); parts.push(tableText(t2)); continue;
          }
        }
      }
      images.push(f);
    }
  }
  if (images.length) {
    onProgress?.('Reconhecendo texto das imagens…');
    const r = await recognizeImagesDetailed(images, (d, t, p) => onProgress?.(`OCR imagem ${Math.min(d + 1, t)}/${t} – ${Math.round(p * 100)}%`), opts.ocr);
    lowConf.push(...r.lowConf);
    parts.push(correctOcr(r.text, opts, ocrFixes));
  }
  return { text: parts.join('\n\n'), origin, names: files.map((f) => f.name).join(', '), pdfPages: pdfPages.length ? pdfPages : undefined, tables: tables.length ? tables : undefined, lowConf: lowConf.length ? lowConf : undefined, ocrFixes: ocrFixes.length ? ocrFixes : undefined };
}

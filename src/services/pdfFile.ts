// PDF do laudo anexado ao exame: lido no aparelho, conferido (é mesmo PDF? tamanho?) e guardado
// como data URL dentro do cofre cifrado. Abrir = Blob local; nada é enviado a outro serviço.
import type { AttachedFile } from '../core/types';

/** Limite por arquivo: o PDF vai cifrado na sincronização (~1,8× maior em base64). */
export const PDF_MAX_BYTES = 3 * 1024 * 1024;

export class PdfFileError extends Error {}

const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);

/** Lê o arquivo como PDF anexável; erro com mensagem para o usuário se não servir. */
export async function readPdfFile(f: File): Promise<AttachedFile> {
  if (!isPdf(f)) throw new PdfFileError('O arquivo não é um PDF.');
  if (f.size > PDF_MAX_BYTES) throw new PdfFileError(`PDF com ${(f.size / 1048576).toFixed(1).replace('.', ',')} MB: o limite para guardar é 3 MB.`);
  const buf = new Uint8Array(await f.arrayBuffer());
  // assinatura "%PDF-" no início do arquivo
  if (!(buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46 && buf[4] === 0x2d)) throw new PdfFileError('O arquivo não é um PDF válido.');
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { name: f.name.replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(0, 120) || 'laudo.pdf', mime: 'application/pdf', data: `data:application/pdf;base64,${btoa(bin)}`, size: f.size };
}

/** Abre o PDF guardado (visualizador do navegador/aparelho). */
export function openPdf(file: AttachedFile) {
  const m = /^data:application\/pdf;base64,(.+)$/.exec(file.data);
  if (!m) return;
  const bin = atob(m[1]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const pdfSizeText = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// Tabela em imagem (print do censo): acha as linhas da grade e reconhece cada célula
// separadamente, para que as colunas não se misturem. Tudo local (Tesseract no aparelho).
import { recognizeRegions, type OcrWord } from './ocr';

export interface GridCell { x0: number; y0: number; x1: number; y1: number }
export type Grid = GridCell[][];

/** Agrupa índices consecutivos (linhas de 1–3 px) e devolve o centro de cada grupo. */
function groups(idx: number[], gap = 3): number[] {
  const out: number[] = [];
  let start = -1;
  let prev = -10;
  for (const i of idx) {
    if (i - prev > gap) { if (start >= 0) out.push(Math.round((start + prev) / 2)); start = i; }
    prev = i;
  }
  if (start >= 0) out.push(Math.round((start + prev) / 2));
  return out;
}

/**
 * Grade a partir da máscara de pixels escuros (1 = escuro). Linha horizontal: trecho contínuo
 * escuro de ao menos 35% da largura. Linha vertical: escura em ≥ 85% da altura da faixa.
 * Faixas sem linhas verticais internas viram uma célula só (ex.: a faixa do setor).
 */
export function detectGrid(mask: Uint8Array, w: number, h: number): Grid {
  const hRows: number[] = [];
  for (let y = 0; y < h; y++) {
    let run = 0;
    let best = 0;
    const o = y * w;
    for (let x = 0; x < w; x++) { if (mask[o + x]) { run++; if (run > best) best = run; } else run = 0; }
    if (best >= w * 0.35) hRows.push(y);
  }
  const hl = groups(hRows);
  const grid: Grid = [];
  for (let k = 0; k + 1 < hl.length; k++) {
    const y0 = hl[k] + 2;
    const y1 = hl[k + 1] - 2;
    if (y1 - y0 < 10) continue;
    const vCols: number[] = [];
    for (let x = 0; x < w; x++) {
      let n = 0;
      for (let y = y0; y <= y1; y++) n += mask[y * w + x];
      if (n >= (y1 - y0 + 1) * 0.85) vCols.push(x);
    }
    const vl = groups(vCols);
    if (vl.length < 2) continue;
    const row: GridCell[] = [];
    for (let i = 0; i + 1 < vl.length; i++) {
      if (vl[i + 1] - vl[i] < 8) continue;
      row.push({ x0: vl[i] + 2, y0, x1: vl[i + 1] - 2, y1 });
    }
    if (row.length) grid.push(row);
  }
  return grid;
}

/** Proporção de pixels escuros da célula (para pular células vazias). */
function inkOf(mask: Uint8Array, w: number, c: GridCell): number {
  let n = 0;
  let t = 0;
  for (let y = c.y0; y <= c.y1; y += 2) for (let x = c.x0; x <= c.x1; x += 2) { n += mask[y * w + x]; t++; }
  return t ? n / t : 0;
}

/**
 * Lê uma imagem como tabela. Devolve as células por linha, ou undefined quando a imagem não tem
 * grade (foto inclinada, texto corrido) — aí usa-se o OCR comum.
 */
export async function ocrTable(file: Blob, onProgress?: (msg: string) => void, low?: OcrWord[]): Promise<string[][] | undefined> {
  const bmp = await createImageBitmap(file);
  // Grade detectada numa cópia de até 2400 px; células recortadas da imagem original
  const s = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * s);
  const h = Math.round(bmp.height * s);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2] < 115 ? 1 : 0;
  const grid = detectGrid(mask, w, h);
  // É tabela se alguma linha tiver ao menos 3 colunas
  if (!grid.some((r) => r.length >= 3)) return undefined;
  const regions: { row: number; col: number; cell: GridCell }[] = [];
  grid.forEach((r, ri) => r.forEach((cell, ci) => { if (inkOf(mask, w, cell) > 0.0008) regions.push({ row: ri, col: ci, cell }); }));
  const texts = await recognizeRegions(bmp, regions.map((r) => ({ x: r.cell.x0 / s, y: r.cell.y0 / s, w: (r.cell.x1 - r.cell.x0) / s, h: (r.cell.y1 - r.cell.y0) / s })), (d, t) => onProgress?.(`Lendo a tabela: célula ${Math.min(d + 1, t)}/${t}`), low);
  const out = grid.map((r) => r.map(() => ''));
  regions.forEach((r, i) => { out[r.row][r.col] = texts[i].trim(); });
  return out;
}

/**
 * Tabela de tela de sistema sem divisórias verticais (ex.: sinais vitais do MeV): linhas separadas
 * por traços horizontais claros e colunas separadas só por espaço em branco.
 * `gray` = luminância 0–255. Linhas: ≥ 60% da largura mais escura que 248 (traço cinza claro).
 * Colunas: trechos de tinta (luminância < 150) em qualquer linha, unidos quando o vão é menor que
 * ~1,6× a altura das letras (espaço entre palavras); cada vão maior separa duas colunas.
 */
export function detectLooseGrid(gray: Uint8Array | Uint8ClampedArray, w: number, h: number): Grid | undefined {
  const lines: number[] = [];
  for (let y = 0; y < h; y++) {
    let n = 0;
    const o = y * w;
    for (let x = 0; x < w; x++) if (gray[o + x] < 248) n++;
    if (n >= w * 0.6) lines.push(y);
  }
  const hl = groups(lines);
  if (hl.length < 2) return undefined;
  const cuts = [-1, ...hl, h];
  const bands: [number, number][] = [];
  for (let k = 0; k + 1 < cuts.length; k++) {
    const y0 = cuts[k] + 3;
    const y1 = cuts[k + 1] - 3;
    if (y1 - y0 < 8) continue;
    // faixa sem nada escrito (margem) não conta
    let ink = false;
    for (let y = y0; y <= y1 && !ink; y++) for (let x = 0; x < w; x++) if (gray[y * w + x] < 150) { ink = true; break; }
    if (ink) bands.push([y0, y1]);
  }
  if (bands.length < 3) return undefined;
  const col = new Uint8Array(w);
  for (const [y0, y1] of bands) for (let y = y0; y <= y1; y++) for (let x = 0; x < w; x++) if (gray[y * w + x] < 150) col[x] = 1;
  // altura das letras: traços verticais de tinta (o "l", o "1", a haste do "P") — o vão entre
  // palavras é bem menor que ela, o vão entre colunas é maior; vale para qualquer zoom do print
  const runs: number[] = [];
  for (const [y0, y1] of bands) {
    for (let x = 0; x < w; x++) {
      let run = 0;
      for (let y = y0; y <= y1 + 1; y++) {
        if (y <= y1 && gray[y * w + x] < 150) run++;
        else { if (run >= 3) runs.push(run); run = 0; }
      }
    }
  }
  if (!runs.length) return undefined;
  runs.sort((a, b) => a - b);
  const capH = runs[Math.floor(runs.length * 0.8)];
  const segs: [number, number][] = [];
  const gap = Math.max(6, Math.round(capH * 1.6));
  for (let x = 0; x < w; x++) {
    if (!col[x]) continue;
    const last = segs[segs.length - 1];
    if (last && x - last[1] <= gap) last[1] = x; else segs.push([x, x]);
  }
  if (segs.length < 3) return undefined;
  const bounds = [0, ...segs.slice(1).map((s, i) => Math.round((segs[i][1] + s[0]) / 2)), w - 1];
  return bands.map(([y0, y1]) => bounds.slice(0, -1).map((x0, i) => ({ x0: Math.max(0, x0 + 1), y0, x1: Math.min(w - 1, bounds[i + 1] - 1), y1 })));
}

/** Lê a imagem como tabela de grade solta (ver detectLooseGrid). Células vazias ficam ''. */
export async function ocrLooseTable(file: Blob, onProgress?: (msg: string) => void, low?: OcrWord[]): Promise<string[][] | undefined> {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * s);
  const h = Math.round(bmp.height * s);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) gray[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
  const grid = detectLooseGrid(gray, w, h);
  if (!grid) return undefined;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = gray[i] < 150 ? 1 : 0;
  const regions: { row: number; col: number; cell: GridCell }[] = [];
  grid.forEach((r, ri) => r.forEach((cell, ci) => { if (inkOf(mask, w, cell) > 0.0008) regions.push({ row: ri, col: ci, cell }); }));
  const texts = await recognizeRegions(bmp, regions.map((r) => ({ x: r.cell.x0 / s, y: r.cell.y0 / s, w: (r.cell.x1 - r.cell.x0) / s, h: (r.cell.y1 - r.cell.y0) / s })), (d, t) => onProgress?.(`Lendo a tabela: célula ${Math.min(d + 1, t)}/${t}`), low);
  const out = grid.map((r) => r.map(() => ''));
  regions.forEach((r, i) => { out[r.row][r.col] = texts[i].trim(); });
  return out;
}

// Pré-processamento de imagem para o OCR — funções puras sobre tons de cinza (testáveis fora do navegador).
//
// 1) escala: o Tesseract acerta mais quando as letras têm ~25–30 px de altura; imagens pequenas
//    (prints) são ampliadas e fotos enormes, reduzidas;
// 2) perspectiva: a foto de uma tela tirada de lado é "endireitada" quando o contorno da tela
//    aparece inteiro (gate conservador; na dúvida, não mexe);
// 3) inclinação (deskew): perfil de projeção das linhas de texto;
// 4) binarização adaptativa de Sauvola (limiar por região): lida com sombra e luz desigual.

export interface Gray { w: number; h: number; d: Uint8ClampedArray }

export function toGray(rgba: Uint8ClampedArray, w: number, h: number): Gray {
  const d = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; i < d.length; i++, j += 4) d[i] = (rgba[j] * 299 + rgba[j + 1] * 587 + rgba[j + 2] * 114) / 1000;
  return { w, h, d };
}

export function grayToRgba(g: Gray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(g.w * g.h * 4);
  for (let i = 0, j = 0; i < g.d.length; i++, j += 4) { out[j] = out[j + 1] = out[j + 2] = g.d[i]; out[j + 3] = 255; }
  return out;
}

/** Limiar de Otsu (global) — usado só para medir texto e achar o contorno da tela. */
export function otsu(g: Gray): number {
  const hist = new Array<number>(256).fill(0);
  for (const v of g.d) hist[v]++;
  const total = g.d.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; thr = t; }
  }
  return thr;
}

/**
 * Binarização de Sauvola: T = m · (1 + k · (s / R − 1)), com média m e desvio s numa janela ao
 * redor de cada pixel (imagens integrais: custo constante por pixel). Texto = 0, fundo = 255.
 */
export function sauvola(g: Gray, win = 0, k = 0.3, R = 128): Gray {
  const { w, h, d } = g;
  const winPx = win || Math.max(15, Math.round(Math.min(w, h) / 40));
  // imagens grandes: estatísticas em blocos f×f (soma e soma dos quadrados exatas por bloco) — memória /f²
  const f = w * h > 6_000_000 ? 4 : w * h > 1_500_000 ? 2 : 1;
  const bw = Math.ceil(w / f), bh = Math.ceil(h / f);
  const half = Math.max(3, Math.floor(winPx / 2 / f));
  const W = bw + 1;
  const I = new Float64Array(W * (bh + 1));
  const I2 = new Float64Array(W * (bh + 1));
  const N = new Float64Array(W * (bh + 1));
  const bs = new Float64Array(bw), bs2 = new Float64Array(bw), bn = new Float64Array(bw);
  for (let by = 0; by < bh; by++) {
    bs.fill(0); bs2.fill(0); bn.fill(0);
    for (let y = by * f; y < Math.min(h, by * f + f); y++) for (let x = 0; x < w; x++) {
      const v = d[y * w + x], bx = (x / f) | 0;
      bs[bx] += v; bs2[bx] += v * v; bn[bx]++;
    }
    let r = 0, r2 = 0, rn = 0;
    for (let bx = 0; bx < bw; bx++) {
      r += bs[bx]; r2 += bs2[bx]; rn += bn[bx];
      const o = (by + 1) * W + bx + 1, u = by * W + bx + 1;
      I[o] = I[u] + r; I2[o] = I2[u] + r2; N[o] = N[u] + rn;
    }
  }
  const T = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by++) {
    const y0 = Math.max(0, by - half), y1 = Math.min(bh, by + half + 1);
    for (let bx = 0; bx < bw; bx++) {
      const x0 = Math.max(0, bx - half), x1 = Math.min(bw, bx + half + 1);
      const n = N[y1 * W + x1] - N[y0 * W + x1] - N[y1 * W + x0] + N[y0 * W + x0];
      const s1 = I[y1 * W + x1] - I[y0 * W + x1] - I[y1 * W + x0] + I[y0 * W + x0];
      const s2 = I2[y1 * W + x1] - I2[y0 * W + x1] - I2[y1 * W + x0] + I2[y0 * W + x0];
      const m = s1 / n;
      const sd = Math.sqrt(Math.max(0, s2 / n - m * m));
      T[by * bw + bx] = m * (1 + k * (sd / R - 1));
    }
  }
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    const row = ((y / f) | 0) * bw;
    for (let x = 0; x < w; x++) out[y * w + x] = d[y * w + x] > T[row + ((x / f) | 0)] ? 255 : 0;
  }
  return { w, h, d: out };
}

/** Amostragem bilinear (fora da imagem = branco). */
function sample(g: Gray, x: number, y: number): number {
  if (x < 0 || y < 0 || x > g.w - 1 || y > g.h - 1) return 255;
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(g.w - 1, x0 + 1), y1 = Math.min(g.h - 1, y0 + 1);
  const fx = x - x0, fy = y - y0;
  const a = g.d[y0 * g.w + x0], b = g.d[y0 * g.w + x1], c = g.d[y1 * g.w + x0], e = g.d[y1 * g.w + x1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + e * fx) * fy;
}

export function resize(g: Gray, scale: number): Gray {
  if (Math.abs(scale - 1) < 0.01) return g;
  const w = Math.max(1, Math.round(g.w * scale)), h = Math.max(1, Math.round(g.h * scale));
  const d = new Uint8ClampedArray(w * h);
  if (scale < 1) {
    // redução: média da área (evita serrilhado)
    const r = 1 / scale;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const sx0 = Math.floor(x * r), sy0 = Math.floor(y * r);
      const sx1 = Math.min(g.w, Math.max(sx0 + 1, Math.floor((x + 1) * r))), sy1 = Math.min(g.h, Math.max(sy0 + 1, Math.floor((y + 1) * r)));
      let s = 0, n = 0;
      for (let yy = sy0; yy < sy1; yy++) for (let xx = sx0; xx < sx1; xx++) { s += g.d[yy * g.w + xx]; n++; }
      d[y * w + x] = s / n;
    }
  } else {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[y * w + x] = sample(g, (x + 0.5) / scale - 0.5, (y + 0.5) / scale - 0.5);
  }
  return { w, h, d };
}

export function rotate(g: Gray, deg: number): Gray {
  if (Math.abs(deg) < 0.05) return g;
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const cx = g.w / 2, cy = g.h / 2;
  const d = new Uint8ClampedArray(g.w * g.h);
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
    const dx = x - cx, dy = y - cy;
    d[y * g.w + x] = sample(g, cx + dx * c + dy * s, cy - dx * s + dy * c);
  }
  return { w: g.w, h: g.h, d };
}

/** Altura típica (mediana) dos caracteres, em px: componentes escuros de tamanho de letra. */
export function textHeight(g: Gray): number | undefined {
  const t = otsu(g);
  const { w, h, d } = g;
  const label = new Int32Array(w * h).fill(-1);
  const heights: number[] = [];
  const stack: number[] = [];
  let comps = 0;
  for (let i = 0; i < d.length && comps < 6000; i++) {
    if (d[i] > t || label[i] >= 0) continue;
    let minY = h, maxY = 0, minX = w, maxX = 0, n = 0;
    stack.push(i); label[i] = comps;
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w, y = (p - x) / w;
      n++;
      if (y < minY) minY = y; if (y > maxY) maxY = y; if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (x > 0 && label[p - 1] < 0 && d[p - 1] <= t) { label[p - 1] = comps; stack.push(p - 1); }
      if (x < w - 1 && label[p + 1] < 0 && d[p + 1] <= t) { label[p + 1] = comps; stack.push(p + 1); }
      if (y > 0 && label[p - w] < 0 && d[p - w] <= t) { label[p - w] = comps; stack.push(p - w); }
      if (y < h - 1 && label[p + w] < 0 && d[p + w] <= t) { label[p + w] = comps; stack.push(p + w); }
    }
    comps++;
    const ch = maxY - minY + 1, cw = maxX - minX + 1;
    // parece letra: nem ponto/ruído, nem linha de tabela, nem bloco grande
    if (ch >= 4 && ch <= h / 6 && cw <= ch * 3 && cw >= 1 && n >= 6 && n <= ch * cw) heights.push(ch);
  }
  if (heights.length < 12) return undefined;
  heights.sort((a, b) => a - b);
  return heights[Math.floor(heights.length / 2)];
}

/** Escala para as letras ficarem com ~26 px (limitada pelo tamanho final da imagem). */
export function ocrScale(g: Gray, maxSide = 4000): number {
  const th = textHeight(g.w * g.h > 4_000_000 ? resize(g, 0.5) : g);
  const measured = th ? (g.w * g.h > 4_000_000 ? th * 2 : th) : undefined;
  let s = measured ? 26 / measured : Math.max(g.w, g.h) < 1600 ? 2 : 1;
  s = Math.min(3, Math.max(0.4, s));
  if (measured && s > 0.85 && s < 1.2) s = 1; // já está bom
  return Math.min(s, maxSide / Math.max(g.w, g.h));
}

/** Inclinação do texto (graus, −10…10) pelo perfil de projeção: linhas retas dão picos mais altos. */
export function skewAngle(bin: Gray): number {
  const k = Math.min(1, 900 / Math.max(bin.w, bin.h));
  const g = k < 1 ? resize(bin, k) : bin;
  const pts: [number, number][] = [];
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) if (g.d[y * g.w + x] < 128) pts.push([x, y]);
  if (pts.length < 50) return 0;
  const score = (deg: number) => {
    const a = (deg * Math.PI) / 180, t = Math.tan(a);
    const rows = new Float64Array(g.h * 2 + 2);
    for (const [x, y] of pts) {
      const r = Math.round(y - x * t) + g.h;
      if (r >= 0 && r < rows.length) rows[r]++;
    }
    let s = 0;
    for (let i = 1; i < rows.length; i++) s += (rows[i] - rows[i - 1]) ** 2;
    return s;
  };
  let best = 0, bestS = score(0);
  for (let d = -10; d <= 10; d += 0.5) { const s = score(d); if (s > bestS * 1.0001) { bestS = s; best = d; } }
  for (let d = best - 0.4; d <= best + 0.4; d += 0.1) { const s = score(d); if (s > bestS * 1.0001) { bestS = s; best = d; } }
  return Math.round(best * 10) / 10;
}

type Pt = { x: number; y: number };

/** Homografia que leva os 4 pontos de origem aos 4 de destino (eliminação de Gauss 8×8). */
export function homography(src: Pt[], dst: Pt[]): number[] {
  const A: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i], { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c || !A[c][c]) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k];
    }
  }
  const h = A.map((r, i) => r[8] / r[i]);
  return [...h, 1];
}

/**
 * Contorno da tela/folha numa foto: maior região clara, com formato de quadrilátero. Devolve os
 * cantos (sup-esq, sup-dir, inf-dir, inf-esq) só quando há perspectiva clara para corrigir.
 */
export function findQuad(g: Gray): Pt[] | undefined {
  const k = Math.min(1, 400 / Math.max(g.w, g.h));
  const s = resize(g, k);
  const t = otsu(s);
  const { w, h, d } = s;
  const lab = new Int32Array(w * h).fill(-1);
  let bestN = 0, bestL = -1;
  const stack: number[] = [];
  let L = 0;
  for (let i = 0; i < d.length; i++) {
    if (d[i] <= t || lab[i] >= 0) continue;
    let n = 0;
    stack.push(i); lab[i] = L;
    while (stack.length) {
      const p = stack.pop()!;
      n++;
      const x = p % w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) if (q >= 0 && q < d.length && lab[q] < 0 && d[q] > t) { lab[q] = L; stack.push(q); }
    }
    if (n > bestN) { bestN = n; bestL = L; }
    L++;
  }
  const frac = bestN / (w * h);
  if (frac < 0.25 || frac > 0.93) return undefined;
  // cantos: extremos de x+y e x−y
  let tl = { x: 0, y: 0, v: Infinity }, br = { x: 0, y: 0, v: -Infinity }, tr = { x: 0, y: 0, v: -Infinity }, bl = { x: 0, y: 0, v: Infinity };
  let touches = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (lab[y * w + x] !== bestL) continue;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touches++;
    if (x + y < tl.v) tl = { x, y, v: x + y };
    if (x + y > br.v) br = { x, y, v: x + y };
    if (x - y > tr.v) tr = { x, y, v: x - y };
    if (x - y < bl.v) bl = { x, y, v: x - y };
  }
  if (touches > (w + h) * 0.2) return undefined; // a região encosta na borda: o contorno não está inteiro
  const quad = [tl, tr, br, bl];
  const area = Math.abs(quad.reduce((a, p, i) => { const q = quad[(i + 1) % 4]; return a + p.x * q.y - q.x * p.y; }, 0)) / 2;
  if (!area || bestN / area < 0.88) return undefined; // não tem forma de quadrilátero
  // perspectiva visível: lados opostos com comprimentos ou ângulos diferentes
  const len = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
  const top = len(tl, tr), bot = len(bl, br), left = len(tl, bl), right = len(tr, br);
  const ratio = Math.max(top / bot, bot / top, left / right, right / left);
  const tilt = Math.max(Math.abs(tl.y - tr.y), Math.abs(bl.y - br.y), Math.abs(tl.x - bl.x), Math.abs(tr.x - br.x)) / Math.min(w, h);
  if (ratio < 1.04 && tilt < 0.03) return undefined;
  return quad.map((p) => ({ x: p.x / k, y: p.y / k }));
}

/** Endireita o quadrilátero para um retângulo (tamanho pela média dos lados). */
export function warpQuad(g: Gray, q: Pt[]): Gray {
  const len = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
  const W = Math.round((len(q[0], q[1]) + len(q[3], q[2])) / 2);
  const H = Math.round((len(q[0], q[3]) + len(q[1], q[2])) / 2);
  // mapeia destino → origem
  const m = homography([{ x: 0, y: 0 }, { x: W - 1, y: 0 }, { x: W - 1, y: H - 1 }, { x: 0, y: H - 1 }], q);
  const d = new Uint8ClampedArray(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const z = m[6] * x + m[7] * y + m[8];
    d[y * W + x] = sample(g, (m[0] * x + m[1] * y + m[2]) / z, (m[3] * x + m[4] * y + m[5]) / z);
  }
  return { w: W, h: H, d };
}

export interface PrepInfo { scale: number; skew: number; perspective: boolean; w: number; h: number }

/** Pipeline completo: perspectiva → escala → inclinação → Sauvola. */
export function preprocess(g0: Gray, opts: { perspective?: boolean; maxSide?: number } = {}): { img: Gray; info: PrepInfo } {
  let g = g0;
  let perspective = false;
  if (opts.perspective !== false) {
    const q = findQuad(g);
    if (q) { g = warpQuad(g, q); perspective = true; }
  }
  const scale = ocrScale(g, opts.maxSide);
  g = resize(g, scale);
  let bin = sauvola(g);
  const skew = skewAngle(bin);
  if (Math.abs(skew) >= 0.3) { g = rotate(g, -skew); bin = sauvola(g); }
  return { img: bin, info: { scale, skew, perspective, w: bin.w, h: bin.h } };
}

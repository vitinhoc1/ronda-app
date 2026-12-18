import { describe, expect, it } from 'vitest';
import { findQuad, ocrScale, preprocess, rotate, sauvola, skewAngle, textHeight, warpQuad, type Gray } from '../src/services/imgproc';

/** Página sintética: linhas de "letras" (retângulos escuros) sobre fundo claro. */
function page(w: number, h: number, charH: number, bg = (_x: number, _y: number) => 235): Gray {
  const d = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[y * w + x] = bg(x, y);
  const lineGap = Math.round(charH * 2.2);
  for (let ly = charH; ly + charH < h - charH; ly += lineGap) {
    for (let x = charH; x + charH < w - charH; x += Math.round(charH * 0.9)) {
      if ((x * 7 + ly) % 11 === 0) continue; // espaços
      const cw = Math.max(2, Math.round(charH * 0.55));
      for (let yy = 0; yy < charH; yy++) for (let xx = 0; xx < cw; xx++) if (xx < 2 || yy < 2 || xx === cw - 1) d[(ly + yy) * w + x + xx] = 30;
    }
  }
  return { w, h, d };
}

describe('pré-processamento do OCR', () => {
  it('mede a altura das letras e amplia imagens pequenas', () => {
    const small = page(500, 300, 10);
    expect(textHeight(small)).toBeGreaterThanOrEqual(9);
    expect(textHeight(small)).toBeLessThanOrEqual(11);
    expect(ocrScale(small)).toBeGreaterThan(2);
    const ok = page(800, 600, 26);
    expect(ocrScale(ok)).toBe(1);
  });

  it('Sauvola separa texto de fundo com sombra forte (onde um limiar único falha)', () => {
    // metade esquerda em sombra: fundo 90, texto 30; metade direita: fundo 235
    const g = page(600, 300, 14, (x) => (x < 300 ? 90 : 235));
    const b = sauvola(g);
    const at = (x: number, y: number) => b.d[y * b.w + x];
    let bgWhiteLeft = 0, n = 0;
    for (let y = 0; y < 300; y += 3) for (let x = 5; x < 290; x += 3) if (g.d[y * 600 + x] === 90) { n++; if (at(x, y) === 255) bgWhiteLeft++; }
    expect(bgWhiteLeft / n).toBeGreaterThan(0.95);
    let textBlack = 0, m = 0;
    for (let i = 0; i < g.d.length; i++) if (g.d[i] === 30) { m++; if (b.d[i] === 0) textBlack++; }
    expect(textBlack / m).toBeGreaterThan(0.9);
  });

  it('detecta e corrige a inclinação', () => {
    const g = page(700, 500, 14);
    const tilted = rotate(g, 4);
    const ang = skewAngle(sauvola(tilted));
    expect(Math.abs(Math.abs(ang) - 4)).toBeLessThan(0.6);
    const fixed = rotate(tilted, -ang);
    expect(Math.abs(skewAngle(sauvola(fixed)))).toBeLessThan(0.6);
  });

  it('acha o contorno da tela em perspectiva e endireita; foto reta não é mexida', () => {
    const W = 800, H = 600;
    // fundo escuro com uma "tela" clara em trapézio
    const q = [{ x: 140, y: 90 }, { x: 660, y: 60 }, { x: 700, y: 540 }, { x: 100, y: 500 }];
    const inside = (x: number, y: number) => {
      let c = false;
      for (let i = 0, j = 3; i < 4; j = i++) {
        const a = q[i], b = q[j];
        if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) c = !c;
      }
      return c;
    };
    const d = new Uint8ClampedArray(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) d[y * W + x] = inside(x, y) ? 225 : 25;
    const g = { w: W, h: H, d };
    const found = findQuad(g)!;
    expect(found).toBeTruthy();
    for (let i = 0; i < 4; i++) { expect(Math.abs(found[i].x - q[i].x)).toBeLessThan(12); expect(Math.abs(found[i].y - q[i].y)).toBeLessThan(12); }
    const flat = warpQuad(g, found);
    // o resultado é quase todo "tela"
    let light = 0;
    for (const v of flat.d) if (v > 150) light++;
    expect(light / flat.d.length).toBeGreaterThan(0.95);
    // print (sem contorno) não tem quadrilátero
    expect(findQuad(page(600, 400, 14))).toBeUndefined();
  });

  it('pipeline completo devolve imagem binária ampliada', () => {
    const { img, info } = preprocess(page(400, 260, 9), { perspective: true });
    expect(info.scale).toBeGreaterThan(2);
    expect(info.perspective).toBe(false);
    expect(new Set(img.d).size).toBeLessThanOrEqual(2);
  });
});

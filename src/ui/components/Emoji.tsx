// Emoji com reserva: se o aparelho não desenha o emoji (Windows mais antigo mostra um quadrado
// ou separa as partes), aparece a imagem do mesmo emoji (Twemoji, CC-BY 4.0), guardada no app.
const FALLBACK: Record<string, string> = {
  '🩻': '1fa7b',
  '🧑‍🧒': '1f9d1-200d-1f9d2',
};

const cache = new Map<string, boolean>();

/** O desenho tem cor? Emoji desenhado é colorido; o quadrado de "sem símbolo" é cinza/preto. */
function colorful(ctx: CanvasRenderingContext2D, ch: string): boolean {
  ctx.clearRect(0, 0, 40, 40);
  ctx.fillStyle = '#000';
  ctx.fillText(ch, 0, 0);
  const d = ctx.getImageData(0, 0, 40, 40).data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 80) continue;
    if (Math.abs(d[i] - d[i + 1]) > 24 || Math.abs(d[i + 1] - d[i + 2]) > 24 || Math.abs(d[i] - d[i + 2]) > 24) return true;
  }
  return false;
}

/** O aparelho desenha este emoji como um só símbolo? */
export function emojiSupported(ch: string): boolean {
  const c = cache.get(ch);
  if (c !== undefined) return c;
  let ok = true;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 40;
    const ctx = canvas.getContext('2d', { willReadFrequently: true } as CanvasRenderingContext2DSettings);
    if (ctx) {
      ctx.font = '32px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';
      ctx.textBaseline = 'top';
      if (!colorful(ctx, ch)) ok = false;
      // sequência com junção (ZWJ): sem suporte, aparecem as partes lado a lado (mais largo)
      if (ok && ch.includes('\u200D')) {
        const first = [...ch][0];
        if (ctx.measureText(ch).width > ctx.measureText(first).width * 1.4) ok = false;
      }
    }
  } catch { /* sem canvas: usa o emoji */ }
  cache.set(ch, ok);
  return ok;
}

export function Emoji({ ch, className }: { ch: string; className?: string }) {
  const code = FALLBACK[ch];
  if (!code || emojiSupported(ch)) return <span className={className}>{ch}</span>;
  return <img className={`emo-img ${className ?? ''}`} src={`./emoji/${code}.svg`} alt={ch} draggable={false} />;
}

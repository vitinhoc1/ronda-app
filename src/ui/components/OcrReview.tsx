import type { OcrWord } from '../../services/ocr';
import type { OcrFix } from '../../core/ocrFix';

/**
 * Texto reconhecido para conferência: palavras que o OCR leu com confiança baixa em amarelo e a
 * lista das correções automáticas (dicionário médico, números, trocas aprendidas).
 */
export function OcrReview({ text, lowConf, fixes }: { text: string; lowConf?: OcrWord[]; fixes?: OcrFix[] }) {
  const low = new Set((lowConf ?? []).map((w) => w.text.toUpperCase()));
  const parts = low.size ? text.split(/(\s+)/) : [text];
  return (
    <div>
      {!!fixes?.length && (
        <div className="card small" style={{ marginTop: 8 }}>
          <b>Corrigido automaticamente ({fixes.length})</b>
          <div className="flex wrap" style={{ gap: 4, marginTop: 4 }}>
            {fixes.slice(0, 60).map((f, i) => <span key={i} className="tag" title={f.why}>{f.from} → <b>{f.to}</b></span>)}
          </div>
          <div className="tiny faint" style={{ marginTop: 4 }}>Confira no documento original se algum ficou errado e corrija no campo.</div>
        </div>
      )}
      {!!low.size && <div className="tiny faint" style={{ marginTop: 6 }}><mark className="ocr-low">Amarelo</mark>: palavra lida com pouca confiança — confira.</div>}
      <div className="card mono pre small" style={{ marginTop: 8, maxHeight: 420, overflow: 'auto' }}>
        {parts.map((p, i) => (low.has(p.toUpperCase()) ? <mark key={i} className="ocr-low">{p}</mark> : p))}
      </div>
    </div>
  );
}

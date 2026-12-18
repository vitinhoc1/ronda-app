import { useRef, useState } from 'react';
import { Icon } from './Icon';
import { textFromFiles, type Origin } from '../../services/extract';
import type { PdfTextItem } from '../../services/pdf';
import type { OcrMode, OcrWord } from '../../services/ocr';
import type { OcrFix } from '../../core/ocrFix';
import { activeRules } from '../../core/ocrFix';
import { useStore } from '../ctx';

/** O que o OCR deixou para a conferência: palavras de confiança baixa e correções automáticas. */
export interface OcrExtra { lowConf?: OcrWord[]; ocrFixes?: OcrFix[] }

/** Seleção de origem: câmera, arquivos (PDF/imagens, vários) ou texto colado. */
export function SourcePicker({ onText, hint, allowText = true, tables, tableFilter, ocr }: { onText: (text: string, origin: Origin, fileName?: string, extra?: { pdfPages?: PdfTextItem[][]; tables?: string[][][] } & OcrExtra) => void; hint?: string; allowText?: boolean; /** Lê imagens com grade (censo) célula por célula. */ tables?: boolean; /** Aceita a tabela só se passar no filtro (senão, leitura da imagem inteira). */ tableFilter?: (t: string[][]) => boolean; /** Tipo de documento, para o OCR (tabela, colunas ou texto corrido). */ ocr?: OcrMode }) {
  const store = useStore();
  const [mode, setMode] = useState<'menu' | 'text'>('menu');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const cam = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);

  const handle = async (list: FileList | null) => {
    if (!list?.length) return;
    setErr('');
    setBusy('Preparando…');
    try {
      const s = store.settings;
      const rules = [...(s.ocrFixes ?? []), ...activeRules(s.ocrPairs)];
      const r = await textFromFiles([...list], setBusy, { tables, tableFilter, ocr, rules });
      if (!r.text.trim()) throw new Error('Nenhum texto reconhecido. Tente uma foto mais nítida, com boa iluminação e enquadrada.');
      onText(r.text, r.origin, r.names, { pdfPages: r.pdfPages, tables: r.tables, lowConf: r.lowConf, ocrFixes: r.ocrFixes });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  };

  const paste = async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (t) setText(t);
    } catch { setErr('Toque e segure no campo para colar.'); }
  };

  if (busy) {
    return (
      <div className="card" style={{ textAlign: 'center', padding: 28 }}>
        <div className="spinner" aria-hidden="true" style={{ width: 34, height: 34, margin: '0 auto 10px', border: '3px solid var(--fill-2)', borderTopColor: 'var(--accent)', borderRadius: '50%', animation: 'spin 0.9s linear infinite' }} />
        <div className="bold">{busy}</div>
        <div className="tiny faint" style={{ marginTop: 6 }}>Processamento local, no próprio aparelho.</div>
        <style>{'@keyframes spin{to{transform:rotate(360deg)}}'}</style>
      </div>
    );
  }

  if (mode === 'text') {
    return (
      <div>
        <textarea className="textarea mono" style={{ minHeight: 240 }} value={text} onChange={(e) => setText(e.target.value)} placeholder="Cole aqui o texto copiado do sistema (aceita HTML)" autoFocus aria-label="Texto colado" />
        <div className="flex" style={{ marginTop: 8 }}>
          <button className="btn" onClick={() => void paste()}><Icon name="copy" size={16} /> Colar</button>
          <button className="btn" onClick={() => setMode('menu')}>Voltar</button>
          <button className="btn primary" style={{ marginLeft: 'auto' }} disabled={!text.trim()} onClick={() => onText(text, 'texto')}>Interpretar</button>
        </div>
        {err && <div className="err-note" style={{ marginTop: 8 }}>{err}</div>}
      </div>
    );
  }

  return (
    <div>
      {hint && <p className="small muted" style={{ marginTop: 0 }}>{hint}</p>}
      <div className="list">
        <button className="row" onClick={() => cam.current?.click()}><Icon name="camera" /><div className="grow"><div className="bold">Fotografar</div><div className="small muted">Câmera do aparelho</div></div><Icon name="chevR" size={16} className="chev" /></button>
        <button className="row" onClick={() => files.current?.click()}><Icon name="doc" /><div className="grow"><div className="bold">Arquivos</div><div className="small muted">PDF, capturas de tela ou várias fotos</div></div><Icon name="chevR" size={16} className="chev" /></button>
        {allowText && <button className="row" onClick={() => setMode('text')}><Icon name="copy" /><div className="grow"><div className="bold">Colar texto</div><div className="small muted">Copiado do MeV / sistema do laboratório</div></div><Icon name="chevR" size={16} className="chev" /></button>}
      </div>
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void handle(e.target.files)} aria-label="Fotografar" />
      <input ref={files} type="file" accept="image/*,application/pdf,.pdf,.txt,.html" multiple hidden onChange={(e) => void handle(e.target.files)} aria-label="Escolher arquivos" />
      {err && <div className="err-note">{err}</div>}
      <p className="tiny faint">Imagens e PDFs são lidos no próprio aparelho (OCR local). Nada é enviado a serviços externos.</p>
    </div>
  );
}

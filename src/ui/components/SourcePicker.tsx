import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { textFromFiles, type Origin } from '../../services/extract';
import type { PdfTextItem } from '../../services/pdf';
import type { OcrMode, OcrWord } from '../../services/ocr';
import type { OcrFix } from '../../core/ocrFix';
import { activeRules } from '../../core/ocrFix';
import { useStore } from '../ctx';

/** O que o OCR deixou para a conferência: palavras de confiança baixa e correções automáticas. */
export interface OcrExtra { lowConf?: OcrWord[]; ocrFixes?: OcrFix[] }

/** Seletores abertos (o último, o da tela mais recente, recebe o print colado com Ctrl+V). */
const PASTE_STACK: ((imgs: File[]) => void)[] = [];
let pasteListening = false;
const pastedImages = (files: Iterable<File>) => [...files].filter((f) => f.type.startsWith('image/')).map((f, i) => (f.name && f.name !== 'image.png' ? f : new File([f], `print-colado-${i + 1}.${f.type.split('/')[1] || 'png'}`, { type: f.type })));
function ensurePasteListener() {
  if (pasteListening || typeof document === 'undefined') return;
  pasteListening = true;
  document.addEventListener('paste', (e) => {
    const top = PASTE_STACK[PASTE_STACK.length - 1];
    if (!top) return;
    const imgs = pastedImages(e.clipboardData?.files ?? []);
    if (!imgs.length) return;
    e.preventDefault();
    top(imgs);
  });
}

/** Seleção de origem: câmera, arquivos (PDF/imagens, vários) ou texto colado. */
export function SourcePicker({ onText, hint, allowText = true, tables, looseTables, tableFilter, ocr }: { onText: (text: string, origin: Origin, fileName?: string, extra?: { pdfPages?: PdfTextItem[][]; tables?: string[][][]; /** Arquivos escolhidos (ex.: guardar o PDF original). */ files?: File[] } & OcrExtra) => void; hint?: string; allowText?: boolean; /** Lê imagens com grade (censo) célula por célula. */ tables?: boolean; /** Também tabelas sem divisórias verticais (print de tela do sistema). */ looseTables?: boolean; /** Aceita a tabela só se passar no filtro (senão, leitura da imagem inteira). */ tableFilter?: (t: string[][]) => boolean; /** Tipo de documento, para o OCR (tabela, colunas ou texto corrido). */ ocr?: OcrMode }) {
  const store = useStore();
  const [mode, setMode] = useState<'menu' | 'text'>('menu');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const cam = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);

  const handle = async (list: FileList | File[] | null) => {
    if (!list?.length) return;
    setErr('');
    setBusy('Preparando…');
    try {
      const s = store.settings;
      const rules = [...(s.ocrFixes ?? []), ...activeRules(s.ocrPairs)];
      const r = await textFromFiles([...list], setBusy, { tables, looseTables, tableFilter, ocr, rules });
      if (!r.text.trim()) throw new Error('Nenhum texto reconhecido. Tente uma foto mais nítida, com boa iluminação e enquadrada.');
      onText(r.text, r.origin, r.names, { pdfPages: r.pdfPages, tables: r.tables, lowConf: r.lowConf, ocrFixes: r.ocrFixes, files: [...list] });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  };

  const imagesOf = pastedImages;

  // Ctrl+V / Cmd+V com um print copiado, sem abrir arquivo
  const handleRef = useRef(handle);
  handleRef.current = handle;
  useEffect(() => {
    if (busy) return;
    const onImages = (imgs: File[]) => { setMode('menu'); void handleRef.current(imgs); };
    PASTE_STACK.push(onImages);
    ensurePasteListener();
    return () => { const i = PASTE_STACK.lastIndexOf(onImages); if (i >= 0) PASTE_STACK.splice(i, 1); };
  }, [busy]);

  /** Botão "Colar print": lê a área de transferência (imagem; se for texto, vai para o campo de texto). */
  const pasteImage = async () => {
    setErr('');
    try {
      if (!navigator.clipboard?.read) throw new Error('sem acesso');
      const items = await navigator.clipboard.read();
      const files: File[] = [];
      for (const it of items) {
        const t = it.types.find((x) => x.startsWith('image/'));
        if (t) files.push(new File([await it.getType(t)], `print-colado-${files.length + 1}.${t.split('/')[1] || 'png'}`, { type: t }));
      }
      if (files.length) { await handle(files); return; }
      for (const it of items) {
        if (it.types.includes('text/plain')) { const txt = await (await it.getType('text/plain')).text(); if (txt.trim()) { setText(txt); setMode('text'); return; } }
      }
      setErr('Nada para colar: copie o print (captura de tela) e tente de novo.');
    } catch {
      // sem permissão de leitura direta: colar no campo (toque e segure → Colar, ou Ctrl+V)
      setMode('text');
      setErr('Toque e segure no campo e escolha "Colar" (ou Ctrl+V) para colar o print.');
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
        <textarea className="textarea mono" style={{ minHeight: 240 }} value={text} onChange={(e) => setText(e.target.value)} onPaste={(e) => { const imgs = imagesOf(e.clipboardData.files); if (imgs.length) { e.preventDefault(); e.stopPropagation(); setMode('menu'); void handle(imgs); } }} placeholder="Cole aqui o texto copiado do sistema (aceita HTML) ou um print" autoFocus aria-label="Texto colado" />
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
        <button className="row" onClick={() => void pasteImage()}><Icon name="image" /><div className="grow"><div className="bold">Colar print</div><div className="small muted">Captura de tela copiada (ou Ctrl+V / Cmd+V nesta tela)</div></div><Icon name="chevR" size={16} className="chev" /></button>
        {allowText && <button className="row" onClick={() => setMode('text')}><Icon name="copy" /><div className="grow"><div className="bold">Colar texto</div><div className="small muted">Copiado do MeV / sistema do laboratório</div></div><Icon name="chevR" size={16} className="chev" /></button>}
      </div>
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void handle(e.target.files)} aria-label="Fotografar" />
      <input ref={files} type="file" accept="image/*,application/pdf,.pdf,.txt,.html" multiple hidden onChange={(e) => void handle(e.target.files)} aria-label="Escolher arquivos" />
      {err && <div className="err-note">{err}</div>}
      <p className="tiny faint">Imagens e PDFs são lidos no próprio aparelho (OCR local). Nada é enviado a serviços externos.</p>
    </div>
  );
}

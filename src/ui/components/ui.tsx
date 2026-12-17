import { createPortal } from 'react-dom';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { useApp } from '../ctx';
import { startDictation, speechSupported } from '../../services/speech';
import { tap } from '../../services/haptics';

export function NavBar({ title, back = true, right, onBack }: { title?: ReactNode; back?: boolean | string; right?: ReactNode; onBack?: () => void }) {
  const { pop } = useApp();
  return (
    <header className="navbar">
      <div style={{ minWidth: 80 }}>
        {back && (
          <button className="navbtn" onClick={onBack ?? pop} aria-label="Voltar">
            <Icon name="chevL" size={22} />
            {typeof back === 'string' ? back : 'Voltar'}
          </button>
        )}
      </div>
      <div className="title">{title}</div>
      <div style={{ minWidth: 80, display: 'flex', justifyContent: 'flex-end', gap: 2 }}>{right}</div>
    </header>
  );
}

export function Sheet({ title, onClose, children, right, full, left }: { title?: ReactNode; onClose: () => void; children: ReactNode; right?: ReactNode; left?: ReactNode; full?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  // Renderizada no <body> (portal): no Safari, um elemento "fixed" dentro da tela rolável
  // rolava junto com ela e ficava sob a barra de abas, escondendo o botão Salvar.
  return createPortal(
    <div className="sheet-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className={`sheet ${full ? 'full' : ''}`} onClick={(e) => e.stopPropagation()}>
        <div className="grabber" />
        <div className="sheet-head">
          <div style={{ minWidth: 80 }}>{left ?? <button className="navbtn" onClick={onClose}>Fechar</button>}</div>
          <div className="title">{title}</div>
          <div style={{ minWidth: 80, display: 'flex', justifyContent: 'flex-end' }}>{right}</div>
        </div>
        <div className="sheet-body">{children}</div>
        {/* Ação principal repetida no rodapé: sempre visível e ao alcance do polegar */}
        {right && <div className="sheet-foot">{right}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Área de texto que cresce com o conteúdo, com ditado opcional. */
export function AutoText({ value, onChange, placeholder, upper, minRows = 2, dictation = true, className = '', onBlur, autoFocus, label }: {
  value: string; onChange: (v: string) => void; placeholder?: string; upper?: boolean; minRows?: number; dictation?: boolean; className?: string; onBlur?: () => void; autoFocus?: boolean; label?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const stopRef = useRef<() => void>();
  const valRef = useRef(value);
  valRef.current = value;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(el.scrollHeight, minRows * 22 + 20)}px`;
  }, [value, minRows]);
  const toggle = () => {
    if (listening) { stopRef.current?.(); return; }
    setListening(true);
    tap();
    stopRef.current = startDictation((fin, int) => {
      setInterim(int);
      if (fin) onChange((valRef.current ? valRef.current.replace(/\s*$/, ' ') : '') + fin.trim());
    }, () => { setListening(false); setInterim(''); });
  };
  return (
    <div style={{ position: 'relative' }}>
      <textarea
        ref={ref}
        aria-label={label ?? placeholder}
        className={`textarea ${upper ? 'upper' : ''} ${className}`}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        autoFocus={autoFocus}
        rows={minRows}
        style={{ paddingRight: dictation && speechSupported() ? 44 : undefined }}
      />
      {dictation && speechSupported() && (
        <button type="button" className="iconbtn" onClick={toggle} aria-label={listening ? 'Parar ditado' : 'Ditar'} style={{ position: 'absolute', right: 6, top: 6, width: 32, height: 32, background: listening ? 'var(--red)' : undefined, color: listening ? '#fff' : undefined }}>
          <Icon name="mic" size={17} />
        </button>
      )}
      {interim && <div className="tiny faint" style={{ marginTop: 2 }}>🎙 {interim}</div>}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small className="faint">{hint}</small>}
    </label>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <input type="checkbox" className="toggle" role="switch" aria-label={label} checked={checked} onChange={(e) => { tap(); onChange(e.target.checked); }} />;
}

export function Collapsible({ title, children, defaultOpen = true, right, id }: { title: ReactNode; children: ReactNode; defaultOpen?: boolean; right?: ReactNode; id?: string }) {
  const key = id ? `ronda.open.${id}` : undefined;
  const [open, setOpen] = useState(() => (key && sessionStorage.getItem(key) !== null ? sessionStorage.getItem(key) === '1' : defaultOpen));
  return (
    <details className="collapsible record-sec" open={open} onToggle={(e) => { const o = (e.target as HTMLDetailsElement).open; setOpen(o); if (key) sessionStorage.setItem(key, o ? '1' : '0'); }}>
      <summary>
        <span className="h">{title}</span>
        {right && <span onClick={(e) => e.preventDefault()}>{right}</span>}
        <Icon name="chevR" size={16} className="chev" />
      </summary>
      <div className="body">{children}</div>
    </details>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function AiNote({ children }: { children?: ReactNode }) {
  return (
    <div className="ai-note" role="note">
      <Icon name="sparkles" size={16} />
      <span>{children ?? 'Ronda AI: conteúdo gerado automaticamente, sujeito à revisão médica.'}</span>
    </div>
  );
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

export function CopyBtn({ text, label = 'Copiar', small = true }: { text: string | (() => string); label?: string; small?: boolean }) {
  const { toast } = useApp();
  return (
    <button className={`btn ${small ? 'sm' : ''}`} onClick={async () => { const ok = await copyText(typeof text === 'function' ? text() : text); tap('success'); toast(ok ? 'Copiado' : 'Não foi possível copiar'); }}>
      <Icon name="copy" size={16} /> {label}
    </button>
  );
}

/** Abre a impressão do sistema com o texto (permite "Salvar como PDF" no iPhone). */
export function printText(title: string, text: string) {
  const w = window.open('', '_blank');
  if (!w) return false;
  const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>body{font:12px -apple-system,Helvetica,Arial,sans-serif;margin:18mm;color:#000}h1{font-size:14px}pre{white-space:pre-wrap;font:12px/1.45 -apple-system,Helvetica,Arial,sans-serif}footer{margin-top:16px;font-size:10px;color:#555}</style></head><body><h1>${title}</h1><pre>${esc}</pre><footer>Gerado pelo Ronda – ferramenta auxiliar; não substitui o prontuário institucional. Documento com dados sensíveis: manuseie conforme LGPD e políticas institucionais.</footer></body></html>`);
  w.document.close();
  setTimeout(() => { w.focus(); w.print(); }, 300);
  return true;
}

export function downloadText(name: string, text: string, type = 'text/plain') {
  const blob = new Blob([text], { type: `${type};charset=utf-8` });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: ReactNode; badge?: number }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="tablist">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={o.value === value} className={o.value === value ? 'on' : ''} onClick={() => { tap(); onChange(o.value); }}>
          {o.label}
          {!!o.badge && <span className="badge orange" style={{ marginLeft: 5 }}>{o.badge}</span>}
        </button>
      ))}
    </div>
  );
}

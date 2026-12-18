import { useMemo, useRef, useState } from 'react';
import type { Admission, WoundPhoto } from '../../core/types';
import { useApp, useStore } from '../ctx';
import { Empty, Field, Sheet } from './ui';
import { Icon } from './Icon';
import { fmtBR, poDay, poLabel, upper } from '../../core/util';

/**
 * Fotos de ferida: ficam no cofre cifrado como os demais registros (e na
 * sincronização, cifradas ponta a ponta). A imagem é recodificada no aparelho
 * (canvas → JPEG), o que descarta EXIF/GPS e reduz o tamanho. Nunca entram em
 * passagem de plantão, textos copiados ou exportações.
 */
const MAX_SIDE = 1280;
const QUALITY = 0.72;

export async function reencodeImage(file: Blob): Promise<{ image: string; w: number; h: number }> {
  let src: CanvasImageSource;
  let w: number;
  let h: number;
  let cleanup = () => {};
  try {
    // createImageBitmap respeita a orientação EXIF (from-image) antes de descartá-la
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
    src = bmp; w = bmp.width; h = bmp.height; cleanup = () => bmp.close();
  } catch {
    const url = URL.createObjectURL(file);
    const img = new Image();
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('Imagem ilegível.')); img.src = url; });
    src = img; w = img.naturalWidth; h = img.naturalHeight; cleanup = () => URL.revokeObjectURL(url);
  }
  const k = Math.min(1, MAX_SIDE / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * k));
  const ch = Math.max(1, Math.round(h * k));
  const canvas = document.createElement('canvas');
  canvas.width = cw; canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) { cleanup(); throw new Error('Sem suporte a canvas.'); }
  ctx.drawImage(src, 0, 0, cw, ch);
  cleanup();
  return { image: canvas.toDataURL('image/jpeg', QUALITY), w: cw, h: ch };
}

function lastSurgeryDate(a: Admission, upTo: string): string | undefined {
  return a.procedures.filter((p) => p.status === 'realizado' && p.date && p.date <= upTo).map((p) => p.date!).sort().pop();
}

function poTag(a: Admission, date: string) {
  const s = lastSurgeryDate(a, date);
  return s ? <span className="tag purple" style={{ marginLeft: 4 }}>{poLabel(poDay(s, date))}</span> : null;
}

export function WoundPhotos({ a }: { a: Admission }) {
  const store = useStore();
  const { visitDate } = useApp();
  const photos = store.photosOf(a.id);
  const cam = useRef<HTMLInputElement>(null);
  const gal = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<{ image: string; w: number; h: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [view, setView] = useState<WoundPhoto | null>(null);
  const [compare, setCompare] = useState<string | null>(null); // local

  const bySite = useMemo(() => {
    const m = new Map<string, WoundPhoto[]>();
    for (const p of [...photos].sort((x, y) => (x.date === y.date ? (x.takenAt < y.takenAt ? -1 : 1) : x.date < y.date ? -1 : 1))) {
      if (!m.has(p.site)) m.set(p.site, []);
      m.get(p.site)!.push(p);
    }
    return [...m.entries()];
  }, [photos]);

  const pick = async (files: FileList | null) => {
    const f = files?.[0];
    if (cam.current) cam.current.value = '';
    if (gal.current) gal.current.value = '';
    if (!f) return;
    setErr(''); setBusy(true);
    try { setPending(await reencodeImage(f)); } catch (e) { setErr((e as Error).message || 'Não foi possível ler a imagem.'); } finally { setBusy(false); }
  };

  return (
    <div>
      <div className="section-title">Fotos da ferida</div>
      <div className="card">
        <div className="flex wrap" style={{ gap: 6 }}>
          <button className="btn" onClick={() => cam.current?.click()} disabled={busy}><Icon name="camera" size={17} /> Fotografar</button>
          <button className="btn" onClick={() => gal.current?.click()} disabled={busy}><Icon name="image" size={17} /> Da galeria</button>
          {busy && <span className="small muted">Processando…</span>}
        </div>
        <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void pick(e.target.files)} aria-label="Fotografar ferida" />
        <input ref={gal} type="file" accept="image/*" hidden onChange={(e) => void pick(e.target.files)} aria-label="Escolher foto da ferida" />
        <div className="small faint" style={{ marginTop: 6 }}>
          Enquadre só a ferida — sem rosto, tatuagens, pulseira ou etiqueta. A foto é reduzida e os metadados (local/GPS, aparelho) são removidos; fica cifrada no cofre e não entra em passagem de plantão nem em exportações.
        </div>
        {err && <div className="err-note" style={{ marginTop: 6 }}>{err}</div>}
      </div>

      {!bySite.length ? <div className="card"><Empty>Nenhuma foto de ferida.</Empty></div> : bySite.map(([site, list]) => (
        <div key={site} className="card">
          <div className="flex" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <b>{upper(site)}</b>
            {list.length > 1 && <button className="btn sm" onClick={() => setCompare(site)}>Comparar</button>}
          </div>
          <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingTop: 8 }}>
            {list.map((p) => (
              <button key={p.id} onClick={() => setView(p)} style={{ border: 0, background: 'none', padding: 0, flex: '0 0 auto', textAlign: 'center', cursor: 'pointer' }} aria-label={`Foto de ${fmtBR(p.date)}`}>
                <img src={p.image} alt="" style={{ width: 96, height: 96, objectFit: 'cover', borderRadius: 8, display: 'block' }} />
                <div className="small">{fmtBR(p.date)}</div>
                <div className="small">{poTag(a, p.date)}</div>
              </button>
            ))}
          </div>
        </div>
      ))}

      {pending && <NewPhotoSheet a={a} img={pending} defaultDate={visitDate} sites={bySite.map(([s]) => s)} onClose={() => setPending(null)} />}
      {view && <PhotoViewer a={a} p={view} sites={bySite.map(([s]) => s)} onClose={() => setView(null)} />}
      {compare && <CompareSheet a={a} list={bySite.find(([s]) => s === compare)?.[1] ?? []} site={compare} onClose={() => setCompare(null)} />}
    </div>
  );
}

function SiteInput({ value, onChange, sites }: { value: string; onChange: (v: string) => void; sites: string[] }) {
  return (
    <>
      <input className="input" value={value} onChange={(e) => onChange(e.target.value)} placeholder="Ex.: FO mediana, FO Pfannenstiel, coto MIE" list="wound-sites" />
      <datalist id="wound-sites">{[...new Set([...sites, 'FO mediana', 'FO subcostal', 'Óstio de dreno', 'Estoma', 'Portais de videolaparoscopia'])].map((s) => <option key={s} value={s} />)}</datalist>
    </>
  );
}

function NewPhotoSheet({ a, img, defaultDate, sites, onClose }: { a: Admission; img: { image: string; w: number; h: number }; defaultDate: string; sites: string[]; onClose: () => void }) {
  const store = useStore();
  const [site, setSite] = useState(sites[sites.length - 1] ?? 'FO');
  const [date, setDate] = useState(defaultDate);
  const [note, setNote] = useState('');
  const save = () => {
    if (!site.trim() || !date) return;
    store.addPhoto({ admissionId: a.id, site: site.trim(), date, image: img.image, w: img.w, h: img.h, note: note.trim() || undefined });
    onClose();
  };
  return (
    <Sheet title="Nova foto da ferida" onClose={onClose}>
      <img src={img.image} alt="Pré-visualização" style={{ width: '100%', maxHeight: '45vh', objectFit: 'contain', borderRadius: 8, background: '#0001' }} />
      <Field label="Local da ferida"><SiteInput value={site} onChange={setSite} sites={sites} /></Field>
      <Field label="Data da foto" hint={lastSurgeryDate(a, date) ? `${poLabel(poDay(lastSurgeryDate(a, date)!, date))} da última cirurgia` : undefined}><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      <Field label="Observação (opcional)" hint="Descreva apenas o que você viu; nada é preenchido automaticamente."><textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <button className="btn primary block" onClick={save} disabled={!site.trim() || !date}><Icon name="check" size={18} /> Salvar foto</button>
    </Sheet>
  );
}

function PhotoViewer({ a, p, sites, onClose }: { a: Admission; p: WoundPhoto; sites: string[]; onClose: () => void }) {
  const store = useStore();
  const [edit, setEdit] = useState(false);
  const [site, setSite] = useState(p.site);
  const [date, setDate] = useState(p.date);
  const [note, setNote] = useState(p.note ?? '');
  const canDelete = store.can('deleteRecords');
  return (
    <Sheet title={<>{upper(p.site)} · {fmtBR(p.date)}{poTag(a, p.date)}</>} onClose={onClose} full>
      <img src={p.image} alt={`Ferida – ${p.site} – ${fmtBR(p.date)}`} style={{ width: '100%', maxHeight: '70vh', objectFit: 'contain', background: '#000', borderRadius: 8 }} />
      {!edit ? (
        <>
          {p.note && <div style={{ marginTop: 8 }}>{p.note}</div>}
          <div className="small faint" style={{ marginTop: 4 }}>Registrada em {new Date(p.takenAt).toLocaleString('pt-BR')}{p.by ? ` por ${p.by}` : ''}</div>
          <div className="flex" style={{ gap: 6, marginTop: 10 }}>
            <button className="btn" onClick={() => setEdit(true)}><Icon name="edit" size={17} /> Editar</button>
            {canDelete && <button className="btn danger" onClick={() => { if (confirm('Excluir esta foto?')) { store.deletePhoto(p.id); onClose(); } }}><Icon name="trash" size={17} /> Excluir</button>}
          </div>
        </>
      ) : (
        <>
          <Field label="Local da ferida"><SiteInput value={site} onChange={setSite} sites={sites} /></Field>
          <Field label="Data da foto"><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Observação"><textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <div className="flex" style={{ gap: 6 }}>
            <button className="btn primary" disabled={!site.trim() || !date} onClick={() => { store.updatePhoto(p.id, { site: site.trim(), date, note: note.trim() || undefined }); onClose(); }}><Icon name="check" size={17} /> Salvar</button>
            <button className="btn" onClick={() => setEdit(false)}>Cancelar</button>
          </div>
        </>
      )}
    </Sheet>
  );
}

function CompareSheet({ a, list, site, onClose }: { a: Admission; list: WoundPhoto[]; site: string; onClose: () => void }) {
  const [l, setL] = useState(list[0]?.id ?? '');
  const [r, setR] = useState(list[list.length - 1]?.id ?? '');
  const L = list.find((p) => p.id === l);
  const R = list.find((p) => p.id === r);
  const opt = (p: WoundPhoto) => {
    const s = lastSurgeryDate(a, p.date);
    return <option key={p.id} value={p.id}>{fmtBR(p.date)}{s ? ` · ${poLabel(poDay(s, p.date))}` : ''}</option>;
  };
  const side = (p: WoundPhoto | undefined, v: string, set: (v: string) => void) => (
    <div style={{ flex: '1 1 0', minWidth: 0 }}>
      <select className="input" value={v} onChange={(e) => set(e.target.value)}>{list.map(opt)}</select>
      {p && <img src={p.image} alt={`Ferida ${fmtBR(p.date)}`} style={{ width: '100%', marginTop: 6, maxHeight: '60vh', objectFit: 'contain', background: '#000', borderRadius: 8 }} />}
      {p?.note && <div className="small" style={{ marginTop: 4 }}>{p.note}</div>}
    </div>
  );
  return (
    <Sheet title={`Comparar – ${upper(site)}`} onClose={onClose} full>
      <div style={{ display: 'flex', gap: 8 }}>
        {side(L, l, setL)}
        {side(R, r, setR)}
      </div>
    </Sheet>
  );
}

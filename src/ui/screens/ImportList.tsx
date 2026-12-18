import { useState } from 'react';
import { useApp, useStore } from '../ctx';
import { AiNote, NavBar } from '../components/ui';
import { SourcePicker } from '../components/SourcePicker';
import { parsePatientList, reconcile, type ReconcileItem } from '../../core/patientList';
import { bedLabel, identifyBed, sortAdmissions } from '../../core/beds';
import { OUTCOME_LABEL, type AdmissionStatus } from '../../core/types';
import { Icon } from '../components/Icon';
import { tap } from '../../services/haptics';

type Action = 'apply' | 'ignore' | 'new';
interface Item extends ReconcileItem { action: Action; name: string; bedText: string; age: string; atendimento: string }

const KIND_LABEL: Record<ReconcileItem['kind'], [string, string]> = {
  new: ['Nova internação', 'green'],
  same: ['Sem alteração', ''],
  transfer: ['Transferência de leito', 'purple'],
  possible_duplicate: ['Possível duplicidade', 'orange'],
  unclassified: ['Leito não reconhecido', 'orange'],
};

export function ImportList() {
  const store = useStore();
  const { pop, toast } = useApp();
  const [items, setItems] = useState<Item[] | null>(null);
  const [missing, setMissing] = useState<{ id: string; action: 'keep' | AdmissionStatus }[]>([]);
  const [raw, setRaw] = useState<{ text: string; origin: 'texto' | 'pdf' | 'imagem' } | null>(null);
  const [showRaw, setShowRaw] = useState(false);
  const sectors = store.settings.sectors;

  const interpret = (text: string, origin: 'texto' | 'pdf' | 'imagem') => {
    const rows = parsePatientList(text, sectors);
    const active = store.activeAdmissions();
    const r = reconcile(rows, active, store.patients);
    const its: Item[] = r.items.map((it) => ({
      ...it,
      action: it.kind === 'same' ? 'ignore' : it.kind === 'possible_duplicate' ? 'ignore' : 'apply',
      name: it.row.name, bedText: it.row.bed?.bed ?? it.row.bedRaw ?? '', age: it.row.age?.toString() ?? '', atendimento: it.row.atendimento ?? '',
    }));
    // ordena pela sequência física
    const order = sortAdmissions(its.map((x, i) => ({ id: String(i), bedKey: x.row.bed?.key } as never)), sectors) as unknown as { id: string }[];
    setItems(order.map((o) => its[+o.id]));
    setMissing(r.missing.map((id) => ({ id, action: 'keep' })));
    setRaw({ text, origin });
  };

  const update = (i: number, patch: Partial<Item>) => setItems((l) => l!.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const confirm = () => {
    if (!items || !raw) return;
    let created = 0, moved = 0, outcomes = 0;
    const doc = store.addDoc({ kind: 'lista', origin: raw.origin, text: raw.text });
    for (const it of items) {
      if (it.action === 'ignore' || it.kind === 'same') continue;
      const m = identifyBed(it.bedText, sectors);
      const shouldCreate = it.kind === 'new' || (it.kind === 'unclassified' && !it.admissionId) || (it.kind === 'possible_duplicate' && it.action === 'new');
      if (shouldCreate) {
        store.createPatientAdmission(
          { name: it.name, age: it.age ? +it.age : undefined, sex: '' },
          { bedKey: m?.key, bedRaw: m ? undefined : it.bedText || undefined, atendimento: it.atendimento || undefined, admitDate: it.row.admitDate },
        );
        created++;
      } else if (it.admissionId) {
        store.moveBed(it.admissionId, m?.key, m ? undefined : it.bedText || undefined);
        if (it.atendimento && !store.admissions.get(it.admissionId)?.atendimento) store.updateAdmission(it.admissionId, (a) => { a.atendimento = it.atendimento; });
        moved++;
      }
    }
    for (const mi of missing) {
      if (mi.action === 'keep') continue;
      store.setOutcome(mi.id, mi.action, 'Confirmado após importação da lista');
      outcomes++;
    }
    store.log('Lista importada', `${created} nova(s), ${moved} transferência(s), ${outcomes} desfecho(s) · doc ${doc.id}`);
    tap('success');
    toast(`Lista atualizada: ${created} nova(s), ${moved} mudança(s) de leito`);
    pop();
  };

  if (!items) {
    return (
      <div className="screen with-nav">
        <NavBar title="Importar lista de pacientes" />
        <SourcePicker ocr="tabela" onText={(t, o) => interpret(t, o)} hint="Fotografe ou importe capturas da lista de pacientes do MeV. O Ronda identifica nome, leito, setor, idade, atendimento e data de internação, e mostra uma conferência antes de atualizar." />
      </div>
    );
  }

  const counts = items.reduce((m, i) => ({ ...m, [i.kind]: (m[i.kind] ?? 0) + 1 }), {} as Record<string, number>);
  return (
    <div className="screen with-nav">
      <NavBar title="Conferência" back="Voltar" onBack={() => setItems(null)} right={<button className="navbtn bold" onClick={confirm}>Confirmar</button>} />
      <AiNote>Ronda AI extraiu {items.length} linha(s). Confira nomes e leitos antes de confirmar. Nada foi alterado ainda.</AiNote>
      <div className="chips" style={{ marginBottom: 8 }}>
        {Object.entries(counts).map(([k, n]) => <span key={k} className={`chip ${KIND_LABEL[k as ReconcileItem['kind']][1]}`}>{KIND_LABEL[k as ReconcileItem['kind']][0]}: {n}</span>)}
      </div>
      {!items.length && <div className="warn-note">Nenhum paciente identificado. Verifique a imagem ou cole o texto.</div>}
      {items.map((it, i) => {
        const m = identifyBed(it.bedText, sectors);
        const existing = it.admissionId ? store.admissions.get(it.admissionId) : undefined;
        return (
          <div key={i} className="card" style={{ opacity: it.action === 'ignore' ? 0.6 : 1 }}>
            <div className="flex between">
              <span className={`tag ${KIND_LABEL[it.kind][1]}`}>{KIND_LABEL[it.kind][0]}</span>
              <div className="chips">
                {it.kind === 'possible_duplicate' ? (
                  <>
                    {it.admissionId && <button className={`chip ${it.action === 'apply' ? 'on' : ''}`} onClick={() => update(i, { action: 'apply' })}>É o mesmo</button>}
                    <button className={`chip ${it.action === 'new' ? 'on' : ''}`} onClick={() => update(i, { action: 'new' })}>Novo paciente</button>
                  </>
                ) : it.kind !== 'same' && <button className={`chip ${it.action !== 'ignore' ? 'on' : ''}`} onClick={() => update(i, { action: 'apply' })}>Aplicar</button>}
                <button className={`chip ${it.action === 'ignore' ? 'on' : ''}`} onClick={() => update(i, { action: 'ignore' })}>Ignorar</button>
              </div>
            </div>
            <div className="grid2" style={{ marginTop: 8 }}>
              <input className="input" value={it.name} onChange={(e) => update(i, { name: e.target.value })} aria-label="Nome" />
              <input className="input" value={it.bedText} onChange={(e) => update(i, { bedText: e.target.value })} aria-label="Leito" placeholder="Leito" />
            </div>
            <div className="grid2" style={{ marginTop: 6 }}>
              <input className="input" value={it.age} onChange={(e) => update(i, { age: e.target.value })} aria-label="Idade" placeholder="Idade" inputMode="numeric" />
              <input className="input" value={it.atendimento} onChange={(e) => update(i, { atendimento: e.target.value })} aria-label="Atendimento" placeholder="Atendimento" inputMode="numeric" />
            </div>
            <div className="small muted" style={{ marginTop: 6 }}>
              {m ? <>✓ {bedLabel(m.key, sectors)}</> : <span style={{ color: 'var(--orange)' }}>Leito não reconhecido → classificação manual</span>}
              {it.kind === 'transfer' && existing && <> · de {bedLabel(it.fromBedKey, sectors, existing.bedRaw)}</>}
              {it.note && <> · {it.note}</>}
              {it.bedConflictWith && <div style={{ color: 'var(--red)' }}>Leito ocupado por {store.patientOf(store.admissions.get(it.bedConflictWith)!).name}: confirme a saída desse paciente.</div>}
              {it.row.admitDate && <> · internação {it.row.admitDate.split('-').reverse().join('/')}</>}
            </div>
            <div className="tiny faint mono" style={{ marginTop: 4 }}>{it.row.raw}</div>
          </div>
        );
      })}
      {missing.length > 0 && (
        <>
          <div className="section-title"><Icon name="alert" size={15} /> Não aparecem na lista ({missing.length})</div>
          <p className="small muted" style={{ marginTop: 0 }}>Nenhum paciente é removido automaticamente. Informe o desfecho somente se confirmado.</p>
          {missing.map((mi, j) => {
            const a = store.admissions.get(mi.id)!;
            return (
              <div key={mi.id} className="card tight">
                <div className="bold">{store.patientOf(a).name}</div>
                <div className="small muted">{bedLabel(a.bedKey, sectors, a.bedRaw)}</div>
                <div className="chips" style={{ marginTop: 6 }}>
                  {(['keep', 'discharged', 'transferred_out', 'death', 'left'] as const).map((k) => (
                    <button key={k} className={`chip ${mi.action === k ? 'on' : ''}`} onClick={() => setMissing((l) => l.map((x, jj) => (jj === j ? { ...x, action: k } : x)))}>{k === 'keep' ? 'Manter' : OUTCOME_LABEL[k]}</button>
                  ))}
                </div>
              </div>
            );
          })}
        </>
      )}
      <button className="btn block" onClick={() => setShowRaw(!showRaw)}>{showRaw ? 'Ocultar' : 'Ver'} texto reconhecido</button>
      {showRaw && <div className="card mono pre small" style={{ marginTop: 8 }}>{raw?.text}</div>}
      <div className="spacer" />
      <button className="btn primary block" onClick={confirm}><Icon name="check" size={18} /> Confirmar e atualizar a lista</button>
    </div>
  );
}

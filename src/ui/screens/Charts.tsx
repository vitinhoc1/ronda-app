import { useState } from 'react';
import { useApp, useStore } from '../ctx';
import { NavBar, Empty } from '../components/ui';
import { LabChart, type ChartEvent } from '../components/Labs';
import { TransfusionEditor, TxControl, YearFixCard } from './Transfusions';
import type { Transfusion } from '../../core/types';
import { txChartEvents } from '../../core/transfusion';
import { LAB_BY_CODE, STANDARD_ORDER, LAB_DEFS } from '../../core/labs/catalog';
import { DISPLAY_LABEL } from '../../core/labs/format';
import { addDays } from '../../core/util';

const DEFAULT = ['HB', 'LEUCO', 'PCR', 'CREAT'];

export function ChartsScreen({ admissionId, codes }: { admissionId: string; codes?: string[] }) {
  const store = useStore();
  const a = store.admissions.get(admissionId);
  if (!a) return null;
  return (
    <div className="screen with-nav">
      <NavBar title={`Curvas · ${store.patientOf(a).name.split(' ')[0]}`} />
      <YearFixCard a={a} labs={store.labsOf(admissionId)} />
      <LabCurves admissionId={admissionId} codes={codes} />
    </div>
  );
}

/** Curvas dos exames (escolha dos exames, período, sobrepor), usada na tela de curvas e aberta no histórico de exames. */
export function LabCurves({ admissionId, codes, inline = false }: { admissionId: string; codes?: string[]; inline?: boolean }) {
  const store = useStore();
  const { visitDate } = useApp();
  const a = store.admissions.get(admissionId);
  const labs = store.labsOf(admissionId);
  const available = (() => {
    const present = new Set(labs.filter((l) => l.value !== null).map((l) => l.code));
    const order = [...STANDARD_ORDER, 'NEUT', ...LAB_DEFS.map((d) => d.code)];
    return [...new Set(order.filter((c) => present.has(c)).concat([...present]))];
  })();
  const [sel, setSel] = useState<string[]>(() => (codes ?? DEFAULT).filter((c) => available.includes(c)).length ? (codes ?? DEFAULT).filter((c) => available.includes(c)) : available.slice(0, 2));
  const [period, setPeriod] = useState<'7' | '14' | '30' | 'all'>('all');
  const [overlay, setOverlay] = useState(false);
  const [ed, setEd] = useState<Transfusion | undefined>();
  if (!a) return null;
  const from = period === 'all' ? undefined : addDays(visitDate, -+period);
  const units = new Set(sel.map((c) => labs.find((l) => l.code === c)?.unit ?? LAB_BY_CODE.get(c)?.unit));
  const events: ChartEvent[] = [
    ...txChartEvents(a.transfusions, labs),
    ...a.procedures.filter((p) => p.date && p.status === 'realizado').map((p) => ({ date: p.date!, label: p.name })),
    ...a.antibiotics.filter((x) => x.start).map((x) => ({ date: x.start!, label: `ATB ${x.drug}` })),
    ...a.events.filter((e) => !a.procedures.some((p) => p.date === e.date && p.name === e.label) && !e.label.startsWith('ATB ')),
  ];
  return (
    <>
      {!available.length ? <Empty>Sem resultados numéricos para gerar curvas.</Empty> : (
        <>
          <div className="chips" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
            {available.map((c) => <button key={c} className={`chip ${sel.includes(c) ? 'on' : ''}`} onClick={() => setSel((s) => (s.includes(c) ? s.filter((x) => x !== c) : [...s, c]))}>{DISPLAY_LABEL[c] ?? c.replace('_ABS', ' abs')}</button>)}
          </div>
          <div className="flex between" style={{ marginBottom: 8, flexWrap: 'wrap', gap: 6 }}>
            <div className="chips" style={{ flexWrap: 'wrap' }}>
              {([['7', '7 dias'], ['14', '14 dias'], ['30', '30 dias'], ['all', 'Tudo']] as const).map(([v, l]) => <button key={v} className={`chip ${period === v ? 'on' : ''}`} onClick={() => setPeriod(v)}>{l}</button>)}
            </div>
            <button className={`chip ${overlay ? 'on' : ''}`} disabled={units.size > 1} onClick={() => setOverlay(!overlay)} title={units.size > 1 ? 'Unidades diferentes: use gráficos separados' : ''}>Sobrepor</button>
          </div>
          {units.size > 1 && overlay && <div className="warn-note">Unidades diferentes: exibindo gráficos separados.</div>}
          <LabChart results={labs} codes={sel} events={events} overlay={overlay && units.size === 1} from={from} />
          {events.filter((e) => !from || e.date >= from).length > 0 && (
            <div className="small muted" style={{ margin: '4px 0 6px' }}>
              <b style={{ color: 'var(--purple)' }}>┆ Eventos:</b>{' '}
              {events.filter((e) => !from || e.date >= from).sort((x, y) => (x.date < y.date ? -1 : 1)).map((e) => `${e.date.slice(8, 10)}/${e.date.slice(5, 7)} ${e.kind === 'tx' ? `Transfusão ${e.label}` : e.label}`).join(' · ')}
            </div>
          )}
          <p className="tiny faint">Pontos ligados apenas entre coletas reais; não há valores interpolados. Faixa verde = referência. Linhas tracejadas roxas = eventos listados acima (cirurgia, ATB). Linhas vermelhas com rótulo = hemotransfusão (CH nas curvas de HB/HT, CP nas de plaquetas, PFC/CRIO nas de coagulação).</p>
          {!inline && <TxControl a={a} labs={labs} from={from} onEdit={(t) => setEd(t)} />}
          {ed && <TransfusionEditor a={a} tx={ed} onClose={() => setEd(undefined)} />}
        </>
      )}
    </>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp, useStore } from '../ctx';
import { AiNote, AutoText, CopyBtn, Field, NavBar, Toggle, downloadText, printText } from '../components/ui';
import { Icon } from '../components/Icon';
import { applyAbbreviations, buildEvolution, correctText, physicalExamText, lastConduct, type EvolutionDraftInput } from '../../core/evolution';
import { currentLabs, formatLabLine } from '../../core/labs/format';
import { formatImagingHeader } from '../../core/imaging';
import { formatVitals, parseVitals } from '../../core/prontuario';
import type { Evolution, VitalSigns } from '../../core/types';
import { fmtBR, fmtDateTime, poDay, poLabel, uid, upper } from '../../core/util';
import { tap } from '../../services/haptics';

export function EvolutionEditor({ admissionId, evoId }: { admissionId: string; evoId?: string }) {
  const store = useStore();
  const { visitDate, toast, pop, env } = useApp();
  const a = store.admissions.get(admissionId)!;
  const existing = evoId ? a.evolutions.find((e) => e.id === evoId) : a.evolutions.find((e) => e.status === 'draft' && e.date === visitDate && e.source === 'ronda');
  const labs = store.labsOf(admissionId);
  const imaging = store.imagingOf(admissionId);
  const s = store.settings;
  const date = existing?.date ?? visitDate;
  const todayVitals = a.vitals.find((v) => v.date === date);
  const todayExam = a.physicalExams.find((e) => e.date === date);
  const cur = currentLabs(labs, date);
  const savedInput = (existing as Evolution & { input?: EvolutionDraftInput } | undefined)?.input;

  const [input, setInput] = useState<EvolutionDraftInput>(() => savedInput ?? {
    date,
    evolucao: existing?.sections?.evolucao ?? '',
    sinaisVitais: todayVitals ? { ...todayVitals } : undefined,
    exameFisico: existing?.sections?.exameFisico ?? (todayExam ? physicalExamText(todayExam) : ''),
    condutas: existing?.sections?.condutas ?? '',
    labDates: cur.date ? [cur.date] : [],
    imagingIds: imaging.filter((i) => i.date && i.date >= date.slice(0, 8) + '01').slice(0, 1).map((i) => i.id),
    procedureIds: a.procedures.filter((p) => p.showInEvolution && p.status !== 'cancelado').map((p) => p.id),
    includeTasks: true,
  });
  const [vitalsText, setVitalsText] = useState(formatVitals(input.sinaisVitais));
  const [draftId] = useState(existing?.id ?? uid('e_'));
  const [savedAt, setSavedAt] = useState<string | undefined>(existing?.at);
  const [preview, setPreview] = useState(false);
  const status = existing?.status ?? 'draft';
  const imported = existing?.source === 'importado';
  const ctx = { patient: store.patientOf(a), admission: a, labs, imaging, sectors: s.sectors, dihAs: s.dihCountsAdmissionDayAs };
  const text = useMemo(() => buildEvolution(ctx, input, { uppercase: s.uppercaseEvolution }), [ctx, input, s.uppercaseEvolution]);

  // Rascunho salvo automaticamente
  const first = useRef(true);
  useEffect(() => {
    if (imported) return;
    if (first.current) { first.current = false; return; }
    const t = setTimeout(() => {
      store.updateAdmission(admissionId, (adm) => {
        const at = new Date().toISOString();
        const e: Evolution & { input: EvolutionDraftInput } = { id: draftId, date: input.date, at, title: 'CIRURGIA GERAL – EVOLUÇÃO DIURNA', text, status: adm.evolutions.find((x) => x.id === draftId)?.status ?? 'draft', source: 'ronda', sections: { evolucao: input.evolucao, exameFisico: input.exameFisico, condutas: input.condutas, sinaisVitais: formatVitals(input.sinaisVitais) }, input };
        const i = adm.evolutions.findIndex((x) => x.id === draftId);
        if (i >= 0) adm.evolutions[i] = e; else adm.evolutions.push(e);
      });
      setSavedAt(new Date().toISOString());
    }, 700);
    return () => clearTimeout(t);
  }, [input, text]);

  const set = <K extends keyof EvolutionDraftInput>(k: K, v: EvolutionDraftInput[K]) => setInput((x) => ({ ...x, [k]: v }));
  const toggleIn = (k: 'labDates' | 'imagingIds' | 'procedureIds', v: string) => setInput((x) => ({ ...x, [k]: x[k].includes(v) ? x[k].filter((y) => y !== v) : [...x[k], v] }));
  const fix = (k: 'evolucao' | 'exameFisico' | 'condutas') => set(k, applyAbbreviations(correctText(input[k]), s.abbreviations));

  const finalize = () => {
    store.updateAdmission(admissionId, (adm) => {
      const at = new Date().toISOString();
      const i = adm.evolutions.findIndex((x) => x.id === draftId);
      const e: Evolution = { id: draftId, date: input.date, at, title: 'CIRURGIA GERAL – EVOLUÇÃO DIURNA', text, status: 'final', source: 'ronda', sections: { evolucao: input.evolucao, exameFisico: input.exameFisico, condutas: input.condutas, sinaisVitais: formatVitals(input.sinaisVitais) } };
      if (i >= 0) adm.evolutions[i] = e; else adm.evolutions.push(e);
      if (input.condutas.trim() && !adm.conducts.some((c) => c.date === input.date && c.text === input.condutas.trim())) adm.conducts.push({ id: uid('c_'), text: input.condutas.trim(), at, date: input.date });
      if (input.sinaisVitais && Object.values(input.sinaisVitais).some(Boolean) && !adm.vitals.some((v) => v.date === input.date)) adm.vitals.push({ ...input.sinaisVitais, date: input.date, at });
      if (input.exameFisico.trim() && !adm.physicalExams.some((x) => x.date === input.date)) adm.physicalExams.push({ date: input.date, at, outros: input.exameFisico.trim() });
    }, 'Evolução confirmada');
    tap('success');
    toast('Evolução confirmada');
    pop();
  };

  if (imported && existing) {
    return (
      <div className="screen with-nav">
        <NavBar title={`Evolução ${fmtBR(existing.date)}`} right={<CopyBtn text={existing.text} label="" />} />
        <div className="tiny faint" style={{ marginBottom: 6 }}>Importada do prontuário · {fmtDateTime(existing.at)}</div>
        <div className="card pre small">{existing.text}</div>
      </div>
    );
  }

  const cd = lastConduct(a);
  return (
    <div className="screen with-nav">
      <NavBar title={`Evolução ${fmtBR(input.date)}`} right={<button className="navbtn bold" onClick={() => setPreview(!preview)}>{preview ? 'Editar' : 'Prévia'}</button>} />
      <div className="flex between small" style={{ marginBottom: 8 }}>
        <span className={`tag ${status === 'draft' ? 'orange' : 'green'}`}>{status === 'draft' ? 'Rascunho' : 'Confirmada'}</span>
        <span className="faint tiny">{savedAt ? `Salvo automaticamente ${fmtDateTime(savedAt).slice(11)}` : 'Rascunho ainda não salvo'}</span>
      </div>
      {preview ? (
        <>
          <AiNote>Texto estruturado pelo Ronda AI a partir dos dados registrados. Sujeito à revisão médica.</AiNote>
          <div className="card pre small mono" style={{ fontSize: 13 }}>{text}</div>
        </>
      ) : (
        <>
          <div className="card">
            <h3>Dados preenchidos automaticamente</h3>
            <div className="small muted">Identificação, DIH, HD, antecedentes, MUC, alergias, HPMA, ATB e dispositivos vêm do prontuário. Edite no Prontuário se necessário.</div>
          </div>
          <div className="card">
            <h3>Procedimentos cirúrgicos</h3>
            {a.procedures.length ? a.procedures.map((p) => (
              <label key={p.id} className="flex" style={{ padding: '4px 0' }}>
                <input type="checkbox" checked={input.procedureIds.includes(p.id)} onChange={() => toggleIn('procedureIds', p.id)} />
                <span className="small">{upper(p.name)} {p.date && `(${fmtBR(p.date)})`} {p.status === 'realizado' ? `– ${poLabel(poDay(p.date, input.date))}` : `– ${p.status}`}</span>
              </label>
            )) : <div className="empty">Nenhum procedimento registrado.</div>}
          </div>
          <Field label="Evolução"><AutoText value={input.evolucao} onChange={(v) => set('evolucao', v)} upper={s.uppercaseEvolution} minRows={4} placeholder="Queixas, aceitação de dieta, eliminações, intercorrências… (texto ou voz)" /></Field>
          <div className="flex" style={{ marginTop: -4, marginBottom: 10 }}><button className="btn sm" onClick={() => fix('evolucao')}><Icon name="wand" size={14} /> Corrigir e abreviar</button></div>
          <Field label="Sinais vitais" hint={input.sinaisVitais ? formatVitals(input.sinaisVitais) : 'Não informados (não serão presumidos)'}>
            <input className="input" value={vitalsText} onChange={(e) => { setVitalsText(e.target.value); set('sinaisVitais', parseVitals(e.target.value) as VitalSigns | undefined); }} placeholder="PA 120x80 FC 80 FR 16 TAX 36,5 SAT 97 HGT 110" />
          </Field>
          <Field label="Exame físico (de hoje)"><AutoText value={input.exameFisico} onChange={(v) => set('exameFisico', v)} upper={s.uppercaseEvolution} minRows={3} placeholder="Não reutiliza exame anterior automaticamente" /></Field>
          <div className="flex" style={{ marginTop: -4, marginBottom: 10 }}><button className="btn sm" onClick={() => fix('exameFisico')}><Icon name="wand" size={14} /> Corrigir e abreviar</button></div>
          <div className="card">
            <h3>Exames laboratoriais</h3>
            {!cur.isToday && cur.date && <div className="small" style={{ color: 'var(--orange)', marginBottom: 6 }}>Sem exames novos em {fmtBR(input.date)}; últimos de {fmtBR(cur.date)}.</div>}
            {[...new Set(labs.map((l) => l.collectedDate))].sort().reverse().slice(0, 10).map((d) => (
              <label key={d} className="flex" style={{ padding: '4px 0', alignItems: 'flex-start' }}>
                <input type="checkbox" checked={input.labDates.includes(d)} onChange={() => toggleIn('labDates', d)} style={{ marginTop: 3 }} />
                <span className="small">{formatLabLine(labs, d)}</span>
              </label>
            ))}
            {!labs.length && <div className="empty">Nenhum exame.</div>}
          </div>
          <div className="card">
            <h3>Exames complementares</h3>
            {imaging.length ? imaging.map((r) => (
              <label key={r.id} className="flex" style={{ padding: '4px 0', alignItems: 'flex-start' }}>
                <input type="checkbox" checked={input.imagingIds.includes(r.id)} onChange={() => toggleIn('imagingIds', r.id)} style={{ marginTop: 3 }} />
                <span className="small"><b>{formatImagingHeader(r.title, r.date)}</b> {r.summary.slice(0, 160)}…</span>
              </label>
            )) : <div className="empty">Nenhum.</div>}
          </div>
          <Field label="Condutas">
            <AutoText value={input.condutas} onChange={(v) => set('condutas', v)} upper={s.uppercaseEvolution} minRows={3} placeholder="Uma conduta por linha" />
          </Field>
          {cd && !input.condutas && <button className="btn sm" style={{ marginTop: -4, marginBottom: 10 }} onClick={() => set('condutas', cd.text)}>Inserir última conduta ({fmtBR(cd.date)}) para revisar</button>}
          <div className="card switch-row"><span>Incluir pendências abertas</span><Toggle label="Incluir pendências" checked={input.includeTasks} onChange={(v) => set('includeTasks', v)} /></div>
        </>
      )}
      <div className="flex wrap" style={{ gap: 6, marginTop: 10 }}>
        <CopyBtn text={text} label="Copiar evolução" small={false} />
        <button className="btn" onClick={() => downloadText(`evolucao-${input.date}.txt`, text)}><Icon name="download" size={16} /> Texto</button>
        <button className="btn" disabled={env === 'prod' && localStorage.getItem('ronda.exportAllowed') !== '1'} onClick={() => printText('Evolução', text)}><Icon name="share" size={16} /> PDF</button>
      </div>
      <div className="spacer" />
      <button className="btn primary block" onClick={finalize}><Icon name="check" size={18} /> Revisei – confirmar evolução</button>
      <p className="tiny faint">A evolução permanece como rascunho até sua confirmação. Exame físico e sinais vitais só entram quando informados para esta data.</p>
    </div>
  );
}

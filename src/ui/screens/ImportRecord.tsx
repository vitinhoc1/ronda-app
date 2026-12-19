import { addPickedTransfusions, parseTransfusionText, transfusionsInText, txPicks, type TxPick } from '../../core/transfusion';
import { FoundTxReview } from './Transfusions';
import { useState } from 'react';
import { useApp, useStore } from '../ctx';
import { AiNote, Field, NavBar } from '../components/ui';
import { SourcePicker } from '../components/SourcePicker';
import { parseAntibiotics, parseProcedures, parseRecord, formatVitals, type ParsedRecord, type SectionKey } from '../../core/prontuario';
import { parseLabText } from '../../core/labs/parse';
import { compareWithExisting } from '../../core/labs/merge';
import { imagingEntryReport, splitImagingList, summarizeImaging, type ImagingEntry } from '../../core/imaging';
import { bedLabel, identifyBed } from '../../core/beds';
import { censusRows, censusToRecord, parseTSV, type CensusExtras, type CensusRow } from '../../core/census';
import { similarity } from '../../core/patientList';
import { ABBREV_CAT_LABEL, glossary, learnFixes, unknownAbbrevs, type AbbrevCat } from '../../core/abbrev';
import { addPairs } from '../../core/ocrFix';
import { OcrReview } from '../components/OcrReview';
import type { OcrExtra } from '../components/SourcePicker';
import { LAB_DEFS } from '../../core/labs/catalog';
import { Sheet } from '../components/ui';
import type { ClinicalInfo, Sex } from '../../core/types';
import { addDays, ageFromBirth, fmtBR, nameKey, todayISO, uid } from '../../core/util';
import { Icon } from '../components/Icon';
import { tap } from '../../services/haptics';
import { findSameImaging, lineDiff, mergeLines, sameLabLines, suggestMode, textSimilarity, vitalsChanges, type FieldMode } from '../../core/recordDiff';

const FIELD_MAP: { sec: SectionKey; key: keyof ClinicalInfo; label: string }[] = [
  { sec: 'hd', key: 'diagnosisMain', label: 'Hipóteses diagnósticas' },
  { sec: 'hpma', key: 'hpma', label: 'HPMA' },
  { sec: 'ap', key: 'comorbidities', label: 'Antecedentes pessoais' },
  { sec: 'cirurgicos', key: 'surgicalHistory', label: 'Antecedentes cirúrgicos' },
  { sec: 'meds', key: 'meds', label: 'Medicações de uso contínuo' },
  { sec: 'alergias', key: 'allergies', label: 'Alergias' },
  { sec: 'habitos', key: 'habits', label: 'Hábitos' },
  { sec: 'familiares', key: 'familyHistory', label: 'Antecedentes familiares' },
];

type ImgRow = ImagingEntry & { include: boolean; dateIn: string; evoDate?: string; /** Já cadastrado (repetido da evolução anterior): data do existente. */ dup?: { date?: string } };
interface LabGroup { block: number; byDate: [string, number][]; /** Por data: quantos já existem no Ronda (não serão duplicados). */ known: Record<string, number>; undated: string[]; dateIn: string; evoDate?: string; /** Linhas iguais às da evolução anterior: os sem data já foram importados. */ sameAsPrev?: boolean }

/** Data pedida ao usuário, com atalho para a data da evolução de onde o exame veio. */
function AskDate({ value, onChange, evoDate, label }: { value: string; onChange: (v: string) => void; evoDate?: string; label: string }) {
  return (
    <div className="flex" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 4 }}>
      <input type="date" className="input" style={{ width: 150, padding: '4px 8px', borderColor: value ? undefined : 'var(--orange, #f59e0b)' }} value={value} onChange={(ev) => onChange(ev.target.value)} aria-label={label} />
      {!value && <span className="tag orange">sem data: informe</span>}
      {!value && evoDate && <button type="button" className="btn sm" onClick={() => onChange(evoDate)}>Usar data da evolução ({fmtBR(evoDate)})</button>}
    </div>
  );
}

type Rec = ParsedRecord & { text: string; origin: 'texto' | 'pdf' | 'imagem'; census?: CensusExtras };

/** Procedimentos a importar: os datados do censo ou os da seção PROCEDIMENTOS. */
const procsOf = (rec: Rec) => rec.census ? rec.census.procedures : parseProcedures(rec.merged.procedimentos);
/** Antibióticos: do censo ("VANCO D10/10" → início = data do censo − 9 dias) ou da seção ATB. */
function atbOf(rec: Rec, refDate: string): { drug: string; start?: string; plannedDays?: number; note?: string }[] {
  if (!rec.census) return parseAntibiotics(rec.merged.atb, refDate);
  return rec.census.atb.map((x) => ({ drug: x.drug, start: x.day && refDate ? addDays(refDate, -(x.day - 1)) : undefined, plannedDays: x.planned, note: x.day ? `D${x.day}${x.planned ? `/${x.planned}` : ''} em ${refDate ? fmtBR(refDate) : '(data do censo)'}` : undefined }));
}

export function ImportRecord({ admissionId }: { admissionId?: string }) {
  const store = useStore();
  const { replace, toast, visitDate, ask } = useApp();
  const [rec, setRec] = useState<Rec | null>(null);
  /** Censo com vários pacientes: escolhe-se um por vez; os já importados ficam marcados. */
  const [census, setCensus] = useState<{ rows: CensusRow[]; done: number[]; cur?: number; text: string; origin: 'texto' | 'pdf' | 'imagem' } | null>(null);
  const [apply, setApply] = useState<Record<string, boolean>>({});
  const [values, setValues] = useState<Record<string, string>>({});
  /** Valores como foram lidos (para aprender as correções feitas na conferência). */
  const [original, setOriginal] = useState<Record<string, string>>({});
  const [teach, setTeach] = useState<{ abbr: string; meaning: string; cat: AbbrevCat } | null>(null);
  const [refDate, setRefDate] = useState('');
  const [ident, setIdent] = useState({ name: '', birthDate: '', age: '', sex: '' as Sex, bed: '', atendimento: '', prontuario: '', admitDate: '' });
  const dnAge = ageFromBirth(ident.birthDate, todayISO());
  const [showRaw, setShowRaw] = useState(false);
  const [ocr, setOcr] = useState<OcrExtra>({});
  /** Palavras de confiança baixa presentes num campo (para destacar na conferência). */
  const lowIn = (v?: string) => {
    if (!v || !ocr.lowConf?.length) return [];
    const words = new Set(v.toUpperCase().split(/\s+/));
    return [...new Set(ocr.lowConf.map((w) => w.text).filter((w) => words.has(w.toUpperCase())))].slice(0, 12);
  };
  /** Exames de imagem separados um a um; sem data escrita, seguem a data da evolução de onde vieram. */
  /** Exames de imagem separados um a um. Sem data escrita no exame: a data é pedida (nunca presumida). */
  const [imgs, setImgs] = useState<ImgRow[]>([]);
  /** Exames de sangue de cada evolução: contagem por data descrita e, sem data, a data pedida ao usuário. */
  const [labGroups, setLabGroups] = useState<LabGroup[]>([]);
  /** Hemotransfusão escrita nos exames da evolução ("15/12: 2CH | HB 8,0"). */
  const [txp, setTxp] = useState<TxPick[]>([]);
  const a = admissionId ? store.admissions.get(admissionId) : undefined;
  /** Como cada campo do prontuário entra: juntar alterações, substituir ou manter o atual. */
  const [modes, setModes] = useState<Record<string, FieldMode>>({});
  /** Evolução anterior deste paciente (último prontuário importado), para comparar. */
  const [prev, setPrev] = useState<{ rec: ParsedRecord; at: string } | null>(null);

  /** Texto/arquivo recebido: censo (tabela ou planilha colada) ou prontuário comum. */
  const receive = (text: string, origin: 'texto' | 'pdf' | 'imagem', extra?: { tables?: string[][][] } & OcrExtra) => {
    // as correções de leitura (aprendidas, dicionário médico, números) já vêm aplicadas pela extração
    setOcr({ lowConf: extra?.lowConf, ocrFixes: extra?.ocrFixes });
    const table = extra?.tables?.flat() ?? (origin === 'texto' ? parseTSV(text) : undefined);
    const rows = table ? censusRows(table) : [];
    if (!rows.length) { interpret(text, origin); return; }
    const p = a ? store.patientOf(a) : undefined;
    const mine = p ? rows.findIndex((r) => !!r.name && similarity(nameKey(r.name), nameKey(p.name)) >= 0.6) : -1;
    if (rows.length === 1 || mine >= 0) { setCensus({ rows, done: [], cur: Math.max(0, mine), text, origin }); pickRow(rows, Math.max(0, mine), text, origin); return; }
    setCensus({ rows, done: [], text, origin });
  };
  const pickRow = (rows: CensusRow[], i: number, text: string, origin: 'texto' | 'pdf' | 'imagem') => {
    const r = censusToRecord(rows[i], undefined, { abbrev: store.settings.medAbbrev });
    setCensus((c) => (c ? { ...c, cur: i } : c));
    interpret(r.latest?.raw ?? text, origin, r);
  };

  const interpret = (text: string, origin: 'texto' | 'pdf' | 'imagem', parsed?: ParsedRecord & { census?: CensusExtras }) => {
    const r: ParsedRecord & { census?: CensusExtras } = parsed ?? parseRecord(text);
    // evolução anterior: o último prontuário importado deste paciente
    const prevDoc = a && !parsed ? store.docsOf(a.id).filter((d) => d.kind === 'prontuario' && d.text.trim() !== text.trim()).sort((x, y) => (x.importedAt < y.importedAt ? -1 : 1)).pop() : undefined;
    const pr = prevDoc ? parseRecord(prevDoc.text) : undefined;
    setPrev(pr && prevDoc ? { rec: pr, at: prevDoc.importedAt } : null);
    const prevLabs = pr ? pr.blocks.map((b) => b.sections.labs ?? '').join('\n') : undefined;
    const ap: Record<string, boolean> = {};
    const vals: Record<string, string> = {};
    const md: Record<string, FieldMode> = {};
    for (const f of FIELD_MAP) {
      const v = r.merged[f.sec];
      if (!v) continue;
      vals[f.key] = v;
      // já tem o campo: junta só o que mudou (linhas novas ou alteradas), sem apagar o resto
      md[f.key] = suggestMode(a?.clinical[f.key], v).mode;
      ap[f.key] = md[f.key] !== 'skip';
    }
    setModes(md);
    // Seção "EVOLUÇÃO" da evolução mais recente → aba Evolução (editável antes de confirmar)
    vals.evolucao = r.latest?.sections.evolucao ?? '';
    ap.evoText = !!vals.evolucao;
    ap.evolutions = r.blocks.some((b) => (b.date || r.blocks.length === 1) && (b.sections.evolucao || b.sections.condutas || b.sections.exameFisico));
    ap.procedures = !!r.merged.procedimentos;
    ap.atb = !!r.merged.atb;
    ap.events = !!r.census?.events.length;
    ap.labs = r.blocks.some((b) => b.sections.labs);
    // Exames de sangue: separados pelas datas descritas; os sem data ficam aguardando a data
    const groups: LabGroup[] = [];
    r.blocks.forEach((b, bi) => {
      if (!b.sections.labs) return;
      const p = parseLabText(b.sections.labs, { refDate: b.date ?? r.latest?.date, aliases: store.settings.labAliases });
      const by = new Map<string, number>();
      const known: Record<string, number> = {};
      const undated: string[] = [];
      const existing = a ? store.labsOf(a.id) : [];
      const dec = compareWithExisting(p.results.filter((x) => x.collectedDate), existing);
      for (const d of dec) if (d.kind === 'duplicado' && d.parsed.collectedDate) known[d.parsed.collectedDate] = (known[d.parsed.collectedDate] ?? 0) + 1;
      for (const x of p.results) {
        if (x.collectedDate) by.set(x.collectedDate, (by.get(x.collectedDate) ?? 0) + 1);
        else undated.push(x.code);
      }
      // mesmas linhas da evolução anterior: os exames sem data já entraram naquela importação
      const sameAsPrev = !!prevLabs && sameLabLines(prevLabs, b.sections.labs);
      groups.push({ block: bi, byDate: [...by.entries()].sort(), known, undated, dateIn: '', evoDate: b.date ?? (r.blocks.length === 1 ? r.latest?.date : undefined), sameAsPrev });
    });
    setLabGroups(groups);
    // a lista de exames se repete entre evoluções de dias diferentes: cada transfusão uma vez
    const found = r.blocks.flatMap((b) => (b.sections.labs ? transfusionsInText(b.sections.labs, b.date ?? r.latest?.date ?? visitDate) : []));
    setTxp(txPicks(found.filter((t, i) => found.findIndex((o) => o.date === t.date && o.component === t.component && o.units === t.units && (o.date || o.line === t.line)) === i)));
    // Cada exame da seção EXAMES COMPLEMENTARES vira um laudo, com a data do exame
    // (escrita junto ao nome) ou a da evolução; repetidos entre evoluções ficam só na primeira.
    const single0 = r.blocks.length === 1;
    const seenImg = new Set<string>();
    const list: ImgRow[] = [];
    for (const b of r.blocks) {
      if (!b.sections.complementares) continue;
      const bDate = b.date ?? (single0 ? r.latest?.date : undefined);
      for (const e of splitImagingList(b.sections.complementares, bDate)) {
        const key = `${e.label}|${e.text.replace(/\W/g, '')}`;
        if (seenImg.has(key)) continue;
        seenImg.add(key);
        // já cadastrado (repetido da evolução anterior)? mesmo tipo e mesma data, ou laudo praticamente igual
        const same = a ? findSameImaging(e, store.imagingOf(a.id)) : undefined;
        list.push({ ...e, include: !same, dateIn: e.date ?? '', evoDate: bDate, dup: same ? { date: same.date } : undefined });
      }
    }
    setImgs(list);
    ap.imaging = list.length > 0;
    ap.conduct = !!r.latest?.sections.condutas;
    ap.exam = !!(r.latest?.sections.exameFisico || r.vitals);
    ap.presc = !!r.census?.prescription.length;
    setApply(ap);
    setValues(vals);
    setOriginal(vals);
    setRefDate(r.latest?.date ?? '');
    setIdent({
      name: r.identification.name ?? '', birthDate: r.identification.birthDate ?? '', age: (ageFromBirth(r.identification.birthDate, todayISO()) ?? r.identification.age)?.toString() ?? '', sex: (r.identification.sex ?? '') as Sex,
      bed: r.identification.bed ?? '', atendimento: r.identification.atendimento ?? '', prontuario: r.identification.prontuario ?? '', admitDate: r.admitDate ?? '',
    });
    setRec({ ...r, text, origin, census: r.census });
  };

  const confirm = async () => {
    if (!rec) return;
    if (!refDate) { toast('Confirme a data de referência da evolução mais recente'); return; }
    // Exame sem data não é salvo com data presumida: pede a data
    const noDateImg = apply.imaging ? imgs.filter((e) => e.include && !e.dateIn) : [];
    if (noDateImg.length) { toast(`Informe a data do exame de imagem: ${noDateImg.map((e) => e.label).join(', ')}`); return; }
    if (apply.labs && labGroups.some((g) => g.undated.length && !g.dateIn && !g.sameAsPrev)) { toast('Informe a data dos exames laboratoriais sem data'); return; }
    if (apply.labs && txp.some((t) => t.include && !t.date)) { toast('Informe a data da transfusão marcada'); return; }
    let id = a?.id;
    if (!id) {
      if (!ident.name.trim()) { toast('Informe o nome do paciente'); return; }
      const dup = store.activeAdmissions().find((x) => (ident.atendimento && x.atendimento === ident.atendimento) || nameKey(store.patientOf(x).name) === nameKey(ident.name));
      if (dup) {
        const choice = await ask(`${store.patientOf(dup).name} já está internado`, [{ label: 'Importar para esse paciente', value: 'same' as const }, { label: 'Criar outro paciente', value: 'new' as const }], 'Evite duplicidade: confira atendimento e leito.');
        if (!choice) return;
        if (choice === 'same') id = dup.id;
      }
      if (!id) {
        const m = identifyBed(ident.bed, store.settings.sectors);
        id = store.createPatientAdmission({ name: ident.name, birthDate: dnAge !== undefined ? ident.birthDate : undefined, age: dnAge ?? (ident.age ? +ident.age : undefined), sex: ident.sex, prontuario: ident.prontuario || undefined }, { bedKey: m?.key, bedRaw: m ? undefined : ident.bed || undefined, atendimento: ident.atendimento || undefined, admitDate: ident.admitDate || undefined }).id;
      }
    }
    const admId = id!;
    // Documento único sem data (ex.: admissão colada do SMU): usa a data de referência confirmada
    const dateOf = (b: ParsedRecord['blocks'][number]) => b.date ?? (rec.blocks.length === 1 ? refDate : undefined);
    const evoText = apply.evoText ? (values.evolucao ?? '').trim() : '';
    /** Texto da seção EVOLUÇÃO de um bloco: o da mais recente é o revisado na tela. */
    const evoOf = (b: ParsedRecord['blocks'][number]) => (b === rec.latest ? evoText || undefined : b.sections.evolucao);
    const doc = store.addDoc({ admissionId: admId, kind: 'prontuario', origin: rec.origin, text: rec.text });
    const now = new Date().toISOString();
    let labsN = 0;
    store.updateAdmission(admId, (adm) => {
      for (const f of FIELD_MAP) {
        if (!apply[f.key] || !values[f.key]) continue;
        const mode = modes[f.key] ?? 'replace';
        if (mode === 'skip') continue;
        adm.clinical[f.key] = mode === 'add' ? mergeLines(adm.clinical[f.key], values[f.key]).text : values[f.key];
      }
      if (!adm.admitDate && ident.admitDate) adm.admitDate = ident.admitDate;
      if (!adm.atendimento && ident.atendimento) adm.atendimento = ident.atendimento;
      if (apply.procedures) {
        for (const p of procsOf(rec)) {
          if (adm.procedures.some((x) => nameKey(x.name) === nameKey(p.name) && x.date === p.date)) continue;
          adm.procedures.push({ id: uid('pr_'), name: p.name, date: p.date, status: p.date && p.date <= refDate ? 'realizado' : 'programado', showInEvolution: true, history: [{ at: now, summary: 'Importado do prontuário' }] });
        }
      }
      if (apply.atb) {
        for (const x of atbOf(rec, refDate)) {
          if (adm.antibiotics.some((y) => nameKey(y.drug) === nameKey(x.drug))) continue;
          adm.antibiotics.push({ id: uid('ab_'), drug: x.drug, start: x.start, plannedDays: x.plannedDays, active: true, notes: x.note });
        }
      }
      if (apply.labs && txp.some((t) => t.include && t.date)) addPickedTransfusions(adm, txp, 'Do texto da evolução', () => uid('tx_'));
      if (apply.events && rec.census) {
        for (const ev of rec.census.events) {
          // "Transfusão: 2CH" → registro de hemotransfusão (componente + unidades), marcado nas curvas
          const tx = /^Transfus/i.test(ev.label) ? parseTransfusionText(ev.label) : [];
          if (tx.length) {
            for (const t of tx) if (!(adm.transfusions ?? []).some((y) => y.date === ev.date && y.component === t.component && y.units === t.units)) (adm.transfusions ??= []).push({ id: uid('tx_'), date: ev.date, component: t.component, units: t.units, notes: 'Do censo', at: new Date().toISOString() });
            continue;
          }
          if (!adm.events.some((e) => e.date === ev.date && e.label === ev.label)) adm.events.push({ id: uid('ev_'), date: ev.date, label: ev.label });
        }
      }
      if (apply.evolutions) {
        for (const b of rec.blocks) {
          const date = dateOf(b);
          if (!date || !(evoOf(b) || b.sections.condutas || b.sections.exameFisico)) continue;
          // a mesma evolução colada de novo (outro dia, OCR um pouco diferente) não duplica
          if (adm.evolutions.some((e) => e.source === 'importado' && e.date === date && (e.text === b.raw.trim() || textSimilarity(e.text, b.raw) >= 0.92))) continue;
          adm.evolutions.push({ id: uid('e_'), date, at: `${date}T${b.time ?? '00:00'}:00`, title: b.title ?? (b.sections.hpma ? 'Admissão (importada)' : 'Evolução importada'), text: b.raw.trim(), status: 'final', source: 'importado', sections: { evolucao: evoOf(b), condutas: b.sections.condutas, exameFisico: b.sections.exameFisico, sinaisVitais: b.sections.sinaisVitais } });
        }
      }
      // Só a evolução marcada (sem importar o histórico): vai sozinha para a aba Evolução
      if (!apply.evolutions && evoText && !adm.evolutions.some((e) => e.date === refDate && e.sections?.evolucao?.trim() === evoText)) {
        adm.evolutions.push({ id: uid('e_'), date: refDate, at: `${refDate}T${rec.latest?.time ?? '00:00'}:00`, title: 'Evolução importada', text: evoText, status: 'final', source: 'importado', sections: { evolucao: evoText } });
      }
      if (apply.conduct && rec.latest?.sections.condutas) {
        const t = rec.latest.sections.condutas;
        if (!adm.conducts.some((c) => c.date === refDate && (c.text === t || textSimilarity(c.text, t) >= 0.95))) adm.conducts.push({ id: uid('c_'), text: t, at: `${refDate}T${rec.latest.time ?? '00:00'}:00`, date: refDate });
      }
      if (apply.exam) {
        const at = `${refDate}T${rec.latest?.time ?? '00:00'}:00`;
        if (rec.latest?.sections.exameFisico && !adm.physicalExams.some((e) => e.date === refDate)) adm.physicalExams.push({ date: refDate, at, outros: rec.latest.sections.exameFisico });
        if (rec.vitals && !adm.vitals.some((v) => v.date === refDate)) adm.vitals.push({ ...rec.vitals, date: refDate, at });
      }
    }, 'Prontuário importado');
    // Censo: a coluna DIETA | ANALGESIA | ATB | CONTROLES | DÉBITO é a prescrição resumida do dia
    let rxN = 0;
    if (apply.presc && rec.census?.prescription.length) {
      if (store.prescriptionsOf(admId).some((x) => x.date === refDate)) toast(`Já existe prescrição de ${fmtBR(refDate)}: a resumida do censo não foi adicionada.`);
      else { store.addPrescription({ admissionId: admId, date: refDate, items: rec.census.prescription.map((i) => ({ ...i, id: uid('ri_') })), sourceDocId: doc.id, provisional: 'censo' }); rxN = rec.census.prescription.length; }
    }
    if (apply.labs) {
      for (const b of rec.blocks) {
        if (!b.sections.labs) continue;
        const g = labGroups.find((x) => x.block === rec.blocks.indexOf(b));
        const parsed = parseLabText(b.sections.labs, { defaultDate: g?.dateIn || undefined, refDate: b.date ?? refDate, aliases: store.settings.labAliases });
        const decisions = compareWithExisting(parsed.results, store.labsOf(admId)).filter((d) => d.kind === 'novo' && d.parsed.collectedDate && !d.parsed.conflict);
        if (decisions.length) labsN += store.addLabs(admId, decisions.map((d) => d.parsed) as never, rec.origin === 'texto' ? 'texto' : rec.origin, doc.id);
      }
    }
    let imgN = 0;
    if (apply.imaging) {
      for (const e of imgs) {
        if (!e.include || !e.text.trim()) continue;
        const date = e.dateIn;
        if (findSameImaging({ ...e, date }, store.imagingOf(admId))) continue;
        const s = summarizeImaging(imagingEntryReport(e));
        store.addImaging({ admissionId: admId, kind: e.kind === 'OUTRO' ? s.kind : e.kind, title: e.label, date, summary: s.summary, conclusion: s.conclusion, fullText: e.text, sourceDocId: doc.id, reviewed: false });
        imgN++;
      }
    }
    // Aprende as palavras corrigidas à mão (texto lido por OCR) para as próximas leituras
    if (rec.origin === 'imagem') {
      const learned = Object.keys(original).flatMap((k) => (values[k] !== undefined ? learnFixes(original[k], values[k]) : []));
      // guardados (cifrados) como pares "leu X → era Y"; a troca que se repete vira regra automática
      if (learned.length) store.updateSettings({ ocrPairs: addPairs(store.settings.ocrPairs, learned) });
    }
    tap('success');
    toast(`${rec.census ? 'Censo' : 'Prontuário'} importado${rxN ? ` · prescrição (${rxN} itens)` : ''}${labsN ? ` · ${labsN} exame(s)` : ''}${imgN ? ` · ${imgN} imagem(ns)` : ''}`);
    // Censo com outros pacientes ainda não importados: volta para a lista
    if (census && census.cur !== undefined && !admissionId) {
      const done = [...census.done, census.cur];
      if (census.rows.some((_, i) => !done.includes(i))) { setCensus({ ...census, done, cur: undefined }); setRec(null); return; }
    }
    replace({ r: 'patient', id: admId, tab: 'prontuario' });
  };

  if (!rec && census) {
    return (
      <div className="screen with-nav">
        <NavBar title="Censo" back="Voltar" onBack={() => setCensus(null)} />
        <p className="small muted" style={{ marginTop: 0 }}>{census.rows.length} paciente(s) encontrado(s) no censo. Toque em um para conferir e importar; depois volte para o próximo.</p>
        <div className="list">
          {census.rows.map((r, i) => {
            const ex = r.name ? store.activeAdmissions().find((x) => similarity(nameKey(store.patientOf(x).name), nameKey(r.name!)) >= 0.6) : undefined;
            return (
              <button key={i} className="row" onClick={() => pickRow(census.rows, i, census.text, census.origin)}>
                <Icon name={census.done.includes(i) ? 'check' : 'user'} />
                <div className="grow"><b>{r.name ?? '(nome não lido)'}</b><div className="small muted">{[r.bed && `Leito ${r.bed}`, r.sector && `Setor ${r.sector}`, ex ? 'já cadastrado: atualiza o prontuário' : 'novo paciente'].filter(Boolean).join(' · ')}</div></div>
                {census.done.includes(i) ? <span className="tag green">importado</span> : <Icon name="chevR" size={16} className="chev" />}
              </button>
            );
          })}
        </div>
        <button className="btn block" style={{ marginTop: 10 }} onClick={() => { setShowRaw(!showRaw); }}>{showRaw ? 'Ocultar' : 'Ver'} texto reconhecido</button>
        {showRaw && <OcrReview text={census.text} lowConf={ocr.lowConf} fixes={ocr.ocrFixes} />}
      </div>
    );
  }

  if (!rec) {
    return (
      <div className="screen with-nav">
        <NavBar title="Importar prontuário" />
        {a && <div className="card tight"><b>{store.patientOf(a).name}</b> <span className="small muted">· {bedLabel(a.bedKey, store.settings.sectors, a.bedRaw)}</span></div>}
        <SourcePicker tables ocr="colunas" onText={(t, o, _n, extra) => receive(t, o, extra)} hint="Fotografe a tela do MeV (várias fotos de uma vez), importe PDF ou cole o texto. Também aceita o print do censo (tabela: identificação, caso, antecedentes, exames, dieta/ATB, conduta) ou as linhas copiadas da planilha. O Ronda separa as seções, identifica as datas e mostra o que será alterado antes de salvar." />
      </div>
    );
  }

  const check = (k: string, label: string, detail?: React.ReactNode) => (
    <label className="row" style={{ alignItems: 'flex-start' }}>
      <input type="checkbox" checked={!!apply[k]} onChange={(e) => setApply({ ...apply, [k]: e.target.checked })} style={{ width: 20, height: 20, marginTop: 2 }} />
      <div className="grow"><div className="bold small">{label}</div>{detail && <div className="small muted pre" style={{ maxHeight: 120, overflow: 'auto' }}>{detail}</div>}</div>
    </label>
  );
  const datedBlocks = rec.blocks.filter((b) => b.date);
  const single = rec.blocks.length === 1 && !rec.blocks[0].date ? rec.blocks[0] : undefined;
  const labNotes = [...new Set(rec.blocks.flatMap((b) => (b.sections.labs ? parseLabText(b.sections.labs).warnings : [])))];

  return (
    <div className="screen with-nav">
      <NavBar title="Conferir importação" back="Voltar" onBack={() => { setRec(null); if (census && (census.rows.length === 1 || admissionId)) setCensus(null); }} right={<button className="navbtn bold" onClick={() => void confirm()}>Salvar</button>} />
      <AiNote>Ronda AI distribuiu o conteúdo nas seções. Nada foi salvo ainda; informações existentes só são substituídas se você marcar.</AiNote>
      {a && rec.identification.name && similarity(nameKey(rec.identification.name), nameKey(store.patientOf(a).name)) < 0.6 && <div className="err-note"><Icon name="alert" size={16} /> O documento é de <b>{rec.identification.name}</b>, e você está importando para <b>{store.patientOf(a).name}</b>. Confira antes de salvar.</div>}
      {rec.warnings.map((w, i) => <div key={i} className="warn-note"><Icon name="alert" size={16} /> {w}</div>)}
      <div className="card">
        <Field label={rec.census ? 'Data do censo' : 'Data de referência (evolução mais recente)'} hint={rec.census ? 'O censo não traz a data: informe o dia a que ele se refere (conduta, evolução e dia do ATB usam esta data).' : datedBlocks.length ? `${datedBlocks.length} evolução(ões) datada(s): ${datedBlocks.map((b) => fmtBR(b.date)).join(', ')}` : 'Nenhuma data identificada no documento'}>
          <div className="flex">
            <input type="date" className="input" value={refDate} onChange={(e) => setRefDate(e.target.value)} />
            <button className="btn sm" onClick={() => setRefDate(visitDate)}>Visita</button>
            <button className="btn sm" onClick={() => setRefDate(todayISO())}>Hoje</button>
          </div>
        </Field>
      </div>
      {a && !rec.census && <CompareCard a={a} rec={rec} prev={prev} refDate={refDate} evoText={values.evolucao ?? ''} labGroups={labGroups} imgs={imgs} fields={FIELD_MAP.filter((f) => values[f.key] && a.clinical[f.key]?.trim() && (modes[f.key] ?? 'add') !== 'skip').map((f) => f.label)} />}
      {!a && (
        <div className="card">
          <h3>Identificação (novo paciente)</h3>
          <Field label="Nome"><input className="input" value={ident.name} onChange={(e) => setIdent({ ...ident, name: e.target.value })} /></Field>
          <Field label="Data de nascimento" hint={ident.birthDate && dnAge === undefined ? <span style={{ color: 'var(--red)' }}>Data inválida (no futuro ou incompleta)</span> : undefined}><input type="date" className="input" max={todayISO()} value={ident.birthDate} onChange={(e) => { const v = e.target.value; const n = ageFromBirth(v, todayISO()); setIdent({ ...ident, birthDate: v, age: n !== undefined ? String(n) : ident.age }); }} aria-label="Data de nascimento" /></Field>
          <div className="grid3">
            <Field label={dnAge !== undefined ? 'Idade (pela DN)' : 'Idade'}><input className="input" inputMode="numeric" value={dnAge !== undefined ? String(dnAge) : ident.age} readOnly={dnAge !== undefined} onChange={(e) => setIdent({ ...ident, age: e.target.value.replace(/\D/g, '') })} aria-label="Idade" /></Field>
            <Field label="Sexo"><select className="select" value={ident.sex} onChange={(e) => setIdent({ ...ident, sex: e.target.value as Sex })}><option value="">–</option><option value="M">M</option><option value="F">F</option></select></Field>
            <Field label="Leito"><input className="input" value={ident.bed} onChange={(e) => setIdent({ ...ident, bed: e.target.value })} /></Field>
          </div>
          <div className="grid3">
            <Field label="Atendimento"><input className="input" value={ident.atendimento} onChange={(e) => setIdent({ ...ident, atendimento: e.target.value })} /></Field>
            <Field label="Prontuário"><input className="input" value={ident.prontuario} onChange={(e) => setIdent({ ...ident, prontuario: e.target.value })} /></Field>
            <Field label="Internação"><input type="date" className="input" value={ident.admitDate} onChange={(e) => setIdent({ ...ident, admitDate: e.target.value })} /></Field>
          </div>
        </div>
      )}
      <div className="section-title">Campos do prontuário</div>
      <div className="list">
        {FIELD_MAP.filter((f) => values[f.key]).map((f) => {
          const cur = a?.clinical[f.key];
          const has = !!cur?.trim();
          const m = has ? mergeLines(cur, values[f.key]) : undefined;
          const mode = modes[f.key] ?? (has ? 'add' : 'replace');
          const setMode = (v: FieldMode) => { setModes({ ...modes, [f.key]: v }); setApply({ ...apply, [f.key]: v !== 'skip' }); };
          const unchanged = has && !m!.added.length && !m!.changed.length;
          return (
            <div key={f.key} className="row" style={{ alignItems: 'flex-start' }}>
              {!has && <input type="checkbox" checked={!!apply[f.key]} onChange={(e) => setApply({ ...apply, [f.key]: e.target.checked })} style={{ width: 20, height: 20, marginTop: 2 }} aria-label={f.label} />}
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="bold small">{f.label} {unchanged ? <span className="tag">igual ao atual</span> : has ? <span className="tag orange">{[m!.added.length && `${m!.added.length} nova(s)`, m!.changed.length && `${m!.changed.length} alterada(s)`].filter(Boolean).join(' · ')}</span> : null}</div>
                {has && !unchanged && (
                  <>
                    <div className="chips" role="group" aria-label={`${f.label}: como importar`} style={{ flexWrap: 'wrap', margin: '4px 0' }}>
                      <button type="button" className={`chip ${mode === 'add' ? 'on' : ''}`} onClick={() => setMode('add')}>Juntar alterações</button>
                      <button type="button" className={`chip ${mode === 'replace' ? 'on' : ''}`} onClick={() => setMode('replace')}>Substituir tudo</button>
                      <button type="button" className={`chip ${mode === 'skip' ? 'on' : ''}`} onClick={() => setMode('skip')}>Manter atual</button>
                    </div>
                    {mode === 'add' && (
                      <div className="small" aria-label={`${f.label}: alterações`}>
                        {m!.changed.map((c, i) => <div key={`c${i}`}><span className="faint" style={{ textDecoration: 'line-through' }}>{c.from}</span> → <b style={{ color: 'var(--accent)' }}>{c.to}</b></div>)}
                        {m!.added.map((l, i) => <div key={`a${i}`} style={{ color: 'var(--green)' }}>+ {l}</div>)}
                        <div className="tiny faint">O restante do campo atual é mantido.</div>
                      </div>
                    )}
                  </>
                )}
                {(!has || mode === 'replace') && <textarea className={`textarea small ${lowIn(values[f.key]).length ? 'ocr-low-row' : ''}`} style={{ minHeight: 50, marginTop: 4 }} value={values[f.key]} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />}
                {!!lowIn(values[f.key]).length && <div className="tiny" style={{ marginTop: 2 }}>Pouca confiança na leitura: {lowIn(values[f.key]).map((w, j) => <mark key={j} className="ocr-low">{w}</mark>).reduce<React.ReactNode[]>((acc, x, j) => (j ? [...acc, ', ', x] : [x]), [])}</div>}
                {has && mode === 'replace' && <div className="tiny faint">Atual: {cur}</div>}
              </div>
            </div>
          );
        })}
        {!FIELD_MAP.some((f) => values[f.key]) && <div className="row muted small">Nenhuma seção de antecedentes/HD identificada.</div>}
        <label className="row" style={{ alignItems: 'flex-start' }}>
          <input type="checkbox" checked={!!apply.evoText} onChange={(e) => setApply({ ...apply, evoText: e.target.checked })} style={{ width: 20, height: 20, marginTop: 2 }} aria-label="Importar evolução" />
          <div className="grow">
            <div className="bold small">Evolução <span className="muted">→ aba Evolução{refDate ? ` (${fmtBR(refDate)})` : ''}</span></div>
            <textarea className="textarea small" style={{ minHeight: 70, marginTop: 4 }} value={values.evolucao ?? ''} placeholder="Nenhuma seção EVOLUÇÃO encontrada no texto." onChange={(e) => { setValues({ ...values, evolucao: e.target.value }); setApply({ ...apply, evoText: !!e.target.value.trim() }); }} aria-label="Texto da evolução" />
            <div className="tiny faint">Somente o texto da seção "EVOLUÇÃO" do documento; exame físico e sinais vitais ficam separados, na data de referência.</div>
          </div>
        </label>
      </div>
      <div className="section-title">Itens adicionais</div>
      <div className="list">
        {single && (single.sections.evolucao || single.sections.condutas || single.sections.exameFisico) && check('evolutions', `${single.sections.hpma ? 'Admissão' : 'Evolução'} → histórico, com a data de referência (${refDate ? fmtBR(refDate) : 'escolha acima'})`, (single.sections.hd ? `HD: ${single.sections.hd}\n` : '') + (single.sections.evolucao ?? single.sections.condutas ?? single.sections.exameFisico ?? '').slice(0, 200))}
        {datedBlocks.length > 0 && check('evolutions', `Evoluções (${datedBlocks.length}) → histórico`, datedBlocks.map((b) => `${fmtBR(b.date)} ${b.time ?? ''} – ${(b.sections.evolucao ?? b.raw).slice(0, 80)}`).join('\n'))}
        {rec.latest?.sections.condutas && check('conduct', `Última conduta (${fmtBR(refDate)})`, rec.latest.sections.condutas)}
        {!!rec.census?.prescription.length && check('presc', `Prescrição resumida${refDate ? ` de ${fmtBR(refDate)}` : ''} → aba Prescrição (provisória: substituída quando você enviar a prescrição do MV)`, rec.census.prescription.map((i) => `${i.text}${i.name !== i.text && !i.text.startsWith(i.name) ? ` (${i.name})` : ''}`).join('\n'))}
        {(rec.latest?.sections.exameFisico || rec.vitals) && check('exam', rec.census ? `SSVV alterado no censo${refDate ? ` de ${fmtBR(refDate)}` : ' (informe a data do censo)'} → sinais vitais desse dia` : `Exame físico / SSVV de ${fmtBR(refDate)} (não serão usados como atuais em outras datas)`, [rec.vitals ? formatVitals(rec.vitals) : '', rec.latest?.sections.exameFisico ?? ''].filter(Boolean).join('\n'))}
        {rec.merged.procedimentos && check('procedures', 'Procedimentos cirúrgicos', procsOf(rec).map((p) => `${p.name}${p.date ? ` (${fmtBR(p.date)})` : ' (sem data)'}`).join('\n'))}
        {rec.merged.atb && check('atb', 'Antibioticoterapia', atbOf(rec, refDate).map((x) => `${x.drug}${x.note ? ` · ${x.note}` : ''}${x.start ? ` · início ${fmtBR(x.start)}` : ''}${rec.census && !refDate ? ' · informe a data do censo acima' : ''}`).join('\n'))}
        {!!rec.census?.events.length && check('events', 'Eventos → marcadores das curvas', rec.census.events.map((e) => `${fmtBR(e.date)} ${e.label}`).join('\n'))}
        {labGroups.length > 0 && check('labs', 'Exames laboratoriais → aba Exames, separados pelas datas descritas (sem duplicar)', labNotes.filter((n) => !/sem data/i.test(n)).length ? `⚠️ ${labNotes.filter((n) => !/sem data/i.test(n)).join(' ')}` : undefined)}
        {apply.labs && labGroups.map((g, i) => (
          <div key={g.block} className="row" style={{ alignItems: 'flex-start', paddingLeft: 34 }}>
            <div className="grow small">
              {g.byDate.map(([d, n]) => {
                const k = g.known[d] ?? 0;
                return <div key={d}><b>{fmtBR(d)}</b> · {k >= n ? <span className="muted">{n} já no Ronda (não duplica)</span> : <><span style={{ color: 'var(--green)', fontWeight: 600 }}>{n - k} novo(s)</span>{k ? <span className="muted"> · {k} já no Ronda</span> : null}</>}</div>;
              })}
              {g.undated.length > 0 && g.sameAsPrev && <div className="muted" style={{ marginTop: g.byDate.length ? 6 : 0 }}>Sem data · {g.undated.length} resultado(s) iguais aos da evolução anterior: não serão importados de novo.</div>}
              {g.undated.length > 0 && !g.sameAsPrev && (
                <div style={{ marginTop: g.byDate.length ? 6 : 0 }}>
                  <b>Sem data</b> · {g.undated.length} resultado(s): <span className="muted">{[...new Set(g.undated)].join(', ')}</span>
                  <AskDate value={g.dateIn} evoDate={g.evoDate ?? (rec.blocks.length === 1 ? refDate || undefined : undefined)} label="Data dos exames laboratoriais sem data" onChange={(v) => setLabGroups(labGroups.map((x, j) => (j === i ? { ...x, dateIn: v } : x)))} />
                </div>
              )}
            </div>
          </div>
        ))}
        {apply.labs && txp.length > 0 && <div style={{ padding: '6px 0 6px 34px' }}><FoundTxReview picks={txp} onChange={setTxp} existing={a?.transfusions} /></div>}
        {rec.merged.interconsultas && <div className="row"><div className="grow"><div className="small"><b>Interconsultas</b> <span className="muted">(ficam no texto da evolução importada)</span></div><div className="muted small pre">{rec.merged.interconsultas.slice(0, 400)}</div></div></div>}
        {imgs.length > 0 && check('imaging', `Exames complementares (${imgs.length}) → aba Imagem, um a um com a data do exame`)}
        {apply.imaging && imgs.map((e, i) => {
          const set = (patch: Partial<typeof e>) => setImgs(imgs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
          return (
            <div key={i} className="row" style={{ alignItems: 'flex-start', paddingLeft: 34 }}>
              <input type="checkbox" checked={e.include} onChange={(ev) => set({ include: ev.target.checked })} style={{ width: 18, height: 18, marginTop: 2 }} aria-label={`Importar ${e.label}`} />
              <div className="grow" style={{ minWidth: 0 }}>
                <b className="small">{e.label}</b>{e.dup ? <span className="tag" style={{ marginLeft: 6 }}>já cadastrado{e.dup.date ? ` (${fmtBR(e.dup.date)})` : ''}: não duplica</span> : e.date ? <span className="tag green" style={{ marginLeft: 6 }}>novo · {fmtBR(e.date)}</span> : null}
                {e.include && <AskDate value={e.dateIn} evoDate={e.evoDate ?? (rec.blocks.length === 1 ? refDate || undefined : undefined)} label={`Data de ${e.label}`} onChange={(v) => set({ dateIn: v })} />}
                <div className="small muted" style={{ maxHeight: 60, overflow: 'auto' }}>{e.text.slice(0, 220)}{e.text.length > 220 ? '…' : ''}</div>
              </div>
            </div>
          );
        })}
      </div>
      <AbbrevPanel text={rec.text} onTeach={(abbr) => setTeach({ abbr, meaning: '', cat: 'geral' })} />
      <button className="btn block" onClick={() => setShowRaw(!showRaw)}>{showRaw ? 'Ocultar' : 'Ver'} texto reconhecido</button>
      {showRaw && <OcrReview text={rec.text} lowConf={ocr.lowConf} fixes={ocr.ocrFixes} />}
      <div className="spacer" />
      {teach && (
        <Sheet title={`Ensinar a sigla ${teach.abbr}`} onClose={() => setTeach(null)} right={<button className="navbtn bold" disabled={!teach.meaning.trim()} onClick={() => { store.updateSettings({ medAbbrev: [...(store.settings.medAbbrev ?? []).filter((x) => x.abbr.toUpperCase() !== teach.abbr), { abbr: teach.abbr, meaning: teach.meaning.trim(), cat: teach.cat }] }); toast(`${teach.abbr} = ${teach.meaning.trim()}`); setTeach(null); }}>Salvar</button>}>
          <Field label="Significado"><input className="input" autoFocus value={teach.meaning} onChange={(e) => setTeach({ ...teach, meaning: e.target.value })} placeholder="ex.: hidroclorotiazida" /></Field>
          <Field label="Tipo" hint="Antibiótico e exame de imagem passam a ser reconhecidos na leitura (aba ATB / aba Imagem).">
            <select className="select" value={teach.cat} onChange={(e) => setTeach({ ...teach, cat: e.target.value as AbbrevCat })}>
              {(Object.keys(ABBREV_CAT_LABEL) as AbbrevCat[]).map((c) => <option key={c} value={c}>{ABBREV_CAT_LABEL[c]}</option>)}
            </select>
          </Field>
          <button className="btn block" onClick={() => { store.updateSettings({ abbrevIgnore: [...new Set([...(store.settings.abbrevIgnore ?? []), teach.abbr])] }); setTeach(null); }}>Não é sigla: ignorar sempre</button>
        </Sheet>
      )}
      <button className="btn primary block" onClick={() => void confirm()}><Icon name="check" size={18} /> Confirmar importação</button>
    </div>
  );
}

/** Siglas do documento: as conhecidas com o significado e as desconhecidas para ensinar. */
function AbbrevPanel({ text, onTeach }: { text: string; onTeach: (abbr: string) => void }) {
  const store = useStore();
  const [open, setOpen] = useState(false);
  const custom = store.settings.medAbbrev ?? [];
  const g = glossary(custom);
  const isLab = (w: string) => LAB_DEFS.some((d) => d.code === w || d.patterns.some((re) => re.test(w)));
  const unknown = unknownAbbrevs(text, custom, store.settings.abbrevIgnore ?? []).filter((w) => !isLab(w));
  const tokens = [...new Set(text.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^A-Z0-9]+/))];
  const known = tokens.map((t) => g.get(t)).filter((x): x is NonNullable<typeof x> => !!x);
  if (!unknown.length && !known.length) return null;
  return (
    <div className="card" style={{ marginTop: 8 }}>
      {unknown.length > 0 && (
        <>
          <div className="bold small">Siglas que o Ronda ainda não conhece</div>
          <div className="tiny muted" style={{ margin: '2px 0 6px' }}>Toque para ensinar o significado; vale para as próximas leituras de toda a equipe.</div>
          <div className="chips" style={{ flexWrap: 'wrap' }}>{unknown.map((w) => <button key={w} className="chip" onClick={() => onTeach(w)}>{w}</button>)}</div>
        </>
      )}
      {known.length > 0 && (
        <>
          <button className="row small" style={{ padding: '6px 0', width: '100%' }} onClick={() => setOpen(!open)}><div className="grow" style={{ textAlign: 'left' }}><b>Siglas reconhecidas ({known.length})</b></div><Icon name={open ? 'chevD' : 'chevR'} size={14} /></button>
          {open && <div className="small">{known.map((k) => <div key={k.abbr}><b>{k.abbr}</b> – {k.meaning}{k.custom ? <span className="tag" style={{ marginLeft: 4 }}>equipe</span> : null}</div>)}</div>}
        </>
      )}
    </div>
  );
}

/** Resumo do que mudou em relação à evolução anterior: só o novo entra; o repetido é ignorado. */
function CompareCard({ a, rec, prev, refDate, evoText, labGroups, imgs, fields }: { a: import('../../core/types').Admission; rec: ParsedRecord; prev: { rec: ParsedRecord; at: string } | null; refDate: string; evoText: string; labGroups: LabGroup[]; imgs: ImgRow[]; fields: string[] }) {
  const before = (d: string) => !refDate || d < refDate;
  const lastEvo = [...a.evolutions].filter((e) => before(e.date)).sort((x, y) => (x.at < y.at ? -1 : 1)).pop();
  const prevEvoText = lastEvo?.sections?.evolucao ?? lastEvo?.text ?? prev?.rec.latest?.sections.evolucao;
  const lastVit = [...a.vitals].filter((v) => before(v.date)).sort((x, y) => (x.date < y.date ? -1 : 1)).pop();
  const lastExam = [...a.physicalExams].filter((e) => before(e.date)).sort((x, y) => (x.date < y.date ? -1 : 1)).pop();
  const lastConduct = [...a.conducts].filter((c) => before(c.date)).sort((x, y) => (x.at < y.at ? -1 : 1)).pop();
  const prevDate = lastEvo?.date ?? prev?.rec.latest?.date;
  if (!prevDate && !prev) return null;
  const evo = lineDiff(prevEvoText, evoText);
  const vit = vitalsChanges(lastVit, rec.vitals);
  const ef = lineDiff(lastExam?.outros ?? prev?.rec.latest?.sections.exameFisico, rec.latest?.sections.exameFisico);
  const cd = lineDiff(lastConduct?.text ?? prev?.rec.latest?.sections.condutas, rec.latest?.sections.condutas);
  const labNew = new Map<string, number>(), labOld = new Map<string, number>();
  for (const g of labGroups) for (const [d, n] of g.byDate) {
    const k = Math.min(n, g.known[d] ?? 0);
    if (n - k) labNew.set(d, (labNew.get(d) ?? 0) + n - k);
    if (k) labOld.set(d, (labOld.get(d) ?? 0) + k);
  }
  for (const d of labNew.keys()) labOld.delete(d);
  const span = (ds: string[]) => (ds.length > 1 ? `${fmtBR(ds[0]).slice(0, 5)} a ${fmtBR(ds[ds.length - 1]).slice(0, 5)}` : ds.length ? fmtBR(ds[0]).slice(0, 5) : '');
  const imgNew = imgs.filter((e) => !e.dup), imgOld = imgs.filter((e) => e.dup);
  const row = (label: string, body: React.ReactNode) => <div style={{ padding: '5px 0', borderTop: '0.5px solid var(--sep)' }}><b>{label}:</b> {body}</div>;
  const plus = (xs: string[], max = 6) => <>{xs.slice(0, max).map((l, i) => <div key={i} style={{ color: 'var(--green)' }}>+ {l}</div>)}{xs.length > max && <div className="tiny faint">… e mais {xs.length - max}</div>}</>;
  return (
    <div className="card" style={{ borderLeft: '3px solid var(--accent)' }} aria-label="Comparação com a evolução anterior">
      <h3 style={{ margin: 0 }}><Icon name="history" size={15} /> Comparado com a evolução anterior{prevDate ? ` (${fmtBR(prevDate)})` : ''}</h3>
      <div className="tiny muted" style={{ margin: '2px 0 4px' }}>Só o que é novo ou mudou entra no prontuário; o que se repete é ignorado (não duplica).</div>
      <div className="small">
        {row('Evolução', evoText.trim() ? (evo.added.length ? <>{evo.added.length} linha(s) nova(s){plus(evo.added)}</> : <span className="muted">igual à anterior (salva mesmo assim como a evolução de {refDate ? fmtBR(refDate).slice(0, 5) : 'hoje'})</span>) : <span className="muted">sem seção EVOLUÇÃO</span>)}
        {row('SSVV', rec.vitals ? (vit.length ? <span style={{ color: 'var(--accent)' }}>{vit.join(' · ')}</span> : <span className="muted">iguais aos anteriores</span>) : <span className="muted">não informados nesta evolução</span>)}
        {rec.latest?.sections.exameFisico && row('Exame físico', ef.added.length ? <>{ef.added.length} linha(s) diferente(s){plus(ef.added, 4)}</> : <span className="muted">igual ao anterior</span>)}
        {row('Exames laboratoriais', <>{labNew.size ? <span style={{ color: 'var(--green)', fontWeight: 600 }}>novos: {[...labNew].sort().map(([d, n]) => `${fmtBR(d).slice(0, 5)} (${n})`).join(', ')}</span> : <span className="muted">nenhum novo</span>}{labOld.size > 0 && <span className="muted"> · {span([...labOld.keys()].sort())} já no Ronda (ignorados)</span>}</>)}
        {row('Imagem', <>{imgNew.length ? <span style={{ color: 'var(--green)', fontWeight: 600 }}>novo(s): {imgNew.map((e) => `${e.label}${e.date ? ` ${fmtBR(e.date).slice(0, 5)}` : ''}`).join(', ')}</span> : <span className="muted">nenhum novo</span>}{imgOld.length > 0 && <span className="muted"> · já cadastrado(s): {imgOld.map((e) => `${e.label}${e.dup?.date ? ` ${fmtBR(e.dup.date).slice(0, 5)}` : ''}`).join(', ')}</span>}</>)}
        {rec.latest?.sections.condutas && row('Conduta', cd.added.length ? <>{plus(cd.added, 4)}</> : <span className="muted">igual à anterior</span>)}
        {fields.length > 0 && row('Campos com alterações', fields.join(', '))}
      </div>
    </div>
  );
}

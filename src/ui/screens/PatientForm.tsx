import { useState } from 'react';
import type { Sex } from '../../core/types';
import { useApp, useStore } from '../ctx';
import { AutoText, Field, NavBar, Toggle } from '../components/ui';
import { Icon } from '../components/Icon';
import { BED_LETTERS, bedDisplay, bedHasOwnLetter, bedLabel, identifyBed, splitBedKey } from '../../core/beds';
import { ageFromBirth, fmtBR, nameKey, todayISO } from '../../core/util';

export function PatientForm({ id }: { id?: string }) {
  const store = useStore();
  const { pop, replace, ask, push, toast } = useApp();
  const a = id ? store.admissions.get(id) : undefined;
  const p = a ? store.patientOf(a) : undefined;
  const [f, setF] = useState(() => ({
    name: p?.name ?? '', birthDate: p?.birthDate ?? '', age: p?.age?.toString() ?? '', sex: (p?.sex ?? '') as Sex, prontuario: p?.prontuario ?? '',
    atendimento: a?.atendimento ?? '', bed: a?.bedKey ? bedDisplay(a.bedKey) : a?.bedRaw ?? '', bedKey: a?.bedKey ?? '', admitDate: a?.admitDate ?? '',
    diagnosisMain: a?.clinical.diagnosisMain ?? '', diagnosesSecondary: a?.clinical.diagnosesSecondary ?? '', comorbidities: a?.clinical.comorbidities ?? '',
    meds: a?.clinical.meds ?? '', allergies: a?.clinical.allergies ?? '', surgicalHistory: a?.clinical.surgicalHistory ?? '', hpma: a?.clinical.hpma ?? '',
    expectedDischarge: a?.expectedDischarge ?? '', awaitingSurgery: a?.awaitingSurgery ?? false,
  }));
  const set = (k: keyof typeof f, v: unknown) => setF({ ...f, [k]: v });
  /** Idade calculada pela data de nascimento (hoje). */
  const dnAge = ageFromBirth(f.birthDate, todayISO());
  const sectors = store.settings.sectors;
  const match = f.bed ? identifyBed(f.bed, sectors) : undefined;
  const bedKey = f.bedKey && bedDisplay(f.bedKey) === f.bed ? f.bedKey : match?.key;
  const bedParts = bedKey ? splitBedKey(bedKey) : undefined;
  const setLetter = (l?: string) => { if (bedParts) setF({ ...f, bed: l ? `${bedParts.bed} ${l}` : bedParts.bed, bedKey: '' }); };

  const save = async () => {
    if (!f.name.trim()) { toast('Informe o nome do paciente'); return; }
    let admitDate = f.admitDate;
    if (!admitDate) {
      const v = await ask('Data de internação não informada', [
        { label: `Internado hoje (${fmtBR(todayISO())})`, value: 'today' },
        { label: 'Salvar sem data (DIH não será calculado)', value: 'none' },
      ], 'O Ronda não presume datas clínicas. Confirme:');
      if (!v) return;
      if (v === 'today') admitDate = todayISO();
    }
    if (!a) {
      // Prevenção de duplicidade
      const dup = store.activeAdmissions().find((x) => (f.atendimento && x.atendimento === f.atendimento) || nameKey(store.patientOf(x).name) === nameKey(f.name));
      if (dup) {
        const v = await ask('Possível duplicidade', [
          { label: 'Abrir paciente existente', value: 'open' },
          { label: 'Cadastrar mesmo assim (homônimo)', value: 'new', danger: true },
        ], `${store.patientOf(dup).name} já está internado em ${bedLabel(dup.bedKey, sectors, dup.bedRaw)}.`);
        if (!v) return;
        if (v === 'open') { replace({ r: 'patient', id: dup.id }); return; }
      }
      // Readmissão do mesmo paciente arquivado
      const prevPatient = [...store.patients.values()].find((x) => (f.prontuario && x.prontuario === f.prontuario));
      const clinical = { diagnosisMain: f.diagnosisMain, diagnosesSecondary: f.diagnosesSecondary, comorbidities: f.comorbidities, meds: f.meds, allergies: f.allergies, surgicalHistory: f.surgicalHistory, hpma: f.hpma };
      const admFields = { atendimento: f.atendimento || undefined, bedKey, bedRaw: bedKey ? undefined : f.bed || undefined, admitDate: admitDate || undefined, expectedDischarge: f.expectedDischarge || undefined, awaitingSurgery: f.awaitingSurgery };
      let created;
      if (prevPatient && !store.admissionsOfPatient(prevPatient.id).some((x) => x.status === 'active')) {
        created = store.readmit(prevPatient.id, admFields);
        store.updateAdmission(created.id, (x) => { x.clinical = { ...x.clinical, ...Object.fromEntries(Object.entries(clinical).filter(([, v]) => v)) }; });
        toast('Nova internação vinculada ao paciente já cadastrado');
      } else {
        created = store.createPatientAdmission({ name: f.name, birthDate: f.birthDate || undefined, age: dnAge ?? (f.age ? +f.age : undefined), sex: f.sex, prontuario: f.prontuario || undefined }, { ...admFields, clinical });
      }
      replace({ r: 'patient', id: created.id });
      return;
    }
    const canId = store.can('patientEdit');
    if (canId) store.updatePatient(a.patientId, { name: f.name.trim(), birthDate: f.birthDate || undefined, age: dnAge ?? (f.age ? +f.age : undefined), sex: f.sex, prontuario: f.prontuario || undefined });
    if (store.can('bedChange') && (bedKey !== a.bedKey || (!bedKey && f.bed !== (a.bedRaw ?? '')))) store.moveBed(a.id, bedKey, bedKey ? undefined : f.bed || undefined);
    store.updateAdmission(a.id, (x) => {
      if (canId) x.atendimento = f.atendimento || undefined;
      x.admitDate = admitDate || undefined;
      x.expectedDischarge = f.expectedDischarge || undefined;
      x.awaitingSurgery = f.awaitingSurgery;
      x.clinical = { ...x.clinical, diagnosisMain: f.diagnosisMain, diagnosesSecondary: f.diagnosesSecondary, comorbidities: f.comorbidities, meds: f.meds, allergies: f.allergies, surgicalHistory: f.surgicalHistory, hpma: f.hpma };
    }, 'Cadastro editado');
    toast('Salvo');
    pop();
  };

  return (
    <div className="screen with-nav">
      <NavBar title={a ? 'Editar paciente' : 'Novo paciente'} back="Cancelar" right={<button className="navbtn bold" onClick={() => void save()}>Salvar</button>} />
      {!a && (
        <div className="flex wrap" style={{ gap: 6, marginBottom: 12 }}>
          <button className="btn sm" onClick={() => replace({ r: 'importRecord' })}><Icon name="camera" size={16} /> Preencher por foto, PDF ou texto do MeV</button>
          <button className="btn sm" onClick={() => push({ r: 'importList' })}><Icon name="list" size={16} /> Importar lista</button>
        </div>
      )}
      <fieldset className="card" disabled={!!a && !store.can('patientEdit')} style={{ border: 0, minWidth: 0 }}>
        <h3>Identificação{a && !store.can('patientEdit') && <span className="small muted"> · sem permissão para alterar</span>}</h3>
        <Field label="Nome completo"><input className="input" value={f.name} onChange={(e) => set('name', e.target.value)} autoFocus={!a} autoComplete="off" /></Field>
        <div className="grid2">
          <Field label="Data de nascimento" hint={f.birthDate && dnAge === undefined ? <span style={{ color: 'var(--red)' }}>Data inválida (no futuro ou incompleta)</span> : undefined}>
            <input type="date" className="input" max={todayISO()} value={f.birthDate} onChange={(e) => { const v = e.target.value; const n = ageFromBirth(v, todayISO()); setF({ ...f, birthDate: v, age: n !== undefined ? String(n) : v ? f.age : f.age }); }} aria-label="Data de nascimento" />
          </Field>
          <Field label={dnAge !== undefined ? 'Idade (pela DN)' : 'Idade (se sem DN)'} hint={dnAge !== undefined ? 'Automática; muda no aniversário' : undefined}>
            <input className="input" inputMode="numeric" value={dnAge !== undefined ? String(dnAge) : f.age} readOnly={dnAge !== undefined} style={dnAge !== undefined ? { background: 'var(--fill-2)' } : undefined} onChange={(e) => set('age', e.target.value.replace(/\D/g, ''))} aria-label="Idade" />
          </Field>
        </div>
        <Field label="Sexo">
          <div className="flex">
            {([['M', 'Masculino'], ['F', 'Feminino'], ['', 'Não informado']] as [Sex, string][]).map(([v, l]) => <button key={l} className={`chip ${f.sex === v ? 'on' : ''}`} onClick={() => set('sex', v)}>{l}</button>)}
          </div>
        </Field>
        <div className="grid2">
          <Field label="Prontuário"><input className="input" inputMode="numeric" value={f.prontuario} onChange={(e) => set('prontuario', e.target.value)} /></Field>
          <Field label="Atendimento"><input className="input" inputMode="numeric" value={f.atendimento} onChange={(e) => set('atendimento', e.target.value)} /></Field>
        </div>
      </fieldset>
      <div className="card">
        <h3>Internação</h3>
        <fieldset disabled={!!a && !store.can('bedChange')} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <Field label="Leito" hint={a && !store.can('bedChange') ? 'Sem permissão para mudar o leito' : f.bed ? (bedKey ? `✓ ${bedLabel(bedKey, sectors)}` : 'Leito não reconhecido: irá para classificação manual') : 'Ex.: 514 A, Maca 3, 1310, 2323'}>
          <input className="input" value={f.bed} onChange={(e) => setF({ ...f, bed: e.target.value, bedKey: '' })} list="beds-list" autoComplete="off" />
          <datalist id="beds-list">{sectors.flatMap((s) => s.beds.map((b) => <option key={s.id + b} value={b}>{s.name}</option>))}</datalist>
        </Field>
        {bedParts && !bedHasOwnLetter(bedParts.bed) && <LetterChips value={bedParts.letter} onChange={setLetter} />}
        </fieldset>
        <div className="grid2">
          <Field label="Data de internação"><input type="date" className="input" value={f.admitDate} onChange={(e) => set('admitDate', e.target.value)} /></Field>
          <Field label="Previsão de alta"><input type="date" className="input" value={f.expectedDischarge} onChange={(e) => set('expectedDischarge', e.target.value)} /></Field>
        </div>
        <div className="switch-row"><span>Aguardando procedimento cirúrgico</span><Toggle label="Aguardando cirurgia" checked={f.awaitingSurgery} onChange={(v) => set('awaitingSurgery', v)} /></div>
      </div>
      <div className="card">
        <h3>Dados clínicos</h3>
        <Field label="Hipótese diagnóstica principal"><input className="input" value={f.diagnosisMain} onChange={(e) => set('diagnosisMain', e.target.value)} /></Field>
        <Field label="Outros diagnósticos"><AutoText value={f.diagnosesSecondary} onChange={(v) => set('diagnosesSecondary', v)} minRows={1} /></Field>
        <Field label="Comorbidades / antecedentes"><AutoText value={f.comorbidities} onChange={(v) => set('comorbidities', v)} minRows={1} /></Field>
        <Field label="Medicações de uso contínuo"><AutoText value={f.meds} onChange={(v) => set('meds', v)} minRows={1} /></Field>
        <Field label="Alergias"><input className="input" value={f.allergies} onChange={(e) => set('allergies', e.target.value)} /></Field>
        <Field label="Antecedentes cirúrgicos"><AutoText value={f.surgicalHistory} onChange={(v) => set('surgicalHistory', v)} minRows={1} /></Field>
        <Field label="História da moléstia atual"><AutoText value={f.hpma} onChange={(v) => set('hpma', v)} minRows={3} /></Field>
      </div>
      <p className="tiny faint">Campos não informados permanecem vazios. Nenhum dado é presumido.</p>
    </div>
  );
}

/** Subdivisão opcional do leito (A–E). */
export function LetterChips({ value, onChange, label = true }: { value?: string; onChange: (l?: string) => void; label?: boolean }) {
  return (
    <div className="chips" style={{ margin: label ? '-4px 0 10px' : 0, flexWrap: 'wrap' }} aria-label="Letra do leito">
      {label && <span className="tiny muted" style={{ alignSelf: 'center', marginRight: 4 }}>Letra do leito:</span>}
      <button type="button" className={`chip ${!value ? 'on' : ''}`} onClick={() => onChange(undefined)}>Sem</button>
      {BED_LETTERS.map((l) => <button key={l} type="button" className={`chip ${value === l ? 'on' : ''}`} onClick={() => onChange(l)}>{l}</button>)}
    </div>
  );
}

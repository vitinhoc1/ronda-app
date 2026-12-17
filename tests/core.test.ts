import { describe, expect, it } from 'vitest';
import { DEFAULT_SECTORS, identifyBed, sortAdmissions, bedConflicts, bedKeyOf } from '../src/core/beds';
import { dihDay, poDay, poLabel, daysBetween, parseBRDate, ageFrom } from '../src/core/util';
import { cycleTask, newTask, nextState, moveItem, suggestTasksFromConduct } from '../src/core/tasks';
import { parsePatientList, reconcile } from '../src/core/patientList';
import { parseRecord, parseVitals, parseProcedures, splitSections } from '../src/core/prontuario';
import { summarizeImaging } from '../src/core/imaging';
import { procedureLines, buildEvolution, buildHandoff } from '../src/core/evolution';
import type { Admission, Patient } from '../src/core/types';

const S = DEFAULT_SECTORS;
const adm = (id: string, bedKey?: string, extra: Partial<Admission> = {}): Admission => ({
  id, patientId: 'p' + id, bedKey, status: 'active', clinical: {}, procedures: [], antibiotics: [], devices: [], conducts: [],
  evolutions: [], physicalExams: [], vitals: [], tasks: [], bedHistory: [], postOp: [], visitedDates: [], events: [],
  createdAt: '', updatedAt: '', ...extra,
});

describe('identificação de setor e leito', () => {
  it.each([
    ['514 A', 'SE|514 A'], ['514-a', 'SE|514 A'], ['Leito 514E', 'SE|514 E'],
    ['Maca 03', 'SU|Maca 3'], ['MACA 18', 'SU|Maca 18'], ['SU M7', 'SU|Maca 7'],
    ['1310', 'E1|1310'], ['LT 2323', 'E2|2323'], ['2028', 'B2|2028'], ['CT 117', 'CT|117'], ['208', 'CT|208'],
  ])('%s → %s', (raw, key) => {
    expect(identifyBed(raw, S)?.key).toBe(key);
  });
  it('não reconhece leito inexistente', () => {
    expect(identifyBed('9999', S)).toBeUndefined();
    expect(identifyBed('514', S)).toBeUndefined();
    expect(identifyBed('Maca 19', S)).toBeUndefined();
  });
  it('setor novo configurado é reconhecido', () => {
    const custom = [...S, { id: 'UTI', name: 'UTI', beds: ['U1', 'U2'] }];
    expect(identifyBed('UTI U2', custom)?.key).toBe('UTI|U2');
  });
});

describe('ordenação pela sequência física', () => {
  it('respeita a sequência personalizada e não a numérica', () => {
    const list = [adm('a', 'E1|1327'), adm('b', 'E1|1310'), adm('c', 'E1|1322'), adm('d', 'E1|1323'), adm('e', 'SE|514 C'), adm('f', 'CT|100'), adm('g', 'CT|117'), adm('h', 'SU|Maca 10'), adm('i', 'SU|Maca 2'), adm('j', undefined)];
    const order = sortAdmissions(list, S).map((a) => a.bedKey ?? 'manual');
    expect(order).toEqual(['SE|514 C', 'SU|Maca 2', 'SU|Maca 10', 'E1|1310', 'E1|1323', 'E1|1322', 'E1|1327', 'CT|117', 'CT|100', 'manual']);
  });
  it('B2 segue 2028 → 2029 → 2026 ... → 2018', () => {
    const beds = S.find((s) => s.id === 'B2')!.beds;
    const shuffled = [...beds].reverse().map((b, i) => adm(String(i), bedKeyOf('B2', b)));
    expect(sortAdmissions(shuffled, S).map((a) => a.bedKey!.split('|')[1])).toEqual(beds);
  });
  it('ordem alterada manualmente é respeitada', () => {
    const custom = S.map((s) => (s.id === 'E2' ? { ...s, beds: ['2314', '2323'] } : s));
    expect(sortAdmissions([adm('a', 'E2|2323'), adm('b', 'E2|2314')], custom).map((a) => a.id)).toEqual(['b', 'a']);
  });
  it('detecta conflito de ocupação', () => {
    expect([...bedConflicts([adm('a', 'E1|1310'), adm('b', 'E1|1310'), adm('c', 'E1|1312')]).keys()]).toEqual(['E1|1310']);
  });
});

describe('datas clínicas', () => {
  it('pós-operatório: dia da cirurgia = D0', () => {
    expect(poLabel(poDay('2026-12-14', '2026-12-14'))).toBe('D0 PO');
    expect(poLabel(poDay('2026-12-14', '2026-12-15'))).toBe('1º PO');
    expect(poLabel(poDay('2026-12-14', '2026-12-17'))).toBe('3º PO');
    expect(poDay('2026-12-20', '2026-12-17')).toBeUndefined();
  });
  it('dias de internação (configurável)', () => {
    expect(dihDay('2026-12-10', '2026-12-17', 1)).toBe(8);
    expect(dihDay('2026-12-10', '2026-12-17', 0)).toBe(7);
    expect(dihDay(undefined, '2026-12-17')).toBeUndefined();
  });
  it('atravessa mudança de ano e horário de verão', () => {
    expect(daysBetween('2026-12-30', '2027-01-02')).toBe(3);
    expect(daysBetween('2026-10-31', '2026-11-02')).toBe(2);
  });
  it('datas BR', () => {
    expect(parseBRDate('15/12/2026')).toBe('2026-12-15');
    expect(parseBRDate('5/1/26')).toBe('2026-01-05');
    expect(parseBRDate('31/02/2026')).toBeUndefined();
    expect(ageFrom('1960-12-18', '2026-12-17')).toBe(65);
  });
});

describe('pendências com três estados', () => {
  it('ciclo pendente → solicitado → concluído → pendente', () => {
    expect([nextState('pending'), nextState('requested'), nextState('done')]).toEqual(['requested', 'done', 'pending']);
    let t = newTask('Solicitar hemograma e PCR', 'normal', 't0');
    t = cycleTask(t, 't1');
    expect(t).toMatchObject({ state: 'requested', requestedAt: 't1' });
    t = cycleTask(t, 't2');
    expect(t).toMatchObject({ state: 'done', requestedAt: 't1', doneAt: 't2' });
    t = cycleTask(t, 't3');
    expect(t.state).toBe('pending');
    expect(t.doneAt).toBeUndefined();
    expect(t.requestedAt).toBeUndefined();
  });
  it('reordena', () => {
    expect(moveItem([1, 2, 3, 4], 0, 2)).toEqual([2, 3, 1, 4]);
  });
  it('sugere pendências da conduta', () => {
    expect(suggestTasksFromConduct('- Solicitar TC de abdome\n- Manter ATB\n- Paciente estável')).toEqual(['Solicitar TC de abdome', 'Manter ATB']);
  });
});

describe('importação da lista de pacientes', () => {
  const OCR = `LISTA DE PACIENTES INTERNADOS - CIRURGIA GERAL
514 A  JOÃO DA SILVA SANTOS  65 anos  Atend: 1234567  Int: 10/12/2026
Maca 3  MARIA APARECIDA SOUZA  48a  Atend 1234568  14/12/2026
1310 PEDRO HENRIQUE LIMA 72 anos 1234569
9999 ANA BEATRIZ COSTA 30 anos 1234570`;
  it('extrai nome, leito, setor, idade, atendimento e data', () => {
    const rows = parsePatientList(OCR, S);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({ name: 'João da Silva Santos', age: 65, atendimento: '1234567', admitDate: '2026-12-10' });
    expect(rows[0].bed?.key).toBe('SE|514 A');
    expect(rows[1].bed?.key).toBe('SU|Maca 3');
    expect(rows[2].bed?.key).toBe('E1|1310');
    expect(rows[3].bed).toBeUndefined();
  });
  it('concilia: novos, transferência, mesmo leito, sem duplicar e sem excluir', () => {
    const rows = parsePatientList(OCR, S);
    const patients = new Map<string, Patient>([
      ['pX', { id: 'pX', name: 'João da Silva Santos', age: 65, sex: 'M', createdAt: '', updatedAt: '' }],
      ['pY', { id: 'pY', name: 'Pedro Henrique Lima', sex: 'M', createdAt: '', updatedAt: '' }],
      ['pZ', { id: 'pZ', name: 'Carlos Ausente', sex: 'M', createdAt: '', updatedAt: '' }],
    ]);
    const active = [
      adm('X', 'SU|Maca 1', { patientId: 'pX', atendimento: '1234567' }),
      adm('Y', 'E1|1310', { patientId: 'pY' }),
      adm('Z', 'B2|2028', { patientId: 'pZ' }),
    ];
    const r = reconcile(rows, active, patients);
    expect(r.items.map((i) => i.kind)).toEqual(['transfer', 'new', 'same', 'unclassified']);
    expect(r.items[0]).toMatchObject({ admissionId: 'X', fromBedKey: 'SU|Maca 1' });
    expect(r.missing).toEqual(['Z']);
  });
  it('homônimo com atendimento diferente vira possível duplicidade', () => {
    const rows = parsePatientList('1312 JOSE CARLOS PEREIRA 50 anos Atend: 7777777', S);
    const patients = new Map<string, Patient>([['p1', { id: 'p1', name: 'José Carlos Pereira', age: 80, sex: 'M', createdAt: '', updatedAt: '' }]]);
    const r = reconcile(rows, [adm('1', 'E1|1312', { patientId: 'p1', atendimento: '1111111' })], patients);
    expect(r.items[0].kind).toBe('possible_duplicate');
  });
  it('sinaliza leito ocupado por outro paciente', () => {
    const rows = parsePatientList('1312 RENATO FICTICIO TESTE 40 anos', S);
    const patients = new Map<string, Patient>([['p1', { id: 'p1', name: 'Outro Paciente', sex: '', createdAt: '', updatedAt: '' }]]);
    const r = reconcile(rows, [adm('1', 'E1|1312', { patientId: 'p1' })], patients);
    expect(r.items[0].kind).toBe('new');
    expect(r.items[0].bedConflictWith).toBe('1');
  });
});

describe('prontuário MeV', () => {
  const MEV = `PACIENTE: MARIA FICTICIA DOS SANTOS   IDADE: 58 ANOS   SEXO: FEMININO
ATENDIMENTO: 555123   PRONTUÁRIO: 99887
EVOLUÇÃO MÉDICA - 14/12/2026 08:10
HD: COLECISTITE AGUDA LITIÁSICA
AP: HAS, DM2
MUC: LOSARTANA 50MG 12/12H
ALERGIAS: DIPIRONA
HPMA: DOR EM HIPOCÔNDRIO DIREITO HÁ 3 DIAS, FEBRE.
DIH: 12/12/2026
EF: DOLOROSA À PALPAÇÃO DE HCD, MURPHY POSITIVO
CONDUTA: PROGRAMAR CVL
EVOLUÇÃO MÉDICA - 16/12/2026 07:55
HD: COLECISTITE AGUDA LITIÁSICA
PROCEDIMENTOS: COLECISTECTOMIA VIDEOLAPAROSCÓPICA (15/12/2026)
ATB: CEFTRIAXONA (12/12/2026)
SSVV: PA 120x80 FC 88 FR 16 TAX 36,4 SAT 97% HGT 132
EF: BEG, ABDOME FLÁCIDO, FO SEM SINAIS FLOGÍSTICOS
CONDUTA: PROGREDIR DIETA; ALTA AMANHÃ SE BOA ACEITAÇÃO`;

  it('identifica evoluções por data e usa a mais recente', () => {
    const r = parseRecord(MEV);
    const dated = r.blocks.filter((b) => b.date);
    expect(dated.map((b) => b.date)).toEqual(['2026-12-14', '2026-12-16']);
    expect(r.latest?.date).toBe('2026-12-16');
    expect(r.merged.condutas).toBe('PROGREDIR DIETA; ALTA AMANHÃ SE BOA ACEITAÇÃO');
    expect(r.merged.exameFisico).toContain('FO SEM SINAIS');
  });
  it('preserva antecedentes e HPMA da admissão', () => {
    const r = parseRecord(MEV);
    expect(r.merged.ap).toBe('HAS, DM2');
    expect(r.merged.hpma).toContain('HIPOCÔNDRIO');
    expect(r.merged.alergias).toBe('DIPIRONA');
    expect(r.admitDate).toBe('2026-12-12');
  });
  it('identificação', () => {
    const r = parseRecord(MEV);
    expect(r.identification).toMatchObject({ name: 'MARIA FICTICIA DOS SANTOS', age: 58, sex: 'F', atendimento: '555123', prontuario: '99887' });
  });
  it('sinais vitais', () => {
    expect(parseVitals('PA 120x80 FC 88 FR 16 TAX 36,4 SAT 97% HGT 132')).toEqual({ pas: '120', pad: '80', pam: '93', fc: '88', fr: '16', temp: '36,4', sat: '97', glic: '132' });
  });
  it('procedimentos com data', () => {
    expect(parseProcedures('COLECISTECTOMIA VIDEOLAPAROSCÓPICA (14/12/2026)\nDRENAGEM DE COLEÇÃO ABDOMINAL (16/12/2026) - 1º PO')).toEqual([
      { name: 'COLECISTECTOMIA VIDEOLAPAROSCÓPICA', date: '2026-12-14' },
      { name: 'DRENAGEM DE COLEÇÃO ABDOMINAL', date: '2026-12-16' },
    ]);
  });
  it('não inventa seções ausentes', () => {
    const s = splitSections('HD: APENDICITE\nCONDUTA: CIRURGIA');
    expect(Object.keys(s).sort()).toEqual(['condutas', 'hd']);
  });
});

describe('laudo de imagem', () => {
  const LAUDO = `TOMOGRAFIA COMPUTADORIZADA DE ABDOME E PELVE COM CONTRASTE
Data do exame: 15/12/2026
TÉCNICA: Aquisição helicoidal com contraste iodado.
RELATÓRIO:
Fígado de dimensões normais.
Vesícula biliar não caracterizada (status pós-colecistectomia).
Coleção líquida no leito da vesícula medindo 5,2 x 3,1 cm, com realce periférico.
Não há pneumoperitônio.
Ausência de líquido livre na cavidade.
Alças intestinais de calibre preservado.
Rins tópicos.
IMPRESSÃO:
Coleção no leito cirúrgico, podendo corresponder a abscesso.
Dr. Radiologista CRM 00000`;
  it('resume só achados alterados + conclusão, sem inventar', () => {
    const s = summarizeImaging(LAUDO);
    expect(s.title).toBe('TC DE ABDOME E PELVE');
    expect(s.date).toBe('2026-12-15');
    expect(s.summary).toContain('COLEÇÃO LÍQUIDA NO LEITO DA VESÍCULA MEDINDO 5,2 X 3,1 CM');
    expect(s.summary).toContain('STATUS PÓS-COLECISTECTOMIA');
    // normais e negativos ficam fora do resumo (continuam no laudo completo)
    expect(s.summary).not.toContain('PNEUMOPERITÔNIO');
    expect(s.summary).not.toContain('FÍGADO DE DIMENSÕES NORMAIS');
    expect(s.summary).not.toContain('CALIBRE PRESERVADO');
    expect(s.summary).not.toContain('RINS TÓPICOS');
    expect(s.sentences.filter((x) => x.cls === 'negativo').length).toBe(2);
    expect(s.summary).toContain('CONCLUSÃO: COLEÇÃO NO LEITO CIRÚRGICO, PODENDO CORRESPONDER A ABSCESSO');
    expect(s.summary).not.toContain('CRM');
    expect(s.summary).not.toContain('CONTRASTE IODADO');
    expect(s.certainty).toBe('PODENDO CORRESPONDER');
  });
});

describe('evolução', () => {
  const patient: Patient = { id: 'p', name: 'Paciente Teste', age: 50, sex: 'F', createdAt: '', updatedAt: '' };
  const a = adm('a', 'E1|1310', {
    admitDate: '2026-12-12',
    procedures: [
      { id: 'x', name: 'Colecistectomia videolaparoscópica', date: '2026-12-14', status: 'realizado', showInEvolution: true, history: [] },
      { id: 'y', name: 'Drenagem de coleção abdominal', date: '2026-12-16', status: 'realizado', showInEvolution: true, history: [] },
    ],
    physicalExams: [{ date: '2026-12-15', at: '2026-12-15T08:00:00Z', abdome: 'DOLOROSO' }],
  });
  it('PO calculado individualmente por procedimento', () => {
    expect(procedureLines(a, '2026-12-17')).toEqual([
      '- COLECISTECTOMIA VIDEOLAPAROSCÓPICA (14/12/2026) – 3º PO',
      '- DRENAGEM DE COLEÇÃO ABDOMINAL (16/12/2026) – 1º PO',
    ]);
  });
  it('não reutiliza exame físico antigo nem inventa sinais vitais', () => {
    const t = buildEvolution({ patient, admission: a, labs: [], imaging: [], sectors: S, dihAs: 1 }, { date: '2026-12-17', evolucao: '', exameFisico: '', condutas: '', labDates: [], imagingIds: [], procedureIds: ['x', 'y'], includeTasks: true });
    expect(t).toContain('EXAME FÍSICO:\n\n');
    expect(t).not.toContain('DOLOROSO');
    expect(t).toContain('SINAIS VITAIS:\n\n');
    expect(t).toContain('6º DIH');
  });
  it('passagem de plantão', () => {
    const h = buildHandoff([{ patient, admission: { ...a, clinical: { diagnosisMain: 'Colecistite' } }, labs: [], imaging: [], sectors: S, dihAs: 1 }], '2026-12-17');
    expect(h).toContain('E1 · 1310 – PACIENTE TESTE, 50 ANOS');
    expect(h).toContain('PROCEDIMENTO: DRENAGEM DE COLEÇÃO ABDOMINAL (16/12/2026) – 1º PO');
  });
});

import { safeLink } from '../src/core/util';
describe('link de exame de imagem', () => {
  it('aceita http(s), completa https e bloqueia esquemas perigosos', () => {
    expect(safeLink('https://pacs.hospital.br/viewer?study=123')).toBe('https://pacs.hospital.br/viewer?study=123');
    expect(safeLink('pacs.hospital.br/estudo/9')).toBe('https://pacs.hospital.br/estudo/9');
    expect(safeLink('http://10.0.0.5/visualizar')).toBe('http://10.0.0.5/visualizar');
    expect(safeLink('javascript:alert(1)')).toBeUndefined();
    expect(safeLink('data:text/html,oi')).toBeUndefined();
    expect(safeLink('texto qualquer')).toBeUndefined();
    expect(safeLink('  ')).toBeUndefined();
  });
});

describe('resumo de imagem: cabeçalho fora do resumo', () => {
  it('não mistura título e data do laudo com o primeiro achado', () => {
    const r = summarizeImaging('TOMOGRAFIA COMPUTADORIZADA DE ABDOME E PELVE\nData do exame: 16/12/2026\nRELATÓRIO: Alça de delgado herniada através de defeito na parede abdominal, com sinais de sofrimento. Não há pneumoperitônio.\nIMPRESSÃO: Hérnia incisional encarcerada com sinais de sofrimento de alça.');
    expect(r.date).toBe('2026-12-16');
    expect(r.summary).not.toMatch(/DATA DO EXAME|^TOMOGRAFIA/);
    expect(r.summary).toMatch(/^AL[CÇ]A DE DELGADO HERNIADA/);
    expect(r.summary).toMatch(/CONCLUS[AÃ]O: H[EÉ]RNIA INCISIONAL ENCARCERADA/);
  });
});

import { classifySentence } from '../src/core/imaging';
describe('classificação de frases do laudo', () => {
  it.each([
    ['Fígado de dimensões normais, contornos regulares e textura homogênea', 'normal'],
    ['Vesícula biliar normodistendida, com paredes finas e conteúdo anecoico', 'normal'],
    ['Vesícula biliar distendida, com paredes espessadas e cálculos no interior, sem dilatação de vias biliares', 'alterado'],
    ['Pâncreas sem alterações', 'negativo'],
    ['Pequena quantidade de líquido livre na pelve', 'alterado'],
    ['Ausência de pneumoperitônio', 'negativo'],
    ['Vias biliares intra e extra-hepáticas não dilatadas', 'negativo'],
    ['Vesícula biliar não caracterizada (status pós-colecistectomia)', 'alterado'],
    ['Não se pode excluir apendicite incipiente', 'alterado'],
    ['Moderada distensão de alças de delgado com níveis hidroaéreos', 'alterado'],
    ['Bases pulmonares livres', 'normal'],
  ])('%s → %s', (frase, cls) => { expect(classifySentence(frase)).toBe(cls); });
});

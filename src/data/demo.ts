// Dados 100% FICTÍCIOS para o ambiente de demonstração.
import type { Store } from './store';
import { addDays, todayISO } from '../core/util';
import { parseLabText } from '../core/labs/parse';
import { summarizeImaging } from '../core/imaging';
import { uid } from '../core/util';

export function seedDemo(store: Store, today = todayISO()) {
  const d = (n: number) => addDays(today, n);
  const br = (iso: string) => iso.split('-').reverse().join('/');

  const add = (name: string, age: number, sex: 'M' | 'F', bedKey: string, admit: number, extra: (admId: string) => void, clinical: Record<string, string> = {}) => {
    const a = store.createPatientAdmission({ name, age, sex, prontuario: String(100000 + Math.floor(Math.random() * 899999)) }, {
      bedKey, admitDate: d(admit), atendimento: String(9000000 + Math.floor(Math.random() * 999999)), clinical,
    });
    extra(a.id);
    return a.id;
  };

  const labs = (admId: string, text: string) => {
    const r = parseLabText(text);
    store.addLabs(admId, r.results.filter((x) => x.collectedDate) as never, 'demo');
  };

  add('Ana Exemplo Ficticia', 67, 'F', 'SE|514 A', -1, (id) => {
    store.updateAdmission(id, (a) => {
      a.awaitingSurgery = true;
      a.procedures.push({ id: uid('pr_'), name: 'Laparotomia exploradora', date: d(0), status: 'programado', showInEvolution: true, history: [] });
      const sng = { id: uid('dv_'), kind: 'SNG', site: 'aberta em frasco', insertedAt: d(-1) };
      a.devices.push(sng);
      a.outputs = [{ id: uid('out_'), deviceId: sng.id, date: d(-1), ml: 450, aspecto: 'Bilioso', at: new Date().toISOString() }];
      a.conducts.push({ id: uid('c_'), text: 'Jejum. SNG aberta. Hidratação venosa. Programar laparotomia exploradora.', at: new Date().toISOString(), date: d(0) });
    });
    store.addTask(id, 'Termo de consentimento cirúrgico', 'alta');
    const tc = store.addTask(id, 'Solicitar TC de abdome com contraste');
    if (tc) store.cycleTask(id, tc.id);
    store.updateAdmission(id, (a) => { a.statusMarks = [{ flag: 'labs', date: d(0), at: new Date().toISOString() }]; });
    store.addTask(id, 'Reservar hemoconcentrado', 'alta');
    labs(id, `Data da coleta: ${br(d(-1))} 05:40\nHemoglobina 13,1\nLeucócitos 15.800\nBastonetes 8 %\nSegmentados 80 %\nLinfócitos 9 %\nPlaquetas 310.000\nCreatinina 1,40\nUreia 68\nPotássio 3,3\nSódio 134\nPCR 9,8\nLactato 2,9\nData da coleta: ${br(d(0))} 05:30\nHemoglobina 12,4\nLeucócitos 17.200\nBastonetes 11 %\nSegmentados 79 %\nLinfócitos 7 %\nPlaquetas 298.000\nCreatinina 1,62\nUreia 81\nPotássio 3,1\nSódio 133\nPCR 14,2\nLactato 3,4`);
  }, { diagnosisMain: 'Obstrução intestinal – a esclarecer', comorbidities: 'HAS, DM2', meds: 'Losartana 50 mg 12/12h; metformina 850 mg 12/12h', allergies: 'Nega', hpma: 'Dor abdominal em cólica há 3 dias, parada de eliminação de flatos e fezes há 2 dias, vômitos.' });

  add('Bruno Teste Simulado', 42, 'M', 'SU|Maca 3', -2, (id) => {
    store.updateAdmission(id, (a) => {
      a.antibiotics.push({ id: uid('ab_'), drug: 'Ceftriaxona 2 g/dia', start: d(-2), plannedDays: 7, active: true });
      a.antibiotics.push({ id: uid('ab_'), drug: 'Metronidazol 500 mg 8/8h', start: d(-2), plannedDays: 7, active: true });
      a.procedures.push({ id: uid('pr_'), name: 'Apendicectomia videolaparoscópica', date: d(-1), time: '22:30', status: 'realizado', showInEvolution: true, findings: 'Apêndice necrosado com perfuração em ponta, secreção purulenta em FID.', history: [] });
      const dr = { id: uid('dv_'), kind: 'Dreno tubular', site: 'FID', insertedAt: d(-1) };
      a.devices.push(dr);
      const now = new Date().toISOString();
      a.outputs = [
        { id: uid('out_'), deviceId: dr.id, date: d(-1), ml: 110, aspecto: 'Serossanguinolento', at: now },
        { id: uid('out_'), deviceId: dr.id, date: d(0), ml: 60, aspecto: 'Seroso', at: now },
      ];
      a.expectedDischarge = d(2);
      a.postOp.push({ id: uid('po_'), date: d(0), dieta: 'Líquida', aceitacao: 'Boa', flatos: 'Sim', evacuacao: 'Não', diurese: 'Presente', diureseMl: 1400, dor: 'Controlada', deambulacao: 'Sim', drenos: [] });
      a.postOp.push({ id: uid('po_'), date: d(-1), dieta: 'Zero', drenos: [], diureseMl: 900 });
    });
    store.addTask(id, 'Progredir dieta conforme aceitação');
    const t = store.addTask(id, 'Avaliar débito do dreno');
    if (t) store.cycleTask(id, t.id);
    labs(id, `Coleta: ${br(d(-2))}\nHemoglobina 14,2\nLeucócitos 18.900\nPCR 12,1\nCreatinina 0,9\nColeta: ${br(d(0))}\nHemoglobina 12,9\nLeucócitos 11.400\nPCR 18,6\nCreatinina 0,8\nPotássio 3,9\nSódio 139`);
  }, { diagnosisMain: 'Apendicite aguda complicada (perfurada)', comorbidities: 'Nega comorbidades', allergies: 'Nega', hpma: 'Dor periumbilical migrando para FID há 48 h, febre e anorexia.' });

  add('Carla Modelo Demonstracao', 58, 'F', 'E1|1323', -5, (id) => {
    store.updateAdmission(id, (a) => {
      a.procedures.push({ id: uid('pr_'), name: 'Colecistectomia videolaparoscópica', date: d(-3), status: 'realizado', showInEvolution: true, history: [] });
      a.procedures.push({ id: uid('pr_'), name: 'Drenagem percutânea de coleção abdominal', date: d(-1), status: 'realizado', showInEvolution: true, history: [] });
      a.antibiotics.push({ id: uid('ab_'), drug: 'Piperacilina-tazobactam', start: d(-1), plannedDays: 10, active: true });
      a.devices.push({ id: uid('dv_'), kind: 'Dreno pigtail', site: 'loja vesicular', insertedAt: d(-1) });
      a.events.push({ id: uid('ev_'), date: d(-1), label: 'Início pip-tazo' });
    });
    store.addTask(id, 'Conferir resultado de cultura da secreção');
    store.addTask(id, 'Solicitar hemograma e PCR');
    labs(id, `Coleta: ${br(d(-4))}\nHemoglobina 12,8\nLeucócitos 9.800\nBilirrubina total 1,10\nBilirrubina direta 0,40\nPCR 3,2\nColeta: ${br(d(-2))}\nHemoglobina 11,9\nLeucócitos 16.300\nBilirrubina total 1,80\nBilirrubina direta 1,10\nPCR 21,7\nColeta: ${br(d(0))}\nHemoglobina 10,6\nHematócrito 32,6\nLeucócitos 6.500\nNeutrófilos 81,8 %\nLinfócitos 10,2 %\nPlaquetas 193.000\nBilirrubina total 1,20\nBilirrubina direta 1,00\nBilirrubina indireta 0,20\nCreatinina 1,00\nTFG 74,22\nPCR 15,40\nPotássio 4,0\nSódio 146\nTP 14,10\nRNI 1,07\nTTPA 39,3\nUreia 56`);
    const laudo = `TOMOGRAFIA COMPUTADORIZADA DE ABDOME E PELVE COM CONTRASTE\nData do exame: ${br(d(-2))}\nTÉCNICA: Aquisição helicoidal.\nRELATÓRIO:\nStatus pós-colecistectomia.\nColeção líquida no leito da vesícula medindo 5,2 x 3,1 cm, com realce periférico e finas bolhas gasosas.\nNão há pneumoperitônio.\nAusência de líquido livre.\nVias biliares sem dilatação.\nIMPRESSÃO:\nColeção no leito cirúrgico, podendo corresponder a abscesso.`;
    const s = summarizeImaging(laudo);
    const doc = store.addDoc({ admissionId: id, kind: 'imagem', origin: 'texto', text: laudo });
    store.addImaging({ admissionId: id, kind: s.kind, title: s.title, date: s.date, summary: s.summary, conclusion: s.conclusion, fullText: laudo, sourceDocId: doc.id, reviewed: true });
  }, { diagnosisMain: 'Colecistite aguda litiásica', complications: 'Coleção em leito vesicular no PO', comorbidities: 'HAS', meds: 'Anlodipino 5 mg/dia', allergies: 'Dipirona', hpma: 'Dor em hipocôndrio direito há 3 dias, febre e vômitos.' });

  add('Diego Paciente Ficticio', 35, 'M', 'E2|2320', -3, (id) => {
    store.updateAdmission(id, (a) => { a.expectedDischarge = d(0); });
    const t = store.addTask(id, 'Programar alta hospitalar');
    if (t) store.cycleTask(id, t.id);
    labs(id, `Coleta: ${br(d(-1))}\nHemoglobina 14,8\nLeucócitos 8.100\nAmilase 92\nLipase 70\nPCR 4,1`);
  }, { diagnosisMain: 'Pancreatite aguda leve biliar', comorbidities: 'Nega', allergies: 'Nega' });

  add('Elisa Caso Simulado', 74, 'F', 'B2|2026', -8, (id) => {
    store.updateAdmission(id, (a) => {
      a.procedures.push({ id: uid('pr_'), name: 'Gastrectomia subtotal com reconstrução em Y de Roux', date: d(-6), status: 'realizado', showInEvolution: true, history: [] });
      a.devices.push({ id: uid('dv_'), kind: 'SNE', insertedAt: d(-6) });
      const svd = { id: uid('dv_'), kind: 'SVD', insertedAt: d(-6) };
      a.devices.push(svd);
      const now = new Date().toISOString();
      const diu = [900, 1250, 1600, 1450, 1800, 2100];
      const bh = [1800, 1200, 650, 300, -200, -450];
      diu.forEach((v, i) => a.postOp.push({ id: uid('po_'), date: d(-5 + i), drenos: [], diurese: 'Presente', diureseMl: v, balancoHidrico: bh[i] }));
      a.outputs = diu.map((v, i) => ({ id: uid('out_'), deviceId: svd.id, date: d(-5 + i), ml: v, aspecto: 'Citrino', at: now }));
    });
    labs(id, [[-6, '11,8', '9.800', '4,2'], [-5, '10,9', '14.600', '18,5'], [-4, '10,1', '16.900', '24,3'], [-3, '9,6', '15.100', '19,8'], [-2, '9,3', '12.700', '14,1'], [-1, '9,1', '11.300', '9,6']]
      .map(([dd, hb, leu, pcr]) => `Coleta: ${br(d(dd as number))}\nHemoglobina ${hb}\nLeucócitos ${leu}\nPCR ${pcr}`).join('\n'));
    store.addTask(id, 'Retirar sonda vesical');
    const ic = store.addTask(id, 'Solicitar avaliação da Cirurgia Vascular', 'alta');
    if (ic) store.cycleTask(id, ic.id);
    store.updateAdmission(id, (a) => { a.statusMarks = [{ flag: 'cross', date: d(-2), at: new Date().toISOString() }, { flag: 'transfusao', date: d(0), at: new Date().toISOString() }]; });
    labs(id, `Coleta: ${br(d(0))}\nHemoglobina 8,9\nLeucócitos 10.200\nPCR 7,2\nPlaquetas 140.000\nAlbumina 2,6\nCA 19-9 54\nCEA 7,9\nPotássio 3,4\nMagnésio 1,4\nSódio 137`);
  }, { diagnosisMain: 'Adenocarcinoma gástrico', comorbidities: 'ICC, FA', meds: 'Varfarina (suspensa), carvedilol', allergies: 'Nega' });

  add('Fabio Exemplo Teste', 51, 'M', 'CT|117', 0, (id) => {
    store.updateAdmission(id, (a) => { a.awaitingSurgery = true; });
    store.addTask(id, 'Conferir resultado de tomografia');
  }, { diagnosisMain: 'Hérnia incisional encarcerada' });

  // Leito não reconhecido (vai para classificação manual)
  const unk = store.createPatientAdmission({ name: 'Gabriela Leito Desconhecido', age: 29, sex: 'F' }, { bedRaw: 'Corredor 2', admitDate: d(0) });
  store.addTask(unk.id, 'Definir leito');
  store.log('Dados de demonstração carregados', 'Todos os pacientes são fictícios');
}

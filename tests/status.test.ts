import { describe, expect, it } from 'vitest';
import type { Admission, Prescription } from '../src/core/types';
import { flagFromText, statusIcons, statusOf, toggleMark } from '../src/core/status';

const adm = (): Admission => ({
  id: 'a1', patientId: 'p1', status: 'active', admitDate: '2026-12-14', clinical: {}, procedures: [], antibiotics: [], conducts: [],
  evolutions: [], physicalExams: [], vitals: [], tasks: [], bedHistory: [], postOp: [], visitedDates: [], events: [], devices: [],
} as unknown as Admission);
const task = (text: string, state: 'pending' | 'requested' | 'done') => ({ id: text, text, state, priority: 'normal', createdAt: '' } as Admission['tasks'][number]);

describe('símbolos de status', () => {
  it.each([
    ['Solicitar hemograma e PCR', 'labs'],
    ['Colher eletrólitos', 'labs'],
    ['TC de abdome com contraste', 'imagem'],
    ['USG de vias biliares', 'imagem'],
    ['Solicitar EDA', 'endoscopia'],
    ['Agendar colonoscopia', 'endoscopia'],
    ['Solicitar avaliação da Cirurgia Vascular', 'interconsulta'],
    ['Parecer da cardiologia', 'interconsulta'],
    ['Transfundir 1 concentrado de hemácias', 'transfusao'],
    ['Avaliar débito do dreno', undefined],
    ['Termo de consentimento cirúrgico', undefined],
  ])('%s → %s', (t, f) => expect(flagFromText(t)).toBe(f));

  it('prescrição do dia e transfusão detectadas pela prescrição', () => {
    const rx = [{ id: 'r', admissionId: 'a1', date: '2026-12-17', importedAt: '', items: [{ id: 'i', text: 'CONCENTRADO DE HEMÁCIAS 1 UNIDADE EV AGORA', name: 'CH', kind: 'horario', category: 'medicamento' }] }] as Prescription[];
    expect(statusIcons(adm(), '2026-12-17', rx)).toBe('💊🩸');
    expect(statusIcons(adm(), '2026-12-16', rx)).toBe('');
  });

  it('pendência em "solicitado" acende o símbolo; pendente não', () => {
    const a = adm();
    a.tasks = [task('Solicitar TC de abdome', 'requested'), task('Solicitar EDA', 'pending'), task('Fazer prescrição', 'requested'), task('Dar alta', 'requested')];
    expect(statusIcons(a, '2026-12-17')).toBe('🩻');
  });

  it('pendência concluída acende o símbolo no dia da conclusão', () => {
    const a = adm();
    const done = (text: string, at: string) => ({ ...task(text, 'done'), doneAt: at });
    a.tasks = [
      done('Fazer prescrição do dia', '2026-12-17T10:00:00'),
      done('Colher hemograma e PCR', '2026-12-17T09:00:00'),
      done('Parecer da cardiologia', '2026-12-17T11:00:00'),
      done('EDA', '2026-12-16T11:00:00'),
      done('Inserir no CROSS', '2026-12-15T08:00:00'),
      done('Previsão de alta amanhã', '2026-12-17T08:00:00'),
    ];
    expect(statusIcons(a, '2026-12-17')).toBe('💊🧪🧑‍🧒©️');
    expect(statusIcons(a, '2026-12-16')).toBe('🔦©️');
    expect(statusIcons(a, '2026-12-14')).toBe('');
    a.tasks.push(done('Heparina em alta dose', '2026-12-17T15:00:00'), done('Ajustar regulação glicêmica', '2026-12-17T15:00:00'));
    expect(statusIcons(a, '2026-12-17')).toBe('💊🧪🧑‍🧒©️');
    a.tasks.push(done('Dar alta hospitalar', '2026-12-17T15:00:00'));
    expect(statusIcons(a, '2026-12-17')).toBe('💊🧪🧑‍🧒❌©️');
  });

  it('marcação manual: diária vale só no dia; CROSS permanece até desmarcar', () => {
    const a = adm();
    toggleMark(a, 'alta', '2026-12-17');
    toggleMark(a, 'cross', '2026-12-15');
    expect(statusIcons(a, '2026-12-17')).toBe('❌©️');
    expect(statusIcons(a, '2026-12-18')).toBe('©️');
    expect(statusIcons(a, '2026-12-14')).toBe('');
    toggleMark(a, 'cross', '2026-12-18');
    expect(statusIcons(a, '2026-12-17')).toBe('❌');
    toggleMark(a, 'alta', '2026-12-17');
    expect(statusOf(a, '2026-12-17')).toEqual([]);
  });

  it('CROSS: variações de escrita, solicitada ou concluída', () => {
    for (const t of ['COLOCAR NO CROSS', 'Colocar no cross', 'Inserir no Cross', 'Crossar paciente', 'Paciente crossado', 'CROS', 'Colocar na regulação', 'Pedir vaga na regulação estadual'])
      expect(flagFromText(t)).toBe('cross');
    expect(flagFromText('Ajustar regulação glicêmica')).toBeUndefined();
    const a = adm();
    a.tasks = [{ ...task('Colocar no CROSS', 'done'), doneAt: '2026-12-16T10:00:00' }];
    expect(statusIcons(a, '2026-12-17')).toBe('©️'); // concluída ontem: continua (CROSS vale até desmarcar)
    expect(statusIcons(a, '2026-12-15')).toBe('');
    a.tasks = [task('Colocar no cross', 'requested')];
    expect(statusIcons(a, '2026-12-17')).toBe('©️');
  });
});

describe('evolução do dia', () => {
  it('✅ vale só no dia marcado; no dia seguinte começa desmarcado', async () => {
    const { toggleMark, statusOf } = await import('../src/core/status');
    const a = { statusMarks: [], tasks: [], status: 'active' } as unknown as import('../src/core/types').Admission;
    toggleMark(a, 'evolucao', '2026-12-18');
    expect(statusOf(a, '2026-12-18').map((s) => s.icon)).toEqual(['✅']);
    expect(statusOf(a, '2026-12-19')).toEqual([]);
    toggleMark(a, 'cross', '2026-12-18');
    expect(statusOf(a, '2026-12-19').map((s) => s.flag)).toEqual(['cross']);
  });
});

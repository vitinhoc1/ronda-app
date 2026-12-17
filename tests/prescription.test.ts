import { describe, expect, it } from 'vitest';
import { comparePrescriptions, parsePrescription, formatPrescription } from '../src/core/prescription';
import type { Prescription } from '../src/core/types';

// Prescrição fictícia no formato típico exportado pelos sistemas hospitalares
const RX1 = `HOSPITAL FICTÍCIO - PRESCRIÇÃO MÉDICA
Paciente: JOSE FICTICIO TESTE   Atendimento: 9100001   Leito: 1310
Nasc.: 01/02/1970
Data: 17/12/2026   Validade: 17/12/2026 12:00 a 18/12/2026 11:59
1 - DIETA ZERO
2 - SORO FISIOLÓGICO 0,9% 500 ML EV 21 ML/H CONTÍNUO
3 - CEFTRIAXONA 1 G EV DE 12/12 H
    Horários: 10 22
4 - METRONIDAZOL 500 MG EV DE 8/8 H 06 14 22
5 - DIPIRONA 1 G EV DE 6/6 H SE DOR OU FEBRE
6 - ONDANSETRONA 4 MG EV DE 8/8 H SE NÁUSEAS OU VÔMITOS
7 - OMEPRAZOL 40 MG EV 1X AO DIA 06
8 - ENOXAPARINA 40 MG SC 1X AO DIA 22
9 - TRAMADOL 100 MG EV DE 8/8 H S/N
10 - INSULINA REGULAR SC CONFORME ESQUEMA SE HGT > 180
11 - GLICEMIA CAPILAR 6/6 H
12 - CABECEIRA ELEVADA 30 GRAUS
13 - SSVV 6/6 H E CUIDADOS GERAIS
Médico: Dr. Fulano Fictício CRM 00000
Página 1 de 1`;

describe('prescrição', () => {
  const r = parsePrescription(RX1);
  const by = (n: string) => r.items.find((i) => i.text.startsWith(n))!;
  it('lê data e itens numerados, juntando continuação e ignorando cabeçalho/rodapé', () => {
    expect(r.date).toBe('2026-12-17');
    expect(r.items).toHaveLength(13);
    expect(by('CEFTRIAXONA').text).toContain('HORÁRIOS: 10 22');
    expect(r.items.some((i) => /CRM|PÁGINA|PACIENTE/.test(i.text))).toBe(false);
  });
  it('classifica horário, se necessário, contínuo e dieta/cuidados', () => {
    expect(by('CEFTRIAXONA').kind).toBe('horario');
    expect(by('CEFTRIAXONA').times).toEqual(['10h', '22h']);
    expect(by('METRONIDAZOL').times).toEqual(['06h', '14h', '22h']);
    expect(by('ENOXAPARINA').kind).toBe('horario');
    expect(by('ENOXAPARINA').route).toBe('SC');
    expect(by('DIPIRONA').kind).toBe('sn');
    expect(by('DIPIRONA').condition).toBe('SE DOR OU FEBRE');
    expect(by('ONDANSETRONA').kind).toBe('sn');
    expect(by('TRAMADOL').kind).toBe('sn');
    expect(by('INSULINA').kind).toBe('sn');
    expect(by('SORO').kind).toBe('continuo');
    expect(by('DIETA').kind).toBe('cuidado');
    expect(by('GLICEMIA').kind).toBe('cuidado');
    expect(by('SSVV').kind).toBe('cuidado');
  });
  it('compara com o dia anterior: novo, alterado, mantido e suspenso', () => {
    const prev: Prescription = { id: 'p1', admissionId: 'a', date: '2026-12-17', importedAt: '', items: r.items };
    const next = parsePrescription(`Data: 18/12/2026
1 - DIETA LÍQUIDA
2 - CEFTRIAXONA 1 G EV DE 12/12 H
    Horários: 10 22
3 - METRONIDAZOL 500 MG EV DE 8/8 H 06 14 22
4 - DIPIRONA 1 G EV DE 6/6 H SE DOR OU FEBRE
5 - OMEPRAZOL 40 MG EV 1X AO DIA 06
6 - ENOXAPARINA 40 MG SC 1X AO DIA 22
7 - TRAMADOL 50 MG EV DE 8/8 H S/N
8 - BROMOPRIDA 10 MG EV DE 8/8 H SE NÁUSEAS`);
    expect(next.date).toBe('2026-12-18');
    const { changes, suspended } = comparePrescriptions(next.items, prev);
    const ch = (n: string) => changes.get(next.items.find((i) => i.text.startsWith(n))!.id);
    expect(ch('CEFTRIAXONA')).toBe('mantido');
    expect(ch('TRAMADOL')).toBe('alterado');
    expect(ch('BROMOPRIDA')).toBe('novo');
    expect(ch('DIETA')).toBe('alterado');
    const susp = suspended.map((s) => s.name);
    expect(susp).toEqual(expect.arrayContaining(['SORO FISIOLOGICO', 'ONDANSETRONA', 'INSULINA REGULAR']));
    expect(susp).not.toContain('CEFTRIAXONA');
  });
  it('texto organizado para copiar', () => {
    const t = formatPrescription({ id: 'x', admissionId: 'a', date: '2026-12-17', importedAt: '', items: r.items });
    expect(t).toMatch(/^PRESCRIÇÃO – 17\/12\/2026\nHORÁRIO:\n- CEFTRIAXONA/);
    expect(t).toContain('SE NECESSÁRIO:\n- DIPIRONA');
  });
});

describe('a critério médico (ACM)', () => {
  it('classifica ACM e "a critério médico" como tipo próprio e mostra no texto copiado', async () => {
    const { parsePrescription, formatPrescription, classifyItem } = await import('../src/core/prescription');
    expect(classifyItem('ONDANSETRONA 4MG EV ACM').kind).toBe('acm');
    expect(classifyItem('FUROSEMIDA 20MG EV A CRITÉRIO MÉDICO').kind).toBe('acm');
    expect(classifyItem('DIPIRONA 1G EV SE DOR').kind).toBe('sn');
    const r = parsePrescription('1. DIETA ZERO\n2. CEFAZOLINA 1G EV 8/8H\n3. MORFINA 2MG EV ACM');
    const t = formatPrescription({ id: 'p', admissionId: 'a', date: '2026-12-17', items: r.items } as never);
    expect(t).toContain('A CRITÉRIO MÉDICO (ACM):\n- MORFINA 2MG EV ACM');
  });
});

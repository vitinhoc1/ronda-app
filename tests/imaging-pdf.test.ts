import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { cleanImagingReport, reportPatientName, splitImagingReports, summarizeImaging } from '../src/core/imaging';

// Texto de laudos em PDF como o app o extrai (páginas com cabeçalho/rodapé repetidos), anonimizado.
const rm = readFileSync(new URL('./fixtures/laudo-rm-colangio.txt', import.meta.url), 'utf8');
const tc = readFileSync(new URL('./fixtures/laudo-tc-abdome.txt', import.meta.url), 'utf8');

describe('laudo de imagem em PDF', () => {
  it('remove cabeçalho, assinatura, CRM, paginação e nota de rodapé de cada página', () => {
    const c = cleanImagingReport(rm);
    expect(c).not.toMatch(/Nome do Pacietne|Médico Solicitante|CRM|pág\.|Radiologista Ficticio|As informações contidas/);
    // o texto do exame continua inteiro, inclusive o que vem depois da quebra de página
    expect(c).toContain('Adrenais sem alterações.');
    expect(c).toContain('Ducto pancreático principal (Wirsung)');
  });

  it('um PDF com dois exames vira dois laudos, com a mesma data', () => {
    const parts = splitImagingReports(rm).map(summarizeImaging);
    expect(parts.map((p) => [p.kind, p.title, p.date])).toEqual([
      ['RM', 'RM DE ABDOME SUPERIOR', '2026-12-16'],
      ['COLANGIO', 'COLANGIORRESSONÂNCIA', '2026-12-16'],
    ]);
    expect(parts[0].conclusion).toMatch(/^1- LESÃO EXPANSIVA HETEROGÊNEA NA CABEÇA PANCREÁTICA.*4- MÍNIMA ASCITE\.$/);
    expect(parts[0].summary).toContain('REALCE HETEROGÊNEO PÓS-CONTRASTE DE SEUS COMPONENTES SÓLIDOS');
    expect(parts[0].summary).toContain('FORMAÇÕES CÍSTICAS COM CONTEÚDO LÍQUIDO');
    expect(parts[1].conclusion).toMatch(/SINAL DO DUPLO DUTO/);
    expect(parts[1].summary).not.toMatch(/ADENOCARCINOMA/);
  });

  it('laudo sem "Relatório:" e com "Achados adicionais": achados e impressão de todas as páginas', () => {
    const parts = splitImagingReports(tc);
    expect(parts).toHaveLength(1);
    const s = summarizeImaging(parts[0]);
    expect([s.kind, s.title, s.date]).toEqual(['TC', 'TC DE ABDOME E PELVE', '2026-12-12']);
    expect(s.summary).toMatch(/^MODERADA A GRANDE QUANTIDADE DE LÍQUIDO LIVRE INTRA-ABDOMINAL ASSOCIADA A FOCOS DE PNEUMOPERITÔNIO/);
    expect(s.summary).toContain('DERRAME PLEURAL BILATERAL DE PEQUENO VOLUME, COM ESPESSURA');
    expect(s.summary).not.toMatch(/REALIZADOS CORTES/);
    expect(s.conclusion).toBe('PNEUMOPERITÔNEO ESPARSO, NOTADAMENTE NO ABDOME SUPERIOR, SEM CLARA DEFINIÇÃO ETIOLÓGICA. MODERADA A GRANDE QUANTIDADE DE LÍQUIDO LIVRE INTRA-ABDOMINAL. PEQUENA HÉRNIA GÁSTRICA HIATAL. DERRAME PLEURAL BILATERAL DE PEQUENO VOLUME.');
  });

  it('nome do paciente do laudo para conferência', () => {
    expect(reportPatientName(tc)).toBe('PACIENTE FICTICIO TRES');
  });

  it('linha que começa com "contraste" não é tratada como seção de técnica', () => {
    const s = summarizeImaging('TC DE ABDOME\nRelatório:\nNódulo hepático com realce heterogêneo pós-\ncontraste de 2 cm.\nLíquido livre na pelve.\nConclusão:\nNódulo hepático.');
    expect(s.summary).toContain('LÍQUIDO LIVRE NA PELVE');
  });
});

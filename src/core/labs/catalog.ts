// Catálogo de exames laboratoriais e abreviações padronizadas.

export interface LabDef {
  code: string;
  label: string; // nome por extenso
  /** Expressões (sem acento, maiúsculas) que identificam o exame no início do nome. */
  patterns: RegExp[];
  unit?: string;
  /** Referência genérica de adulto (usada só quando o laudo não traz). */
  ref?: [number, number];
  /** Limites críticos padrão (configuráveis). */
  critical?: { low?: number; high?: number };
  percent?: boolean; // exame do diferencial (pode vir em % e absoluto)
  /** Multiplicar por 1000 quando a unidade vier em mil/10³. */
  thousands?: boolean;
  decimals?: number;
  chart?: boolean;
}

/** Ordem obrigatória da linha resumida. */
export const STANDARD_ORDER = [
  'HB', 'HT', 'LEUCO', 'BAST', 'SEG', 'LINF', 'PLAQ', 'BT', 'BD', 'BI', 'CA 19-9', 'CEA',
  'CREAT', 'TFG', 'MG', 'PCR', 'K', 'NA', 'TP', 'RNI', 'TTPA', 'URE',
] as const;

const P = (...s: string[]) => s.map((x) => new RegExp('^(?:' + x + ')'));

// A ordem do array importa: padrões mais específicos primeiro.
export const LAB_DEFS: LabDef[] = [
  // Excluídos/ambíguos que não devem cair em HB/LEUCO etc.
  { code: 'HBA1C', label: 'Hemoglobina glicada', patterns: P('HEMOGLOBINA GLICADA', 'HB ?A1C', 'HBA1C', 'A1C'), unit: '%' },
  { code: 'HCM', label: 'HCM', patterns: P('HEMOGLOBINA CORPUSCULAR MEDIA', 'HCM\\b') },
  { code: 'CHCM', label: 'CHCM', patterns: P('CONCENTRACAO DE HEMOGLOBINA CORPUSCULAR', 'CHCM\\b') },
  { code: 'VCM', label: 'VCM', patterns: P('VOLUME CORPUSCULAR MEDIO', 'VCM\\b') },
  { code: 'RDW', label: 'RDW', patterns: P('RDW') },
  { code: 'CLCR', label: 'Clearance de creatinina', patterns: P('CLEARANCE DE CREATININA', 'DEPURACAO DE CREATININA') },
  { code: 'CREAT_U', label: 'Creatinina urinária', patterns: P('CREATININA (URINARIA|NA URINA|URINA)') },
  { code: 'RTTPA', label: 'Relação TTPA', patterns: P('RELACAO (DO )?TTPA', 'RELACAO PACIENTE/? ?NORMAL', 'TTPA? ?RELACAO', 'R TTPA') },
  { code: 'TP_ATIV', label: 'Atividade de protrombina', patterns: P('ATIVIDADE (DE )?PROTROMBINA', 'TP ?ATIVIDADE', 'TAP ?ATIVIDADE', 'ATIVIDADE'), unit: '%' },

  // Padrão principal
  { code: 'HB', label: 'Hemoglobina', patterns: P('HEMOGLOBINA(?! GLICADA)', 'HGB\\b', 'HB\\b'), unit: 'g/dL', ref: [12, 16], critical: { low: 7, high: 20 }, decimals: 1, chart: true },
  { code: 'HT', label: 'Hematócrito', patterns: P('HEMATOCRITO', 'HCT\\b', 'HT\\b'), unit: '%', ref: [36, 48], critical: { low: 21 }, decimals: 1, chart: true },
  { code: 'LEUCO', label: 'Leucócitos', patterns: P('LEUCOCITOS(?! NA URINA)', 'LEUCOGRAMA', 'GLOBULOS BRANCOS', 'WBC\\b', 'LEUCO\\b'), unit: '/mm³', ref: [4000, 11000], critical: { low: 1000, high: 30000 }, thousands: true, chart: true },
  { code: 'GI', label: 'Granulócitos imaturos', patterns: P('GRANULOCITOS IMATUROS', 'IG\\b', 'GRAN(ULOCITOS)? IMAT'), percent: true },
  { code: 'MIELO', label: 'Mielócitos', patterns: P('MIELOCITOS'), percent: true },
  { code: 'METAMIELO', label: 'Metamielócitos', patterns: P('METAMIELOCITOS'), percent: true },
  { code: 'BAST', label: 'Bastonetes', patterns: P('BASTONETES', 'BASTOES', 'BASTONET', 'BAST\\b'), percent: true, ref: [0, 5] },
  { code: 'SEG', label: 'Segmentados', patterns: P('SEGMENTADOS', 'NEUTROFILOS SEGMENTADOS', 'SEG\\b'), percent: true, ref: [40, 70] },
  { code: 'NEUT', label: 'Neutrófilos', patterns: P('NEUTROFILOS(?! SEGMENTADOS)', 'NEUTROFILOS TOTAIS', 'NEUT\\b'), percent: true, ref: [40, 75] },
  { code: 'LINF', label: 'Linfócitos', patterns: P('LINFOCITOS(?! ATIPICOS)', 'LINF\\b'), percent: true, ref: [20, 45] },
  { code: 'MONO', label: 'Monócitos', patterns: P('MONOCITOS', 'MONO\\b'), percent: true, ref: [2, 10] },
  { code: 'EOS', label: 'Eosinófilos', patterns: P('EOSINOFILOS', 'EOS\\b'), percent: true, ref: [1, 5] },
  { code: 'BASO', label: 'Basófilos', patterns: P('BASOFILOS', 'BASO\\b'), percent: true, ref: [0, 2] },
  { code: 'PLAQ', label: 'Plaquetas', patterns: P('PLAQUETAS', 'CONTAGEM DE PLAQUETAS', 'PLT\\b', 'PLAQ\\b', 'PLQ\\b'), unit: '/mm³', ref: [150000, 450000], critical: { low: 20000, high: 1000000 }, thousands: true, chart: true },
  { code: 'BT', label: 'Bilirrubina total', patterns: P('BILIRRUBINA TOTAL', 'BILIRRUBINAS TOTAIS', 'BT\\b'), unit: 'mg/dL', ref: [0.2, 1.2], decimals: 2, chart: true },
  { code: 'BD', label: 'Bilirrubina direta', patterns: P('BILIRRUBINA DIRETA', 'BD\\b'), unit: 'mg/dL', ref: [0, 0.3], decimals: 2, chart: true },
  { code: 'BI', label: 'Bilirrubina indireta', patterns: P('BILIRRUBINA INDIRETA', 'BI\\b'), unit: 'mg/dL', ref: [0.2, 0.9], decimals: 2, chart: true },
  { code: 'CA 19-9', label: 'CA 19-9', patterns: P('CA ?19[- .]?9', 'ANTIGENO CA ?19'), unit: 'U/mL', ref: [0, 37], chart: true },
  { code: 'CEA', label: 'CEA', patterns: P('CEA\\b', 'ANTIGENO CARCINOEMBRIONARIO'), unit: 'ng/mL', ref: [0, 5], chart: true },
  { code: 'TFG', label: 'Taxa de filtração glomerular', patterns: P('TFG', 'TAXA DE FILTRACAO', 'FILTRACAO GLOMERULAR', 'E ?GFR', 'CKD[- ]?EPI', 'RITMO DE FILTRACAO'), unit: 'mL/min/1,73m²', ref: [60, 200], decimals: 2, chart: true },
  { code: 'CREAT', label: 'Creatinina', patterns: P('CREATININA(?! ?(URINARIA|NA URINA|URINA|QUINASE))', 'CREAT\\b', 'CR\\b'), unit: 'mg/dL', ref: [0.6, 1.3], decimals: 2, chart: true },
  { code: 'MG', label: 'Magnésio', patterns: P('MAGNESIO', 'MG\\b(?!/)'), unit: 'mg/dL', ref: [1.6, 2.6], critical: { low: 1, high: 4.9 }, chart: true },
  { code: 'PCR', label: 'Proteína C reativa', patterns: P('PROTEINA C REATIVA', 'PCR\\b', 'PCR ULTRA'), unit: 'mg/dL', ref: [0, 0.5], decimals: 2, chart: true },
  { code: 'K', label: 'Potássio', patterns: P('POTASSIO', 'K\\b', 'K\\+'), unit: 'mEq/L', ref: [3.5, 5.1], critical: { low: 2.5, high: 6.5 }, decimals: 1, chart: true },
  { code: 'NA', label: 'Sódio', patterns: P('SODIO', 'NA\\b', 'NA\\+'), unit: 'mEq/L', ref: [135, 145], critical: { low: 120, high: 160 }, chart: true },
  { code: 'RNI', label: 'RNI', patterns: P('RNI', 'INR', 'RAZAO NORMALIZADA', 'RELACAO NORMATIZADA', 'RAZAO NORMATIZADA'), ref: [0.8, 1.2], critical: { high: 5 }, decimals: 2, chart: true },
  { code: 'TP', label: 'Tempo de protrombina', patterns: P('TEMPO DE PROTROMBINA', 'TAP\\b', 'TP\\b', 'TEMPO (DO )?PACIENTE'), unit: 's', decimals: 2, chart: true },
  { code: 'TTPA', label: 'TTPA', patterns: P('TEMPO DE TROMBOPLASTINA PARCIAL', 'TTPA', 'TTPA?\\b', 'KPTT', 'APTT'), unit: 's', decimals: 1, chart: true },
  { code: 'URE', label: 'Ureia', patterns: P('UREIA', 'URE\\b', 'UR\\b', 'BUN\\b'), unit: 'mg/dL', ref: [15, 45], chart: true },

  // Adicionais relevantes (ao final da linha)
  { code: 'ALB', label: 'Albumina', patterns: P('ALBUMINA'), unit: 'g/dL', ref: [3.5, 5.2], chart: true },
  { code: 'TGO', label: 'TGO / AST', patterns: P('TGO', 'AST\\b', 'ASPARTATO'), unit: 'U/L', ref: [0, 40], chart: true },
  { code: 'TGP', label: 'TGP / ALT', patterns: P('TGP', 'ALT\\b', 'ALANINA'), unit: 'U/L', ref: [0, 41], chart: true },
  { code: 'PTN', label: 'Proteínas totais', patterns: P('PROTEINAS TOTAIS', 'PROTEINA TOTAL', 'PTN\\b'), unit: 'g/dL', ref: [6, 8.3] },
  { code: 'GLOB', label: 'Globulinas', patterns: P('GLOBULINAS?\\b', 'GLOB\\b'), unit: 'g/dL', ref: [2, 3.5] },
  { code: 'FA', label: 'Fosfatase alcalina', patterns: P('FOSFATASE ALCALINA', 'FA\\b', 'FAL\\b'), unit: 'U/L', ref: [40, 129], chart: true },
  { code: 'GGT', label: 'Gama-GT', patterns: P('GAMA ?-?GT', 'GAMA GLUTAMIL', 'GGT'), unit: 'U/L', ref: [8, 61], chart: true },
  { code: 'AMIL', label: 'Amilase', patterns: P('AMILASE', 'AMI\\b', 'AMIL\\b'), unit: 'U/L', ref: [28, 100], chart: true },
  { code: 'LIP', label: 'Lipase', patterns: P('LIPASE'), unit: 'U/L', ref: [13, 60], chart: true },
  { code: 'LACT', label: 'Lactato', patterns: P('LACTATO', 'ACIDO LATICO', 'LACT\\b'), unit: 'mmol/L', ref: [0.5, 2.2], critical: { high: 4 }, chart: true },
  { code: 'GLIC', label: 'Glicose', patterns: P('GLICOSE', 'GLICEMIA'), unit: 'mg/dL', ref: [70, 99], critical: { low: 40, high: 500 }, chart: true },
  { code: 'CAI', label: 'Cálcio iônico', patterns: P('CALCIO IONICO', 'CALCIO IONIZADO', 'CALCIO IONIZAVEL', 'CA IONICO', 'CAI\\b'), unit: 'mmol/L', critical: { low: 0.8, high: 1.6 } },
  { code: 'CA', label: 'Cálcio total', patterns: P('CALCIO'), unit: 'mg/dL', ref: [8.6, 10.3], critical: { low: 6, high: 13 } },
  { code: 'P', label: 'Fósforo', patterns: P('FOSFORO'), unit: 'mg/dL', ref: [2.5, 4.5] },
  { code: 'CL', label: 'Cloro', patterns: P('CLORO', 'CLORETO'), unit: 'mEq/L', ref: [98, 107] },
  { code: 'LDH', label: 'DHL', patterns: P('DESIDROGENASE LATICA', 'LDH', 'DHL'), unit: 'U/L' },
  { code: 'CPK', label: 'CPK', patterns: P('CPK', 'CREATINOQUINASE', 'CREATINA ?QUINASE', 'CK\\b'), unit: 'U/L' },
  { code: 'TROP', label: 'Troponina', patterns: P('TROPONINA'), unit: 'ng/mL' },
  { code: 'PCT', label: 'Procalcitonina', patterns: P('PROCALCITONINA'), unit: 'ng/mL', chart: true },
  { code: 'FIB', label: 'Fibrinogênio', patterns: P('FIBRINOGENIO'), unit: 'mg/dL' },
  { code: 'PH', label: 'pH', patterns: P('PH\\b'), ref: [7.35, 7.45], critical: { low: 7.2, high: 7.6 } },
  { code: 'PCO2', label: 'pCO2', patterns: P('P ?CO2', 'PRESSAO PARCIAL DE CO2'), unit: 'mmHg', ref: [35, 45] },
  { code: 'PO2', label: 'pO2', patterns: P('P ?O2', 'PRESSAO PARCIAL DE O2'), unit: 'mmHg' },
  { code: 'HCO3', label: 'Bicarbonato', patterns: P('HCO3', 'BICARBONATO'), unit: 'mEq/L', ref: [22, 26] },
  { code: 'BE', label: 'Excesso de base', patterns: P('BE\\b', 'EXCESSO DE BASES?', 'BASE EXCESS'), unit: 'mEq/L' },
  { code: 'CO2T', label: 'CO2 total', patterns: P('CO2 ?T(?:OTAL)?\\b', 'CT ?CO2'), unit: 'mmol/L' },
  { code: 'SATO2', label: 'SatO2', patterns: P('SAT ?O2', 'SATURACAO'), unit: '%' },
  { code: 'HEM', label: 'Hemácias', patterns: P('HEMACIAS', 'ERITROCITOS', 'RBC\\b'), unit: 'milhões/mm³' },
];

export const LAB_BY_CODE = new Map(LAB_DEFS.map((d) => [d.code, d]));

/** Códigos ocultados da linha resumida (índices hematimétricos etc.). */
export const HIDDEN_FROM_LINE = new Set(['HCM', 'CHCM', 'VCM', 'RDW', 'HEM', 'CREAT_U', 'CLCR', 'MONO', 'EOS', 'BASO', 'SATO2', 'PO2', 'BE', 'CO2T', 'FIB']);

export function findLabDef(name: string, extra: { pattern: string; code: string }[] = []): LabDef | undefined {
  const n = name
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().replace(/[^A-Z0-9+\-/ .%]/g, ' ').replace(/\s+/g, ' ').trim();
  for (const a of extra) {
    const p = a.pattern.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
    if (p && (n === p || n.startsWith(p + ' '))) {
      return LAB_BY_CODE.get(a.code) ?? { code: a.code.toUpperCase(), label: a.pattern, patterns: [] };
    }
  }
  for (const d of LAB_DEFS) if (d.patterns.some((r) => r.test(n))) return d;
  return undefined;
}

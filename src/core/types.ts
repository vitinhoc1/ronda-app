// Modelo de dados do Ronda. Datas clínicas em 'YYYY-MM-DD' (data local),
// instantes em ISO 8601 completo.

export type ISODate = string; // YYYY-MM-DD
export type ISODateTime = string; // ISO 8601

export interface Sector {
  id: string;
  name: string;
  /** Leitos na sequência física da visita (rótulos de exibição). */
  beds: string[];
}

export type Sex = 'M' | 'F' | '';

export interface Patient {
  id: string;
  name: string;
  birthDate?: ISODate;
  /** Idade informada (quando não há data de nascimento). */
  age?: number;
  sex: Sex;
  prontuario?: string;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export type AdmissionStatus = 'active' | 'discharged' | 'transferred_out' | 'death' | 'left';

export const OUTCOME_LABEL: Record<AdmissionStatus, string> = {
  active: 'Internado',
  discharged: 'Alta',
  transferred_out: 'Transferência externa',
  death: 'Óbito',
  left: 'Saída / evasão',
};

export type TaskState = 'pending' | 'requested' | 'done';
export type Priority = 'alta' | 'normal' | 'baixa';

export interface Task {
  id: string;
  text: string;
  state: TaskState;
  priority: Priority;
  note?: string;
  due?: ISODate;
  /** Prazo com horário ("TC às 14h, cobrar laudo" → 14:00): lembrete no app. */
  dueAt?: ISODateTime;
  /** Quando o lembrete já foi dado (não repete). */
  remindedAt?: ISODateTime;
  createdAt: ISODateTime;
  requestedAt?: ISODateTime;
  doneAt?: ISODateTime;
  /** Excluída (mantida para histórico/auditoria e desfazer). */
  deletedAt?: ISODateTime;
}

export type ProcedureStatus = 'programado' | 'realizado' | 'cancelado' | 'adiado';

export interface Procedure {
  id: string;
  name: string;
  date?: ISODate;
  time?: string; // HH:MM
  team?: string;
  description?: string;
  /** Descrição cirúrgica completa (digitada ou importada de PDF/foto/texto). */
  surgicalDescription?: string;
  surgicalDescriptionAt?: ISODateTime;
  surgicalDescriptionDocId?: string;
  findings?: string;
  complications?: string;
  notes?: string;
  devices?: string;
  status: ProcedureStatus;
  /** Exibir na evolução atual. */
  showInEvolution: boolean;
  /** Logbook: função de cada usuário no procedimento (cada um marca a sua). */
  log?: { user: string; role: import('./logbook').SurgRole; preceptor?: string; at: ISODateTime }[];
  history: { at: ISODateTime; summary: string }[];
}

export interface Antibiotic {
  id: string;
  drug: string;
  start?: ISODate;
  plannedDays?: number;
  end?: ISODate;
  active: boolean;
  notes?: string;
}

export interface Device {
  id: string;
  kind: string; // Dreno, SNG, SNE, SVD, CVC...
  site?: string;
  insertedAt?: ISODate;
  removedAt?: ISODate;
  notes?: string;
}

export interface VitalSigns {
  temp?: string;
  fc?: string;
  fr?: string;
  pas?: string;
  pad?: string;
  pam?: string;
  sat?: string;
  glic?: string;
}

export interface Conduct {
  id: string;
  text: string;
  at: ISODateTime;
  /** Data clínica de referência. */
  date: ISODate;
}

export interface Evolution {
  id: string;
  date: ISODate;
  at: ISODateTime;
  title: string;
  /** Texto completo (como copiado para o MeV). */
  text: string;
  status: 'draft' | 'final';
  source: 'ronda' | 'importado';
  sections?: Partial<Record<EvolutionField, string>>;
}

export type EvolutionField =
  | 'evolucao' | 'sinaisVitais' | 'exameFisico' | 'condutas';

export interface PhysicalExam {
  date: ISODate;
  at: ISODateTime;
  geral?: string;
  neuro?: string;
  cardio?: string;
  resp?: string;
  abdome?: string;
  ferida?: string;
  extremidades?: string;
  outros?: string;
}

export interface BedMove {
  at: ISODateTime;
  from?: string; // chave de leito ("SECTOR|LEITO") ou texto livre
  to: string;
}

/** Registro diário do acompanhamento cirúrgico (pós-operatório). */
export interface PostOpDay {
  id: string;
  date: ISODate;
  dieta?: string;
  aceitacao?: string;
  flatos?: string;
  evacuacao?: string;
  diurese?: string;
  diureseMl?: number;
  /** Período da diurese medida (horas); sem valor = 24 h. */
  diureseHoras?: 12 | 24;
  /** Peso usado no cálculo de mL/kg/h desse dia (kg). */
  pesoKg?: number;
  nauseasVomitos?: string;
  dor?: string;
  ferida?: string;
  deambulacao?: string;
  profilaxiaTEV?: string;
  sng?: string;
  sne?: string;
  svd?: string;
  drenos: { name: string; ml?: number; aspecto?: string }[];
  balancoHidrico?: number;
  notes?: string;
}

export interface ClinicalInfo {
  diagnosisMain?: string;
  diagnosesSecondary?: string;
  complications?: string;
  investigating?: string;
  comorbidities?: string;
  surgicalHistory?: string;
  previousAdmissions?: string;
  meds?: string;
  allergies?: string;
  habits?: string; // tabagismo, etilismo, outros
  familyHistory?: string;
  hpma?: string;
  admissionReason?: string;
}

export interface Admission {
  id: string;
  patientId: string;
  atendimento?: string;
  admitDate?: ISODate;
  /** Peso informado (kg), para diurese em mL/kg/h. Nunca estimado. */
  pesoKg?: number;
  /** Chave "setorId|leito" quando reconhecida. */
  bedKey?: string;
  /** Texto bruto do leito quando não reconhecido. */
  bedRaw?: string;
  status: AdmissionStatus;
  outcomeAt?: ISODateTime;
  outcomeNote?: string;
  clinical: ClinicalInfo;
  procedures: Procedure[];
  antibiotics: Antibiotic[];
  devices: Device[];
  conducts: Conduct[];
  evolutions: Evolution[];
  physicalExams: PhysicalExam[];
  vitals: (VitalSigns & { date: ISODate; at: ISODateTime })[];
  /** Aferições importadas da tabela de sinais vitais do sistema (uma por data/hora); `batch` = cada colagem. */
  vitalSeries?: { at: ISODateTime; v: VitalSigns; batch?: string }[];
  tasks: Task[];
  bedHistory: BedMove[];
  postOp: PostOpDay[];
  /** Débitos diários (24 h) de SNG, SVD e drenos, por dispositivo. */
  outputs?: OutputRecord[];
  /** Símbolos de status marcados pelo médico (✅ 💊 🧪 🩻 🔦 🧑‍🧒 🩸 ❌ ©️). */
  statusMarks?: { flag: StatusFlag; date: ISODate; at: ISODateTime }[];
  expectedDischarge?: ISODate;
  awaitingSurgery?: boolean;
  /** Datas (YYYY-MM-DD) em que o paciente foi visitado. */
  visitedDates: ISODate[];
  /** Marcadores de eventos para curvas (transfusão etc.). */
  events: { id: string; date: ISODate; label: string }[];
  /** Hemotransfusões registradas (marcadas nas curvas de HB/HT, plaquetas e coagulação). */
  transfusions?: Transfusion[];
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

/** Hemocomponente: concentrado de hemácias, de plaquetas, plasma fresco congelado, crioprecipitado. */
export type HemoComponent = 'CH' | 'CP' | 'PFC' | 'CRIO';
export interface Transfusion {
  id: string;
  date: ISODate;
  /** Hora de início (HH:MM), se informada. */
  time?: string;
  component: HemoComponent;
  /** Número de unidades/bolsas (1 CH, 2 CH…). */
  units: number;
  /** Feita antes das coletas do mesmo dia ("PÓS 2 CH: HB 8,4"), quando não há hora. */
  beforeLabs?: boolean;
  /** Escolhido na curva: a transfusão foi entre a coleta deste momento (YYYY-MM-DDTHH:MM) e a seguinte. */
  gapAfter?: string;
  notes?: string;
  at: ISODateTime;
}

export type LabStatus = 'final' | 'parcial' | 'preliminar';

export interface LabResult {
  id: string;
  admissionId: string;
  /** Código canônico (HB, HT, LEUCO...). */
  code: string;
  /** Nome como veio no laudo. */
  name: string;
  /** Valor numérico (null para resultados textuais). */
  value: number | null;
  /** Texto de exibição preservando casas decimais, com vírgula. */
  display: string;
  unit?: string;
  refLow?: number;
  refHigh?: number;
  refText?: string;
  flag?: 'H' | 'L' | 'HH' | 'LL' | 'A' | '';
  critical?: boolean;
  /** Data (e hora) da coleta. */
  collectedDate: ISODate;
  collectedTime?: string;
  /**
   * Coleta, quando há mais de uma no mesmo dia sem horário: número da amostra/pedido do laudo
   * ("74177451") ou a ordem em que apareceu ("2"). Coletas diferentes nunca são juntadas.
   */
  sample?: string;
  releasedAt?: string;
  importedAt: ISODateTime;
  status: LabStatus;
  corrected?: boolean;
  sourceDocId?: string;
  source: 'manual' | 'texto' | 'pdf' | 'imagem' | 'integracao' | 'demo';
}

export type ImagingKind = 'TC' | 'USG' | 'RX' | 'RM' | 'ENDOSCOPIA' | 'COLANGIO' | 'ANATOMOPATOLOGICO' | 'OUTRO';

export interface ImagingReport {
  id: string;
  admissionId: string;
  kind: ImagingKind;
  title: string; // "TC DE ABDOME E PELVE"
  date?: ISODate;
  summary: string; // em maiúsculas
  conclusion?: string;
  fullText: string;
  /** Link para visualizar as imagens (PACS/visualizador institucional). Só http(s). */
  link?: string;
  sourceDocId?: string;
  /** Documento com o PDF original do laudo (SourceDocument.file). */
  pdfDocId?: string;
  importedAt: ISODateTime;
  reviewed: boolean;
}

/** Foto de ferida (cifrada como o resto; sincronizada com a equipe). */
export interface WoundPhoto {
  id: string;
  admissionId: string;
  /** Local da ferida ("FO mediana", "coto MSD"): agrupa a linha do tempo. */
  site: string;
  date: ISODate;
  takenAt: ISODateTime;
  /** JPEG reduzido (data URL), sem metadados (EXIF/GPS) — recodificado no aparelho. */
  image: string;
  w: number;
  h: number;
  note?: string;
  by?: string;
}

export interface SourceDocument {
  id: string;
  admissionId?: string;
  kind: 'lab' | 'imagem' | 'prontuario' | 'lista' | 'prescricao' | 'descricao_cirurgica';
  origin: 'texto' | 'pdf' | 'imagem' | 'integracao';
  fileName?: string;
  text: string;
  /** Arquivo original anexado (PDF do laudo), cifrado e sincronizado como o resto. */
  file?: AttachedFile;
  importedAt: ISODateTime;
}

/** Arquivo anexado: data URL (base64), só PDF, até PDF_MAX_BYTES. */
export interface AttachedFile { name: string; mime: 'application/pdf'; data: string; size: number }

export interface AuditEntry {
  id: string;
  at: ISODateTime;
  action: string;
  detail?: string;
  admissionId?: string;
  /** Usuário que fez a ação (vazio = entrou pelo PIN/Face ID). */
  user?: string;
}

export interface LabIntegrationSettings {
  mode: 'off' | 'demo' | 'fhir';
  fhirBaseUrl?: string;
  identifierSystem?: string;
  /** Token de acesso fornecido pela instituição (guardado cifrado no cofre). */
  fhirToken?: string;
  intervalMin: number;
  lastSyncAt?: ISODateTime;
}

export interface Settings {
  sectors: Sector[];
  dihCountsAdmissionDayAs: 0 | 1;
  autoLockMin: number;
  uppercaseEvolution: boolean;
  abbreviations: { from: string; to: string }[];
  /** Abreviações adicionais de exames: nome livre -> código. */
  labAliases: { pattern: string; code: string }[];
  showAvailableBeds: boolean;
  theme: 'auto' | 'light' | 'dark';
  haptics: boolean;
  retentionDays: number; // 0 = manter
  labIntegration: LabIntegrationSettings;
  collapsedSectors: string[];
  visitSession?: { date: ISODate; startedAt: ISODateTime; currentAdmissionId?: string; paused?: boolean };
  /** Dias para lembrar de reavaliar a retirada de cada tipo de dispositivo (0 = sem aviso). */
  deviceReview?: Partial<Record<import('./devices').DeviceType, number>>;
  /** Logbook de internações já excluídas (retenção): sem identificação do paciente. */
  logArchive?: { user: string; date: ISODate; time?: string; procedure: string; role: import('./logbook').SurgRole; preceptor?: string; age?: number; sex?: string }[];
  /** Abreviações médicas ensinadas pela equipe (somam-se ao glossário embutido). */
  medAbbrev?: { abbr: string; meaning: string; cat: import('./abbrev').AbbrevCat }[];
  /** Siglas marcadas como "ignorar" na conferência das importações. */
  abbrevIgnore?: string[];
  /** Correções de leitura aprendidas das edições na conferência ("ANTICAOGULAÇÃO" → "ANTICOAGULAÇÃO"). */
  ocrFixes?: { from: string; to: string }[];
  /** Correções feitas à mão em textos de OCR ("leu X → era Y") com contagem; as repetidas viram regra. */
  ocrPairs?: { from: string; to: string; n: number; at: string }[];
}

// ---------- Prescrição (importada do sistema do hospital; o Ronda não prescreve) ----------
/** horario: doses em horários fixos · sn: se necessário/condicional · acm: a critério médico · continuo: infusão contínua · cuidado: dieta, cuidados, controles */
export type PrescriptionKind = 'horario' | 'sn' | 'acm' | 'continuo' | 'cuidado';
export type PrescriptionCategory = 'medicamento' | 'dieta' | 'hidratacao' | 'cuidado';

export interface PrescriptionItem {
  id: string;
  /** Texto do item como está na prescrição (maiúsculas). */
  text: string;
  /** Nome usado para comparar com outros dias (ex.: "CEFTRIAXONA"). */
  name: string;
  kind: PrescriptionKind;
  category: PrescriptionCategory;
  route?: string;
  frequency?: string;
  /** Condição do "se necessário" (ex.: "SE DOR OU FEBRE"). */
  condition?: string;
  times?: string[];
  /** Quantidade prescrita (ex.: "1 AMPOLA") — leitura estruturada (MV). */
  dose?: string;
  /** Coluna "Dose Padrão", quando diferente da quantidade. */
  doseStd?: string;
  duration?: string;
  /** Aprazamento (ex.: "18/12: 06h 14h"). */
  schedule?: string[];
  /** Dia de uso marcado na prescrição (ex.: "D2/7"): o MV marca em qualquer medicamento, não só antibiótico. */
  atbDay?: string;
  /** É antibiótico? true = marcado "(ATB)" ou confirmado pelo usuário; false = usuário disse que não; ausente = pelo nome. */
  atb?: boolean;
  /** Diluente / solução acompanhante (ex.: "ÁGUA DESTILADA 10ML"). */
  diluent?: string;
  /** Observação do item (ex.: escala de insulina). */
  obs?: string;
  /** Seção da prescrição (DIETA, SOROTERAPIA, MEDICAMENTOS…). */
  section?: string;
  /** Item digitado à mão no Ronda (não veio de documento enviado). */
  manual?: boolean;
}

export interface Prescription {
  id: string;
  admissionId: string;
  /** Data da prescrição (confirmada pelo médico na importação). */
  date: ISODate;
  items: PrescriptionItem[];
  sourceDocId?: string;
  /** Documentos de prescrições juntadas a esta (complementar do mesmo dia). */
  extraDocIds?: string[];
  importedAt: ISODateTime;
  /** 'censo' = prescrição resumida do censo, provisória: substituída quando chega a prescrição completa (MV). */
  provisional?: 'censo';
}

/** Débito de um dispositivo (SNG, SVD, dreno) em um dia. */
export interface OutputRecord {
  id: string;
  deviceId: string;
  date: ISODate;
  ml?: number;
  /** Período do volume: 12 h; ausente = 24 h. */
  horas?: 12;
  aspecto?: string;
  notes?: string;
  at: ISODateTime;
}

export type StatusFlag = 'evolucao' | 'prescricao' | 'labs' | 'imagem' | 'endoscopia' | 'interconsulta' | 'transfusao' | 'alta' | 'cross';

// Glossário de abreviações médicas (cirurgia geral) usado na leitura de evoluções, censo e prescrições.
// Serve para reconhecer termos (ATB, exames de imagem, dispositivos) e mostrar o significado;
// o texto original nunca é reescrito com o significado.
import { foldSameLength } from './labs/parse';
import { LAB_DEFS } from './labs/catalog';

/** Sigla de exame laboratorial do catálogo (HB, TGO, TTPA…). */
const isLabWord = (w: string) => LAB_DEFS.some((d) => d.code === w || d.patterns.some((re) => re.test(w)));

export type AbbrevCat = 'diag' | 'proc' | 'disp' | 'atb' | 'med' | 'imagem' | 'lab' | 'exame' | 'geral';

export const ABBREV_CAT_LABEL: Record<AbbrevCat, string> = {
  diag: 'Diagnóstico / comorbidade',
  proc: 'Procedimento',
  disp: 'Dispositivo',
  atb: 'Antibiótico / antifúngico',
  med: 'Medicação / solução',
  imagem: 'Exame de imagem / endoscopia',
  lab: 'Exame laboratorial / hemoderivado',
  exame: 'Exame físico / sinais vitais',
  geral: 'Prontuário / geral',
};

export interface Abbrev { abbr: string; meaning: string; cat: AbbrevCat; custom?: boolean }

// SIGLA|significado|categoria (siglas ambíguas trazem os dois sentidos)
const RAW = `
HAS|hipertensão arterial sistêmica|diag
DM|diabetes mellitus|diag
DM2|diabetes mellitus tipo 2|diag
DM1|diabetes mellitus tipo 1|diag
DLP|dislipidemia|diag
ICC|insuficiência cardíaca congestiva|diag
DPOC|doença pulmonar obstrutiva crônica|diag
DRC|doença renal crônica|diag
IRC|insuficiência renal crônica|diag
IRA|insuficiência renal aguda|diag
LRA|lesão renal aguda|diag
AVC|acidente vascular cerebral|diag
AVE|acidente vascular encefálico|diag
IAM|infarto agudo do miocárdio|diag
TEP|tromboembolismo pulmonar|diag
TVP|trombose venosa profunda|diag
FA|fibrilação atrial / fosfatase alcalina|diag
DAC|doença arterial coronariana|diag
DAOP|doença arterial obstrutiva periférica|diag
OAA|oclusão arterial aguda|diag
AAA|aneurisma de aorta abdominal|diag
ITU|infecção do trato urinário|diag
PAC|pneumonia adquirida na comunidade|diag
PAV|pneumonia associada à ventilação mecânica|diag
BCP|broncopneumonia|diag
ISC|infecção de sítio cirúrgico|diag
HDA|hemorragia digestiva alta / história da doença atual|diag
HDB|hemorragia digestiva baixa|diag
DII|doença inflamatória intestinal|diag
RCU|retocolite ulcerativa|diag
DRGE|doença do refluxo gastroesofágico|diag
OIA|obstrução intestinal aguda|diag
GECA|gastroenterocolite aguda|diag
PAB|pancreatite aguda biliar|diag
CHC|carcinoma hepatocelular|diag
CA|câncer / cálcio|diag
TU|tumor|diag
HIV|vírus da imunodeficiência humana|diag
HCV|hepatite C|diag
HBV|hepatite B|diag
TCE|traumatismo cranioencefálico|diag
TRM|traumatismo raquimedular|diag
FAF|ferimento por arma de fogo|diag
FAB|ferimento por arma branca|diag
PAF|projétil de arma de fogo|diag
SIRS|síndrome da resposta inflamatória sistêmica|diag
SDRA|síndrome do desconforto respiratório agudo|diag
CIVD|coagulação intravascular disseminada|diag
LOTE|lúcido e orientado em tempo e espaço|exame
BEG|bom estado geral|exame
REG|regular estado geral|exame
MEG|mau estado geral|exame
MV|murmúrio vesicular|exame
RA|ruídos adventícios|exame
RHA|ruídos hidroaéreos|exame
RCR|ritmo cardíaco regular|exame
BNF|bulhas normofonéticas|exame
DB|descompressão brusca|exame
TEC|tempo de enchimento capilar|exame
FC|frequência cardíaca|exame
FR|frequência respiratória|exame
PA|pressão arterial / pancreatite aguda|exame
PAM|pressão arterial média|exame
SAT|saturação de oxigênio|exame
SPO2|saturação periférica de oxigênio|exame
TAX|temperatura axilar|exame
HGT|hemoglicoteste|exame
DX|dextro (glicemia capilar)|exame
DXT|dextro (glicemia capilar)|exame
GC|glicemia capilar|exame
SSVV|sinais vitais|exame
SV|sinais vitais|exame
BH|balanço hídrico|exame
PVC|pressão venosa central|exame
PIA|pressão intra-abdominal|exame
AA|ar ambiente / apendicite aguda|exame
CN|cateter nasal|exame
MNR|máscara não reinalante|exame
VM|ventilação mecânica|exame
VNI|ventilação não invasiva|exame
IOT|intubação orotraqueal|proc
TOT|tubo orotraqueal|disp
TQT|traqueostomia|disp
SNG|sonda nasogástrica|disp
SOG|sonda orogástrica|disp
SNE|sonda nasoenteral|disp
SVD|sonda vesical de demora|disp
SVA|sonda vesical de alívio|disp
CVC|cateter venoso central|disp
PICC|cateter central de inserção periférica|disp
AVP|acesso venoso periférico|disp
DT|dreno torácico|disp
GTT|gastrostomia|disp
JJT|jejunostomia|disp
BIC|bomba de infusão contínua|disp
LE|laparotomia exploradora|proc
VLP|videolaparoscopia|proc
CVL|colecistectomia videolaparoscópica|proc
EDA|endoscopia digestiva alta|imagem
CPRE|colangiopancreatografia retrógrada endoscópica|imagem
RTU|ressecção transuretral|proc
DPC|drenagem percutânea|proc
PO|pós-operatório|geral
POI|pós-operatório imediato|geral
RX|radiografia|imagem
TC|tomografia computadorizada|imagem
TCAR|tomografia de alta resolução|imagem
USG|ultrassonografia|imagem
US|ultrassonografia|imagem
RM|ressonância magnética|imagem
RNM|ressonância nuclear magnética|imagem
ECO|ecocardiograma|imagem
ECOTT|ecocardiograma transtorácico|imagem
ETE|ecocardiograma transesofágico|imagem
ECG|eletrocardiograma / escala de coma de Glasgow|exame
EAS|exame de urina tipo 1|lab
NIT|nitrito (urina 1)|lab
BAC|bactérias (urina 1)|lab
HMG|hemograma|lab
GASO|gasometria|lab
GASOA|gasometria arterial|lab
GASOV|gasometria venosa|lab
HMC|hemocultura|lab
UROC|urocultura|lab
CH|concentrado de hemácias|lab
PFC|plasma fresco congelado|lab
CRIO|crioprecipitado|lab
CP|concentrado de plaquetas|lab
AP|antecedentes pessoais / anatomopatológico|geral
DPE|doenças prévias (antecedentes pessoais)|geral
MEU|medicações de uso contínuo|geral
MUD|medicações de uso domiciliar|geral
BX|biópsia|proc
DIP|dipirona|med
MORF|morfina|med
BROMO|bromoprida|med
ONDANS|ondansetrona|med
OMEP|omeprazol|med
IBP|inibidor de bomba de prótons|med
ENOXA|enoxaparina|med
HNF|heparina não fracionada|med
HCTZ|hidroclorotiazida|med
AAS|ácido acetilsalicílico|med
SF|soro fisiológico|med
SG|soro glicosado|med
RL|ringer lactato|med
SRL|soro ringer lactato|med
KCL|cloreto de potássio|med
NOR|noradrenalina|med
DVA|droga vasoativa|med
NPT|nutrição parenteral total|med
NAC|N-acetilcisteína|med
IECA|inibidor da enzima conversora de angiotensina|med
BRA|bloqueador do receptor de angiotensina|med
ATB|antibiótico / antibioticoterapia|atb
VANCO|vancomicina|atb
MERO|meropeném|atb
PTZ|piperacilina-tazobactam|atb
TAZOCIN|piperacilina-tazobactam|atb
CEFTRI|ceftriaxona|atb
CEFE|cefepima|atb
CEFAZ|cefazolina|atb
METRO|metronidazol|atb
CIPRO|ciprofloxacino|atb
LEVO|levofloxacino|atb
AMICA|amicacina|atb
GENTA|gentamicina|atb
AMPI|ampicilina|atb
AMOX|amoxicilina|atb
OXA|oxacilina|atb
CLINDA|clindamicina|atb
TEICO|teicoplanina|atb
LINEZO|linezolida|atb
POLI|polimixina B|atb
TIGE|tigeciclina|atb
ERTA|ertapeném|atb
IMIPE|imipeném|atb
AZITRO|azitromicina|atb
CLARITRO|claritromicina|atb
BACTRIM|sulfametoxazol-trimetoprima|atb
SMX|sulfametoxazol|atb
FLUCO|fluconazol|atb
MICA|micafungina|atb
ANFO|anfotericina B|atb
DAPTO|daptomicina|atb
HD|hipótese diagnóstica|geral
HPMA|história pregressa da moléstia atual|geral
HMA|história da moléstia atual|geral
QP|queixa principal|geral
CD|conduta|geral
EF|exame físico|geral
DIH|dia de internação hospitalar|geral
IC|interconsulta|geral
HV|hábitos e vícios|geral
TBG|tabagismo|geral
ETIL|etilismo|geral
MUC|medicações de uso contínuo|geral
ACM|a critério médico|geral
SN|se necessário|geral
SOS|se necessário|geral
VO|via oral|geral
EV|endovenoso|geral
IV|intravenoso|geral
IM|intramuscular|geral
SC|subcutâneo|geral
SL|sublingual|geral
MSD|membro superior direito|geral
MSE|membro superior esquerdo|geral
MID|membro inferior direito|geral
MIE|membro inferior esquerdo|geral
MMII|membros inferiores|geral
MMSS|membros superiores|geral
FID|fossa ilíaca direita|geral
FIE|fossa ilíaca esquerda|geral
HCD|hipocôndrio direito|geral
HCE|hipocôndrio esquerdo|geral
QSD|quadrante superior direito|geral
QSE|quadrante superior esquerdo|geral
QID|quadrante inferior direito|geral
QIE|quadrante inferior esquerdo|geral
UTI|unidade de terapia intensiva|geral
CTI|centro de terapia intensiva|geral
PS|pronto-socorro|geral
CC|centro cirúrgico|geral
RPA|recuperação pós-anestésica|geral
SMU|sala de medicação / urgência|geral
ABD|abdome|geral
OP|operatório (intra-op / pós-op)|geral
PDS|fio de polidioxanona (PDS)|proc
WHEY|suplemento proteico (whey protein)|med
TFG|taxa de filtração glomerular|lab
INTRAOP|intraoperatório|geral
`;

export const BUILTIN_ABBREV: Abbrev[] = RAW.trim().split('\n').map((l) => {
  const [abbr, meaning, cat] = l.split('|');
  return { abbr, meaning, cat: cat as AbbrevCat };
});

const key = (s: string) => foldSameLength(s.toUpperCase()).replace(/[^A-Z0-9]/g, '');

/** Glossário completo: personalizadas do usuário têm prioridade sobre as embutidas. */
export function glossary(custom: Abbrev[] = []): Map<string, Abbrev> {
  const m = new Map<string, Abbrev>();
  for (const a of BUILTIN_ABBREV) if (!m.has(key(a.abbr))) m.set(key(a.abbr), a);
  for (const a of custom) if (a.abbr.trim()) m.set(key(a.abbr), { ...a, custom: true });
  return m;
}

export function lookup(abbr: string, custom: Abbrev[] = []): Abbrev | undefined {
  return glossary(custom).get(key(abbr));
}

/** Siglas de uma categoria (ex.: 'atb'), para reconhecer itens na leitura. */
export function abbrevsOf(cat: AbbrevCat, custom: Abbrev[] = []): string[] {
  return [...glossary(custom).values()].filter((a) => a.cat === cat).map((a) => key(a.abbr)).filter(Boolean);
}

// Palavras curtas comuns que não são siglas
const STOP = new Set(`DE DA DO DAS DOS EM NO NA NOS NAS COM SEM POR PRA PARA AO AOS AS OS UM UMA E OU SE QUE NAO SIM JA MAS MAIS MUITO POUCO BEM MAL DOR DIA DIAS HRS HR HS MIN MG ML MCG UI KG CM MM GR GTS GOTAS CPS CP AMP FR FRS SOL TEL OBS PCT PAC PCTE PROF NEG POS POSITIVO NEGATIVO TODO TODA TRAS PELO PELA PELOS PELAS ATE APOS ANTES DEPOIS HOJE ONTEM AMANHA AGORA ALTA BAIXA BOA BOM SER TER FAZ FEZ VEZ VEZES CADA OUTRO OUTRA NOVO NOVA LADO DIR ESQ DTO ESQDO ANOS ANO MES MESES PROGRAMA SR SRA DR DRA PRN QSP CRM RQE SP RJ MG STA STO SAO HC`.split(/\s+/));

/**
 * Siglas do texto que o app ainda não conhece (nem no glossário, nem nos exames laboratoriais):
 * palavras curtas em maiúsculas com no máximo uma vogal ou com dígitos ("HCTZ", "SSVV", "TTPA").
 */
export function unknownAbbrevs(text: string, custom: Abbrev[] = [], ignore: string[] = [], knownExtra: string[] = []): string[] {
  const g = glossary(custom);
  const ign = new Set([...ignore, ...knownExtra].map(key));
  const counts = new Map<string, number>();
  for (const raw of text.split(/[^\p{L}0-9]+/u)) {
    if (!raw || raw !== raw.toUpperCase()) continue; // só siglas em maiúsculas
    if (/[^A-Z0-9]/.test(raw)) continue; // palavra com acento ("HÁ", "SÓ") não é sigla
    if (/\d/.test(raw)) continue; // "HB5", "CO2T": valores colados pela leitura, não siglas
    const w = foldSameLength(raw.toUpperCase());
    if (isLabWord(w)) continue;
    if (w.length < 2 || w.length > 6 || /^\d+$/.test(w) || !/[A-Z]/.test(w)) continue;
    if (/^\d/.test(w) || /^[A-Z]\d+$/.test(w)) continue; // "10ML", "D10", "T4"
    const vowels = (w.match(/[AEIOU]/g) ?? []).length;
    if (vowels > 1 && !/\d/.test(w)) continue;
    if (STOP.has(w) || g.has(w) || ign.has(w)) continue;
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return [...counts.keys()];
}

// ---------- Correções de leitura (OCR) aprendidas das edições ----------

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/**
 * Palavras que o médico corrigiu na conferência ("ANTICAOGULAÇÃO" → "ANTICOAGULAÇÃO"): mesmo
 * número de palavras na linha, troca de 1–2 letras, palavras de 4+ letras. Nomes não são aprendidos
 * (só campos clínicos chegam aqui).
 */
export function learnFixes(before: string, after: string): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  const bl = before.split('\n');
  const al = after.split('\n');
  if (bl.length !== al.length) return out;
  for (let i = 0; i < bl.length; i++) {
    const bw = bl[i].split(/\s+/).filter(Boolean);
    const aw = al[i].split(/\s+/).filter(Boolean);
    if (bw.length !== aw.length) continue;
    for (let j = 0; j < bw.length; j++) {
      const x = bw[j].replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, '');
      const y = aw[j].replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, '');
      if (!x || !y || x === y || x.length < 4 || y.length < 4) continue;
      if (x.toUpperCase() === y.toUpperCase()) continue;
      const dist = editDistance(x.toUpperCase(), y.toUpperCase());
      if (dist >= 1 && dist <= 2 && !out.some((f) => f.from === x)) out.push({ from: x, to: y });
    }
  }
  return out;
}

/** Aplica as correções aprendidas (palavra inteira, mesma caixa do texto lido). */
export function applyFixes(text: string, fixes: { from: string; to: string }[] = []): string {
  if (!fixes.length) return text;
  const map = new Map(fixes.map((f) => [f.from.toUpperCase(), f.to]));
  return text.replace(/[\p{L}\d]+/gu, (w) => {
    const to = map.get(w.toUpperCase());
    if (!to) return w;
    return w === w.toUpperCase() ? to.toUpperCase() : to;
  });
}

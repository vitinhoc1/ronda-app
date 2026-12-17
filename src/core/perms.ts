// Permissões por usuário (equipe na nuvem ou usuário local do aparelho).
// Ausente = permitido; false = bloqueado. Quem entra com o PIN ou é o dono da equipe pode tudo.

export type PermKey = 'settings' | 'sectors' | 'bedChange' | 'outcome' | 'patientEdit' | 'deleteRecords';
export type Perms = Partial<Record<PermKey, boolean>>;

export const PERM_LIST: { key: PermKey; label: string; hint: string }[] = [
  { key: 'settings', label: 'Alterar configurações do aplicativo', hint: 'Bloqueio automático, retenção, textos e abreviações, apelidos de exames, integração laboratorial' },
  { key: 'sectors', label: 'Editar setores e leitos', hint: 'Criar, renomear, reordenar ou excluir setores e a lista de leitos' },
  { key: 'bedChange', label: 'Mudar paciente de leito', hint: 'Trocar leito/letra, transferir de setor' },
  { key: 'outcome', label: 'Registrar alta, óbito ou transferência', hint: 'Inclui reabrir internação' },
  { key: 'patientEdit', label: 'Editar cadastro do paciente', hint: 'Nome, idade, sexo, atendimento, prontuário' },
  { key: 'deleteRecords', label: 'Excluir registros', hint: 'Exames, imagens, prescrições, procedimentos, ATB e dispositivos' },
];

export const PERM_LABEL: Record<PermKey, string> = Object.fromEntries(PERM_LIST.map((p) => [p.key, p.label])) as Record<PermKey, string>;

export const can = (p: Perms | undefined, k: PermKey) => p?.[k] !== false;

/** Restrições somadas (usuário local + membro da equipe). */
export function mergePerms(...ps: (Perms | undefined)[]): Perms {
  const out: Perms = {};
  for (const p of ps) for (const [k, v] of Object.entries(p ?? {})) if (v === false) out[k as PermKey] = false;
  return out;
}

/** Só as restrições (o que for permitido não precisa ser guardado). */
export const cleanPerms = (p: Perms): Perms => Object.fromEntries(Object.entries(p).filter(([, v]) => v === false)) as Perms;

export const restrictedCount = (p: Perms | undefined) => Object.values(p ?? {}).filter((v) => v === false).length;

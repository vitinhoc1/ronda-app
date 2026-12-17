import { PERM_LIST, can, type Perms } from '../../core/perms';
import { Toggle } from './ui';

/** Lista "pode / não pode" de cada ação restringível. */
export function PermsEditor({ value, onChange }: { value: Perms; onChange: (p: Perms) => void }) {
  return (
    <div className="list">
      {PERM_LIST.map((p) => (
        <div key={p.key} className="row">
          <div className="grow">
            <div>{p.label}</div>
            <div className="tiny muted">{p.hint}</div>
          </div>
          <Toggle label={p.label} checked={can(value, p.key)} onChange={(v) => onChange({ ...value, [p.key]: v ? undefined : false })} />
        </div>
      ))}
    </div>
  );
}

/** Resumo: "Sem restrições" ou "3 ações bloqueadas". */
export function permsSummary(p: Perms | undefined): string {
  const n = PERM_LIST.filter((x) => !can(p, x.key)).length;
  return n ? `${n} ${n === 1 ? 'ação bloqueada' : 'ações bloqueadas'}` : 'Sem restrições';
}

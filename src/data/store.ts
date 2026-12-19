// Estado da aplicação em memória (após desbloqueio) com persistência cifrada
// incremental. Todas as operações clínicas passam por aqui e são auditadas.

import { can as canP, mergePerms, type PermKey, type Perms } from '../core/perms';
import type {
  Prescription,
  Admission, AdmissionStatus, AuditEntry, ImagingReport, ISODate, LabResult, Patient, Settings, SourceDocument, Task, WoundPhoto,
} from '../core/types';
import { DEFAULT_SECTORS, identifyBed, sortAdmissions } from '../core/beds';
import { cycleTask, localDateTime, newTask, timeFromText } from '../core/tasks';
import type { ParsedLab } from '../core/labs/parse';
import { todayISO, uid, addDays } from '../core/util';
import type { Kind, Vault } from './vault';
import { listIndex, track } from './tombs';

export const DEFAULT_SETTINGS: Settings = {
  sectors: DEFAULT_SECTORS,
  dihCountsAdmissionDayAs: 1,
  autoLockMin: 5,
  uppercaseEvolution: true,
  abbreviations: [
    { from: 'bom estado geral', to: 'BEG' },
    { from: 'regular estado geral', to: 'REG' },
    { from: 'mau estado geral', to: 'MEG' },
    { from: 'ruídos hidroaéreos', to: 'RHA' },
    { from: 'murmúrio vesicular', to: 'MV' },
    { from: 'ritmo cardíaco regular', to: 'RCR' },
    { from: 'ferida operatória', to: 'FO' },
  ],
  labAliases: [],
  showAvailableBeds: false,
  theme: 'auto',
  haptics: true,
  retentionDays: 0,
  labIntegration: { mode: 'off', intervalMin: 15 },
  collapsedSectors: [],
};

export function emptyAdmission(patientId: string, now = new Date().toISOString()): Admission {
  return {
    id: uid('a_'), patientId, status: 'active', clinical: {}, procedures: [], antibiotics: [], devices: [], conducts: [],
    evolutions: [], physicalExams: [], vitals: [], tasks: [], bedHistory: [], postOp: [], visitedDates: [], events: [],
    createdAt: now, updatedAt: now,
  };
}

type Listener = () => void;

export class Store {
  patients = new Map<string, Patient>();
  admissions = new Map<string, Admission>();
  labs = new Map<string, LabResult>();
  imaging = new Map<string, ImagingReport>();
  prescriptions = new Map<string, Prescription>();
  docs = new Map<string, SourceDocument>();
  photos = new Map<string, WoundPhoto>();
  audit: AuditEntry[] = [];
  settings: Settings = structuredClone(DEFAULT_SETTINGS);
  version = 0;
  saving = false;
  lastSavedAt?: string;
  saveError?: string;
  /** Registros locais recusados na carga (ver Vault.loadAll). */
  loadIssue?: string;
  /** Resultados trazidos pela integração, aguardando revisão médica (memória). */
  inbox: { id: string; admissionId: string; results: ParsedLab[]; sourceText: string; fetchedAt: string; demo: boolean; provider: string }[] = [];
  integrationStatus?: { at: string; ok: boolean; message: string };

  /** Sincronização: avisada de cada alteração local (id do registro). */
  onLocalChange?: (id: string) => void;
  /** Situação da sincronização, para a interface. */
  sync?: { status: 'syncing' | 'ok' | 'offline' | 'error'; message?: string; lastAt?: string; pending: number; email: string };

  /** Controle da sincronização em andamento (quando este aparelho está conectado). */
  syncEngine?: { syncNow(): Promise<void>; stop(): Promise<void>; pendingCount(): number };

  private listeners = new Set<Listener>();
  private dirty = new Map<string, Kind>();
  private deleted = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(public vault: Vault | null) {}

  // ---------- assinatura (useSyncExternalStore) ----------
  subscribe = (l: Listener) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  getVersion = () => this.version;
  /** Atualiza a interface (ex.: mudança na situação da sincronização). */
  notify() { this.emit(); }
  private emit() { this.version++; for (const l of this.listeners) l(); }

  // ---------- carga e persistência ----------
  async load(): Promise<void> {
    if (!this.vault) return;
    const rows = await this.vault.loadAll();
    this.loadIssue = this.vault.rejected ? `${this.vault.rejected} registro(s) do cofre não abriram (conteúdo alterado ou corrompido) e foram ignorados.` : undefined;
    for (const r of rows) {
      switch (r.kind) {
        case 'patient': this.patients.set(r.id, r.value as Patient); break;
        case 'admission': this.admissions.set(r.id, r.value as Admission); break;
        case 'lab': this.labs.set(r.id, r.value as LabResult); break;
        case 'imaging': this.imaging.set(r.id, r.value as ImagingReport); break;
        case 'prescription': this.prescriptions.set(r.id, r.value as Prescription); break;
        case 'doc': this.docs.set(r.id, r.value as SourceDocument); break;
        case 'photo': this.photos.set(r.id, r.value as WoundPhoto); break;
        case 'audit': this.audit.push(r.value as AuditEntry); break;
        case 'settings': this.settings = { ...structuredClone(DEFAULT_SETTINGS), ...(r.value as Settings) }; break;
      }
      this.index(r.id, r.kind, r.kind === 'settings' ? this.settings : r.value);
    }
    this.audit.sort((a, b) => (a.at < b.at ? -1 : 1));
    if (!this.listIdx.has('settings')) this.index('settings', 'settings', this.settings);
    this.emit();
  }

  /** Listas com id de cada registro, como estavam na última gravação (para as lápides da sincronização). */
  private listIdx = new Map<string, Map<string, string[]>>();
  private static TRACKED = new Set<Kind>(['admission', 'patient', 'settings']);
  private index(id: string, kind: Kind, value: unknown) {
    if (Store.TRACKED.has(kind)) this.listIdx.set(id, listIndex(value));
  }

  private mark(id: string, kind: Kind) {
    if (Store.TRACKED.has(kind)) {
      const v = this.valueOf(id, kind);
      if (v) this.listIdx.set(id, track(this.listIdx.get(id), v));
    }
    this.dirty.set(id, kind);
    this.deleted.delete(id);
    this.onLocalChange?.(id);
    this.schedule();
  }

  private markDeleted(id: string) {
    this.dirty.delete(id);
    this.deleted.add(id);
    this.listIdx.delete(id);
    this.onLocalChange?.(id);
    this.schedule();
  }

  private schedule() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), 250);
  }

  async flush(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
    if (!this.vault || (!this.dirty.size && !this.deleted.size)) return;
    const items: { id: string; kind: Kind; value: unknown }[] = [];
    for (const [id, kind] of this.dirty) {
      const value = this.valueOf(id, kind);
      if (value !== undefined) items.push({ id, kind, value });
    }
    const del = [...this.deleted];
    this.dirty.clear();
    this.deleted.clear();
    this.saving = true;
    try {
      await this.vault.putMany(items);
      await this.vault.deleteMany(del);
      this.lastSavedAt = new Date().toISOString();
      this.saveError = undefined;
    } catch (e) {
      this.saveError = String(e);
      for (const it of items) this.dirty.set(it.id, it.kind);
      for (const d of del) this.deleted.add(d);
    } finally {
      this.saving = false;
      this.emit();
    }
  }

  private valueOf(id: string, kind: Kind): unknown {
    switch (kind) {
      case 'patient': return this.patients.get(id);
      case 'admission': return this.admissions.get(id);
      case 'lab': return this.labs.get(id);
      case 'imaging': return this.imaging.get(id);
      case 'prescription': return this.prescriptions.get(id);
      case 'doc': return this.docs.get(id);
      case 'photo': return this.photos.get(id);
      case 'audit': return this.audit.find((a) => a.id === id);
      case 'settings': return this.settings;
    }
  }

  // ---------- sincronização ----------
  /** Tipo de um registro existente (undefined se não existe ou foi excluído). */
  kindOf(id: string): Kind | undefined {
    if (id === 'settings') return 'settings';
    if (this.patients.has(id)) return 'patient';
    if (this.admissions.has(id)) return 'admission';
    if (this.labs.has(id)) return 'lab';
    if (this.imaging.has(id)) return 'imaging';
    if (this.prescriptions.has(id)) return 'prescription';
    if (this.docs.has(id)) return 'doc';
    if (this.photos.has(id)) return 'photo';
    if (this.audit.some((a) => a.id === id)) return 'audit';
    return undefined;
  }
  recordOf(id: string): { kind: Kind; value: unknown } | undefined {
    const kind = this.kindOf(id);
    if (!kind) return undefined;
    const value = this.valueOf(id, kind);
    return value === undefined ? undefined : { kind, value };
  }
  /** Todos os registros com a data da última alteração conhecida (para a primeira sincronização). */
  allRecordIds(): { id: string; at: string }[] {
    const out: { id: string; at: string }[] = [];
    const at = (v: { updatedAt?: string; importedAt?: string; createdAt?: string; at?: string }) => v.updatedAt ?? v.importedAt ?? v.at ?? v.createdAt ?? '1970-01-01T00:00:00.000Z';
    for (const m of [this.patients, this.admissions, this.labs, this.imaging, this.prescriptions, this.docs, this.photos] as Map<string, object>[]) for (const [id, v] of m) out.push({ id, at: at(v) });
    for (const a of this.audit) out.push({ id: a.id, at: a.at });
    out.push({ id: 'settings', at: '1970-01-01T00:00:00.000Z' });
    return out;
  }
  /** Aplica registros vindos de outro aparelho (não geram nova sincronização). value null = excluído. */
  async applyRemote(changes: { id: string; kind: Kind; value: unknown | null }[]): Promise<void> {
    if (!changes.length) return;
    const put: { id: string; kind: Kind; value: unknown }[] = [];
    const del: string[] = [];
    for (const c of changes) {
      const maps: Partial<Record<Kind, Map<string, unknown>>> = { patient: this.patients, admission: this.admissions, lab: this.labs, imaging: this.imaging, prescription: this.prescriptions, doc: this.docs, photo: this.photos };
      if (c.value === null) {
        // exclusão: o tipo pode ser desconhecido, então remove de todos
        this.audit = this.audit.filter((a) => a.id !== c.id);
        for (const m of Object.values(maps)) m.delete(c.id);
        this.listIdx.delete(c.id);
        del.push(c.id);
        continue;
      }
      if (c.kind === 'settings') this.settings = { ...structuredClone(DEFAULT_SETTINGS), ...(c.value as Settings) };
      else if (c.kind === 'audit') { if (!this.audit.some((a) => a.id === c.id)) this.audit.push(c.value as AuditEntry); }
      else maps[c.kind]?.set(c.id, c.value);
      this.index(c.id, c.kind, c.kind === 'settings' ? this.settings : c.value);
      put.push({ id: c.id, kind: c.kind, value: c.value });
    }
    this.audit.sort((a, b) => (a.at < b.at ? -1 : 1));
    if (this.vault) { await this.vault.putMany(put); await this.vault.deleteMany(del); }
    this.emit();
  }

  // ---------- auditoria ----------
  /** Quem está usando o app (usuário local ou e-mail da conta), para o logbook. */
  me(): string {
    return this.vault?.currentUser || this.sync?.email || 'eu';
  }

  log(action: string, detail?: string, admissionId?: string) {
    const e: AuditEntry = { id: uid('l_'), at: new Date().toISOString(), action, detail, admissionId, user: this.vault?.currentUser };
    this.audit.push(e);
    this.mark(e.id, 'audit');
  }

  // ---------- consultas ----------
  activeAdmissions(): Admission[] {
    const names = new Map([...this.patients.values()].map((p) => [p.id, p.name]));
    return sortAdmissions([...this.admissions.values()].filter((a) => a.status === 'active'), this.settings.sectors, names);
  }
  patientOf(a: Admission): Patient {
    return this.patients.get(a.patientId) ?? { id: a.patientId, name: '(paciente removido)', sex: '', createdAt: '', updatedAt: '' };
  }
  labsOf(admissionId: string): LabResult[] {
    return [...this.labs.values()].filter((l) => l.admissionId === admissionId);
  }
  /** Prescrições da internação, da mais recente para a mais antiga. */
  prescriptionsOf(admissionId: string): Prescription[] {
    return [...this.prescriptions.values()].filter((p) => p.admissionId === admissionId).sort((a, b) => (a.date === b.date ? (a.importedAt < b.importedAt ? 1 : -1) : a.date < b.date ? 1 : -1));
  }
  imagingOf(admissionId: string): ImagingReport[] {
    return [...this.imaging.values()].filter((l) => l.admissionId === admissionId).sort((a, b) => ((a.date ?? '') < (b.date ?? '') ? 1 : -1));
  }
  photosOf(admissionId: string): WoundPhoto[] {
    return [...this.photos.values()].filter((p) => p.admissionId === admissionId).sort((a, b) => (a.takenAt < b.takenAt ? -1 : 1));
  }
  addPhoto(p: Omit<WoundPhoto, 'id' | 'takenAt' | 'by'>): WoundPhoto {
    const full: WoundPhoto = { ...p, id: uid('ph_'), takenAt: new Date().toISOString(), by: this.me() };
    this.photos.set(full.id, full);
    this.mark(full.id, 'photo');
    this.log('Foto de ferida adicionada', `${p.site} · ${p.date}`, p.admissionId);
    this.emit();
    return full;
  }
  updatePhoto(id: string, patch: Partial<Pick<WoundPhoto, 'site' | 'date' | 'note'>>) {
    const p = this.photos.get(id);
    if (!p) return;
    this.photos.set(id, { ...p, ...patch });
    this.mark(id, 'photo');
    this.emit();
  }
  deletePhoto(id: string) {
    const p = this.photos.get(id);
    if (!p || !this.guard('deleteRecords')) return;
    this.photos.delete(id);
    this.markDeleted(id);
    this.log('Foto de ferida excluída', `${p.site} · ${p.date}`, p.admissionId);
    this.emit();
  }
  docsOf(admissionId: string): SourceDocument[] {
    return [...this.docs.values()].filter((d) => d.admissionId === admissionId);
  }
  admissionsOfPatient(patientId: string): Admission[] {
    return [...this.admissions.values()].filter((a) => a.patientId === patientId).sort((a, b) => ((a.admitDate ?? a.createdAt) < (b.admitDate ?? b.createdAt) ? 1 : -1));
  }

  // ---------- pacientes e internações ----------
  createPatientAdmission(p: Partial<Patient> & { name: string }, a: Partial<Admission> = {}): Admission {
    const now = new Date().toISOString();
    const patient: Patient = { id: uid('p_'), sex: '', createdAt: now, updatedAt: now, ...p, name: p.name.trim() };
    this.patients.set(patient.id, patient);
    const adm: Admission = { ...emptyAdmission(patient.id, now), ...a, id: uid('a_'), patientId: patient.id };
    if (adm.bedKey) adm.bedHistory = [{ at: now, to: adm.bedKey }];
    this.admissions.set(adm.id, adm);
    this.mark(patient.id, 'patient');
    this.mark(adm.id, 'admission');
    this.log('Paciente cadastrado', `${patient.name}${adm.bedKey ? ' · ' + adm.bedKey : ''}`, adm.id);
    this.emit();
    return adm;
  }

  /** Nova internação de paciente já existente (mesma pessoa, novo atendimento). */
  readmit(patientId: string, a: Partial<Admission> = {}): Admission {
    const now = new Date().toISOString();
    const adm: Admission = { ...emptyAdmission(patientId, now), ...a, id: uid('a_'), patientId };
    const prev = this.admissionsOfPatient(patientId)[0];
    if (prev) adm.clinical = { comorbidities: prev.clinical.comorbidities, meds: prev.clinical.meds, allergies: prev.clinical.allergies, surgicalHistory: prev.clinical.surgicalHistory, habits: prev.clinical.habits, familyHistory: prev.clinical.familyHistory };
    if (adm.bedKey) adm.bedHistory = [{ at: now, to: adm.bedKey }];
    this.admissions.set(adm.id, adm);
    this.mark(adm.id, 'admission');
    this.log('Nova internação', a.atendimento ?? '', adm.id);
    this.emit();
    return adm;
  }

  // ---------- permissões ----------
  /** Chamado quando uma ação é bloqueada (a tela mostra o aviso). */
  onDenied?: (k: PermKey) => void;
  /** Restrições do usuário atual: usuário local + membro da equipe (o dono e o PIN podem tudo). */
  get perms(): Perms {
    const m = this.vault?.meta.sync;
    const team = m && m.owner && m.owner !== m.userId ? m.perms : undefined;
    return mergePerms(this.vault?.localPerms, team);
  }
  can(k: PermKey): boolean { return canP(this.perms, k); }
  private guard(k: PermKey): boolean {
    if (this.can(k)) return true;
    this.onDenied?.(k);
    return false;
  }

  updatePatient(id: string, patch: Partial<Patient>) {
    if (!this.guard('patientEdit')) return;
    const p = this.patients.get(id);
    if (!p) return;
    this.patients.set(id, { ...p, ...patch, updatedAt: new Date().toISOString() });
    this.mark(id, 'patient');
    this.emit();
  }

  updateAdmission(id: string, fn: (a: Admission) => Admission | void, audit?: string) {
    const a = this.admissions.get(id);
    if (!a) return;
    const draft = structuredClone(a);
    const res = fn(draft) ?? draft;
    res.updatedAt = new Date().toISOString();
    this.admissions.set(id, res);
    this.mark(id, 'admission');
    if (audit) this.log(audit, undefined, id);
    this.emit();
  }

  moveBed(id: string, bedKey: string | undefined, bedRaw?: string) {
    if (!this.guard('bedChange')) return;
    this.updateAdmission(id, (a) => {
      if (a.bedKey === bedKey && a.bedRaw === bedRaw) return;
      // mesmo leito, só reconhecido agora (texto "1325 C" → leito 1325-C da configuração): não é transferência
      const sameBed = !a.bedKey && !!bedKey && !!a.bedRaw && identifyBed(a.bedRaw, this.settings.sectors)?.key === bedKey;
      if (!sameBed) a.bedHistory.push({ at: new Date().toISOString(), from: a.bedKey ?? a.bedRaw, to: bedKey ?? bedRaw ?? '' });
      a.bedKey = bedKey;
      a.bedRaw = bedKey ? undefined : bedRaw;
    });
    this.log('Mudança de leito', `${bedKey ?? bedRaw ?? 'sem leito'}`, id);
  }

  setOutcome(id: string, status: AdmissionStatus, note?: string) {
    if (!this.guard('outcome')) return;
    this.updateAdmission(id, (a) => {
      a.status = status;
      a.outcomeAt = status === 'active' ? undefined : new Date().toISOString();
      a.outcomeNote = note;
    });
    this.log(status === 'active' ? 'Internação reaberta' : 'Desfecho registrado', `${status}${note ? ' · ' + note : ''}`, id);
  }

  /** Exclusão definitiva de uma internação e seus dados (política de retenção ou pedido explícito). */
  purgeAdmission(id: string) {
    const a = this.admissions.get(id);
    if (!a) return;
    // Logbook: o registro sem identificação continua (data, procedimento, função, idade, sexo)
    const pt = this.patients.get(a.patientId);
    const keep = a.procedures.flatMap((p) => (p.status === 'realizado' && p.date ? (p.log ?? []).map((l) => ({ user: l.user, date: p.date!, time: p.time, procedure: p.name.toUpperCase(), role: l.role, preceptor: l.preceptor, age: pt?.age, sex: pt?.sex || undefined })) : []));
    if (keep.length) this.updateSettings({ logArchive: [...(this.settings.logArchive ?? []), ...keep] });
    for (const l of this.labsOf(id)) { this.labs.delete(l.id); this.markDeleted(l.id); }
    for (const i of this.imagingOf(id)) { this.imaging.delete(i.id); this.markDeleted(i.id); }
    for (const p of this.prescriptionsOf(id)) { this.prescriptions.delete(p.id); this.markDeleted(p.id); }
    for (const d of this.docsOf(id)) { this.docs.delete(d.id); this.markDeleted(d.id); }
    for (const f of this.photosOf(id)) { this.photos.delete(f.id); this.markDeleted(f.id); }
    this.admissions.delete(id);
    this.markDeleted(id);
    if (!this.admissionsOfPatient(a.patientId).length) { this.patients.delete(a.patientId); this.markDeleted(a.patientId); }
    this.log('Dados excluídos', 'internação removida definitivamente');
    this.emit();
  }

  applyRetention(now = new Date()): number {
    const days = this.settings.retentionDays;
    if (!days) return 0;
    const limit = addDays(todayISO(now), -days);
    let n = 0;
    for (const a of [...this.admissions.values()]) {
      if (a.status !== 'active' && a.outcomeAt && a.outcomeAt.slice(0, 10) < limit) { this.purgeAdmission(a.id); n++; }
    }
    // Auditoria antiga também respeita a retenção
    const old = this.audit.filter((e) => e.at.slice(0, 10) < limit);
    for (const e of old) this.markDeleted(e.id);
    this.audit = this.audit.filter((e) => e.at.slice(0, 10) >= limit);
    if (n || old.length) this.emit();
    return n;
  }

  // ---------- pendências ----------
  addTask(admId: string, text: string, priority: Task['priority'] = 'normal'): Task | undefined {
    if (!text.trim()) return;
    const t = newTask(text, priority);
    // "TC às 14h, cobrar laudo" → lembrete hoje às 14:00 (se o horário já passou, não dispara agora)
    const hh = timeFromText(text);
    if (hh) {
      const now = localDateTime();
      t.dueAt = `${now.slice(0, 10)}T${hh}:00`;
      if (t.dueAt <= now) t.remindedAt = now;
    }
    this.updateAdmission(admId, (a) => { a.tasks.push(t); });
    this.log('Pendência criada', text, admId);
    return t;
  }
  updateTask(admId: string, taskId: string, patch: Partial<Task>) {
    this.updateAdmission(admId, (a) => {
      a.tasks = a.tasks.map((t) => {
        if (t.id !== taskId) return t;
        const n = { ...t, ...patch };
        // texto editado com horário novo ("às 15h") numa pendência ainda sem lembrete
        if (patch.text !== undefined && !('dueAt' in patch) && !t.dueAt) {
          const hh = timeFromText(patch.text);
          if (hh) { const now = localDateTime(); n.dueAt = `${now.slice(0, 10)}T${hh}:00`; if (n.dueAt <= now) n.remindedAt = now; }
        }
        return n;
      });
    });
  }
  cycleTask(admId: string, taskId: string) {
    let label = '';
    this.updateAdmission(admId, (a) => {
      a.tasks = a.tasks.map((t) => {
        if (t.id !== taskId) return t;
        const n = cycleTask(t);
        label = `${t.text} → ${n.state}`;
        return n;
      });
    });
    this.log('Pendência atualizada', label, admId);
  }
  deleteTask(admId: string, taskId: string) {
    this.updateAdmission(admId, (a) => { a.tasks = a.tasks.map((t) => (t.id === taskId ? { ...t, deletedAt: new Date().toISOString() } : t)); });
    this.log('Pendência excluída', undefined, admId);
  }
  restoreTask(admId: string, taskId: string) {
    this.updateAdmission(admId, (a) => { a.tasks = a.tasks.map((t) => (t.id === taskId ? { ...t, deletedAt: undefined } : t)); });
  }
  reorderTasks(admId: string, orderedIds: string[]) {
    this.updateAdmission(admId, (a) => {
      const map = new Map(a.tasks.map((t) => [t.id, t]));
      const ordered = orderedIds.map((id) => map.get(id)!).filter(Boolean);
      const rest = a.tasks.filter((t) => !orderedIds.includes(t.id));
      a.tasks = [...ordered, ...rest];
    });
  }

  // ---------- exames ----------
  addLabs(admId: string, parsed: (ParsedLab & { collectedDate: ISODate })[], source: LabResult['source'], docId?: string, replace: Map<number, string> = new Map()): number {
    const now = new Date().toISOString();
    let n = 0;
    parsed.forEach((p, i) => {
      const existingId = replace.get(i);
      const id = existingId ?? uid('r_');
      const { line: _line, historical: _h, conflict: _c, ...rest } = p;
      void _line; void _h; void _c;
      const r: LabResult = { ...rest, id, admissionId: admId, importedAt: now, source, sourceDocId: docId, collectedDate: p.collectedDate };
      this.labs.set(id, r);
      this.mark(id, 'lab');
      n++;
    });
    this.log('Exames incorporados', `${n} resultado(s) · ${source}`, admId);
    this.emit();
    return n;
  }
  updateLab(id: string, patch: Partial<LabResult>) {
    const l = this.labs.get(id);
    if (!l) return;
    this.labs.set(id, { ...l, ...patch });
    this.mark(id, 'lab');
    this.log('Exame editado', `${l.code} ${l.collectedDate}`, l.admissionId);
    this.emit();
  }
  deleteLab(id: string) {
    if (!this.guard('deleteRecords')) return;
    const l = this.labs.get(id);
    if (!l) return;
    this.labs.delete(id);
    this.markDeleted(id);
    this.log('Exame excluído', `${l.code} ${l.display} ${l.collectedDate}`, l.admissionId);
    this.emit();
  }

  /**
   * Corrige o ano de exames/transfusões salvos um ano antes (datas curtas lidas com o ano errado).
   * Só o que o usuário confirmou. Um resultado idêntico já salvo na data certa (mesmo exame, hora e valor)
   * não é duplicado: a cópia com o ano errado sai.
   */
  fixYears(admId: string, shifts: { from: ISODate; to: ISODate; labIds: string[]; txIds: string[] }[]): { labs: number; tx: number; dup: number } {
    let nl = 0, nt = 0, dup = 0;
    const key = (l: LabResult, d: ISODate) => `${l.code}|${d}|${l.collectedTime ?? ''}|${l.sample ?? ''}|${l.display}`;
    const have = new Set([...this.labs.values()].filter((l) => l.admissionId === admId).map((l) => key(l, l.collectedDate)));
    for (const s of shifts) {
      for (const id of s.labIds) {
        const l = this.labs.get(id);
        if (!l || l.admissionId !== admId || l.collectedDate !== s.from) continue;
        if (have.has(key(l, s.to))) {
          this.labs.delete(id);
          this.markDeleted(id);
          dup++;
          continue;
        }
        this.labs.set(id, { ...l, collectedDate: s.to });
        this.mark(id, 'lab');
        nl++;
      }
    }
    const txIds = new Set(shifts.flatMap((s) => s.txIds));
    const to = new Map(shifts.flatMap((s) => s.txIds.map((id) => [id, s] as const)));
    const a = this.admissions.get(admId);
    if (a && txIds.size) {
      this.updateAdmission(admId, (x) => {
        x.transfusions = (x.transfusions ?? []).map((t) => {
          const s = to.get(t.id);
          if (!s || t.date !== s.from) return t;
          nt++;
          // o espaço escolhido na curva é a coleta da data antiga: volta para o automático
          return { ...t, date: s.to, gapAfter: undefined };
        });
      });
    }
    this.log('Ano das datas corrigido', shifts.map((s) => `${s.from}→${s.to}`).join(', ') + ` · ${nl} exame(s), ${nt} transfusão(ões)${dup ? `, ${dup} duplicado(s) removido(s)` : ''}`, admId);
    this.emit();
    return { labs: nl, tx: nt, dup };
  }

  addImaging(r: Omit<ImagingReport, 'id' | 'importedAt'>): ImagingReport {
    const full: ImagingReport = { ...r, id: uid('i_'), importedAt: new Date().toISOString() };
    this.imaging.set(full.id, full);
    this.mark(full.id, 'imaging');
    this.log('Exame de imagem incorporado', r.title, r.admissionId);
    this.emit();
    return full;
  }
  updateImaging(id: string, patch: Partial<ImagingReport>) {
    const r = this.imaging.get(id);
    if (!r) return;
    this.imaging.set(id, { ...r, ...patch });
    this.mark(id, 'imaging');
    this.emit();
  }
  addPrescription(p: Omit<Prescription, 'id' | 'importedAt'>): Prescription {
    const full: Prescription = { ...p, id: uid('rx_'), importedAt: new Date().toISOString() };
    this.prescriptions.set(full.id, full);
    this.mark(full.id, 'prescription');
    this.log('Prescrição importada', `${p.date} · ${p.items.length} itens`, p.admissionId);
    this.emit();
    return full;
  }
  updatePrescription(id: string, patch: Partial<Prescription>) {
    const p = this.prescriptions.get(id);
    if (!p) return;
    this.prescriptions.set(id, { ...p, ...patch });
    this.mark(id, 'prescription');
    this.emit();
  }
  deletePrescription(id: string) {
    if (!this.guard('deleteRecords')) return;
    const p = this.prescriptions.get(id);
    if (!p) return;
    this.prescriptions.delete(id);
    this.markDeleted(id);
    this.log('Prescrição excluída', p.date, p.admissionId);
    this.emit();
  }
  deleteImaging(id: string) {
    if (!this.guard('deleteRecords')) return;
    const r = this.imaging.get(id);
    if (!r) return;
    this.imaging.delete(id);
    this.markDeleted(id);
    // PDF anexado só a este laudo (documento sem texto): sai junto
    const d = r.pdfDocId ? this.docs.get(r.pdfDocId) : undefined;
    if (d && !d.text.trim() && ![...this.imaging.values()].some((x) => x.pdfDocId === d.id || x.sourceDocId === d.id)) { this.docs.delete(d.id); this.markDeleted(d.id); }
    this.log('Exame de imagem excluído', r.title, r.admissionId);
    this.emit();
  }

  /** Remove um documento de origem (ex.: PDF anexado a um laudo que foi trocado ou retirado). */
  removeDoc(id: string) {
    if (!this.docs.has(id)) return;
    this.docs.delete(id);
    this.markDeleted(id);
    this.emit();
  }
  addDoc(d: Omit<SourceDocument, 'id' | 'importedAt'>): SourceDocument {
    const full: SourceDocument = { ...d, id: uid('d_'), importedAt: new Date().toISOString() };
    this.docs.set(full.id, full);
    this.mark(full.id, 'doc');
    this.emit();
    return full;
  }

  // ---------- configurações ----------
  updateSettings(patch: Partial<Settings> | ((s: Settings) => Settings)) {
    const next = typeof patch === 'function' ? patch(structuredClone(this.settings)) : { ...this.settings, ...patch };
    // estado da tela (visita em curso, setores recolhidos) e marcas internas não são "configuração"
    // glossário e correções aprendidas: qualquer usuário ensina durante as importações
    const FREE = new Set(['visitSession', 'collapsedSectors', 'showAvailableBeds', 'theme', 'haptics', 'medAbbrev', 'abbrevIgnore', 'ocrFixes', 'ocrPairs', 'logArchive']);
    const changed = (Object.keys(next) as (keyof Settings)[]).filter((k) => !FREE.has(k) && JSON.stringify(next[k]) !== JSON.stringify(this.settings[k]));
    const onlySyncMark = changed.length === 1 && changed[0] === 'labIntegration'
      && JSON.stringify({ ...next.labIntegration, lastSyncAt: undefined }) === JSON.stringify({ ...this.settings.labIntegration, lastSyncAt: undefined });
    if (changed.includes('sectors') && !this.guard('sectors')) return;
    if (changed.some((k) => k !== 'sectors') && !onlySyncMark && !this.guard('settings')) return;
    this.settings = next;
    this.mark('settings', 'settings');
    this.emit();
  }

  /** Reclassifica leitos não reconhecidos após mudança na configuração dos setores. */
  reclassifyBeds(): number {
    let n = 0;
    for (const a of this.admissions.values()) {
      if (a.status !== 'active' || a.bedKey || !a.bedRaw) continue;
      const m = identifyBed(a.bedRaw, this.settings.sectors);
      if (m) { this.moveBed(a.id, m.key); n++; }
    }
    return n;
  }

  addToInbox(item: Omit<Store['inbox'][number], 'id' | 'fetchedAt'>) {
    this.inbox = this.inbox.filter((i) => i.admissionId !== item.admissionId);
    if (item.results.length) this.inbox.push({ ...item, id: uid('ib_'), fetchedAt: new Date().toISOString() });
    this.emit();
  }
  removeFromInbox(id: string) {
    this.inbox = this.inbox.filter((i) => i.id !== id);
    this.emit();
  }
  setIntegrationStatus(ok: boolean, message: string) {
    this.integrationStatus = { at: new Date().toISOString(), ok, message };
    this.emit();
  }

  markVisited(admId: string, date: ISODate, visited = true) {
    this.updateAdmission(admId, (a) => {
      a.visitedDates = a.visitedDates.filter((d) => d !== date);
      if (visited) a.visitedDates.push(date);
    });
  }
}

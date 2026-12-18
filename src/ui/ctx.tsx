import { createContext, useContext, useSyncExternalStore } from 'react';
import type { Store } from '../data/store';
import type { Env } from '../data/vault';
import type { ISODate } from '../core/types';

export type TabId = 'visita' | 'pendencias' | 'exames' | 'historico' | 'ajustes';

export type Route =
  | { r: 'home' }
  | { r: 'patient'; id: string; tab?: PatientTab }
  | { r: 'patientForm'; id?: string }
  | { r: 'importList' }
  | { r: 'importLabs'; id?: string; integration?: boolean }
  | { r: 'importImaging'; id: string }
  | { r: 'importPrescription'; id: string; mergeInto?: string }
  | { r: 'importRecord'; id?: string }
  | { r: 'evolution'; id: string; evoId?: string }
  | { r: 'visit' }
  | { r: 'handoff' }
  | { r: 'charts'; id: string; codes?: string[] }
  | { r: 'tasksAll' }
  | { r: 'exams' }
  | { r: 'history' }
  | { r: 'archived'; id: string }
  | { r: 'settings' }
  | { r: 'sectors' }
  | { r: 'audit' }
  | { r: 'logbook' }
  | { r: 'labSettings' }
  | { r: 'security' }
  | { r: 'sync' }
  | { r: 'textSettings' };

export type PatientTab = 'geral' | 'prontuario' | 'evolucao' | 'debitos' | 'labs' | 'imagem' | 'prescricao' | 'cirurgia' | 'historico' | 'pendencias';

export interface ToastMsg { id: number; text: string; undo?: () => void }

export interface ActionItem<T> { label: string; value: T; danger?: boolean }

export interface AppCtx {
  store: Store;
  env: Env;
  visitDate: ISODate;
  setVisitDate: (d: ISODate) => void;
  route: Route;
  tab: TabId;
  setTab: (t: TabId) => void;
  push: (r: Route) => void;
  pop: () => void;
  replace: (r: Route) => void;
  toast: (text: string, undo?: () => void) => void;
  ask: <T>(title: string, actions: ActionItem<T>[], message?: string) => Promise<T | undefined>;
  lock: () => void;
}

export const Ctx = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('Contexto ausente');
  return c;
}

/** Re-renderiza quando o estado muda. */
export function useStore(): Store {
  const { store } = useApp();
  useSyncExternalStore(store.subscribe, store.getVersion);
  return store;
}

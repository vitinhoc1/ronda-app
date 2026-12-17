import { useEffect, useRef } from 'react';
import type { Store } from '../data/store';
import type { Env } from '../data/vault';
import { compareWithExisting } from '../core/labs/merge';
import { fetchDemo, fetchFhir, IntegrationUnavailable, rangeFor, type LabFetchResult } from '../services/labIntegration';

/** Busca um paciente na integração configurada (sem incorporar: vai para revisão). */
export async function fetchForAdmission(store: Store, env: Env, admissionId: string, range = rangeFor('48h')): Promise<{ fetched: LabFetchResult; fresh: number }> {
  const cfg = store.settings.labIntegration;
  const a = store.admissions.get(admissionId)!;
  const patient = store.patientOf(a);
  let fetched: LabFetchResult;
  if (cfg.mode === 'demo') {
    if (env !== 'demo') throw new IntegrationUnavailable('O provedor de demonstração só funciona no ambiente de demonstração.');
    fetched = await fetchDemo({ patient, admission: a, ...range });
  } else if (cfg.mode === 'fhir' && cfg.fhirBaseUrl) {
    fetched = await fetchFhir(cfg.fhirBaseUrl, cfg.fhirToken, cfg.identifierSystem, { patient, admission: a, ...range });
  } else {
    throw new IntegrationUnavailable('Nenhuma integração laboratorial autorizada está configurada.');
  }
  const decisions = compareWithExisting(fetched.results, store.labsOf(admissionId));
  const freshResults = decisions.filter((d) => d.kind !== 'duplicado').map((d) => d.parsed);
  store.addToInbox({ admissionId, results: freshResults, sourceText: fetched.sourceText, demo: fetched.demo, provider: fetched.provider });
  return { fetched, fresh: freshResults.length };
}

export async function fetchAll(store: Store, env: Env): Promise<number> {
  let total = 0;
  let errors = 0;
  for (const a of store.activeAdmissions()) {
    try { total += (await fetchForAdmission(store, env, a.id)).fresh; } catch { errors++; }
  }
  store.updateSettings({ labIntegration: { ...store.settings.labIntegration, lastSyncAt: new Date().toISOString() } });
  store.setIntegrationStatus(errors === 0, errors ? `${errors} paciente(s) sem consulta (identificador ausente ou erro).` : 'Atualizado.');
  return total;
}

/** Atualização periódica enquanto o app está aberto e desbloqueado. */
export function useLabPolling(store: Store, env: Env, toast: (t: string) => void) {
  const running = useRef(false);
  useEffect(() => {
    const cfg = store.settings.labIntegration;
    if (cfg.mode === 'off') return;
    const tick = async () => {
      if (running.current || document.visibilityState !== 'visible' || !navigator.onLine) return;
      running.current = true;
      try {
        const n = await fetchAll(store, env);
        if (n) {
          toast(`${n} novo(s) resultado(s) aguardando revisão`);
          if ('Notification' in window && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
            // Sem dados do paciente na notificação
            new Notification('Ronda', { body: 'Novos resultados laboratoriais disponíveis.' });
          }
        }
      } finally { running.current = false; }
    };
    const iv = setInterval(tick, Math.max(5, cfg.intervalMin) * 60_000);
    return () => clearInterval(iv);
  }, [store, env, toast, store.settings.labIntegration.mode, store.settings.labIntegration.intervalMin]);
}

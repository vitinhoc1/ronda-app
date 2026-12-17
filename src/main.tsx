import './polyfills';
import { Component, StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import './ui/styles.css';

/** Em caso de erro inesperado, mostra a mensagem (os dados continuam cifrados no aparelho). */
class Boundary extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div style={{ padding: '40px 20px', maxWidth: 520, margin: 'auto' }}>
        <h2>Ocorreu um erro no Ronda</h2>
        <p>Seus dados continuam salvos e cifrados neste aparelho. Recarregue o app; se o erro persistir, envie a mensagem abaixo ao desenvolvedor.</p>
        <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, background: 'rgba(127,127,127,.15)', padding: 10, borderRadius: 10 }}>{String(this.state.error.stack || this.state.error.message)}{'\n\n'}{navigator.userAgent}</pre>
        <button className="btn primary" onClick={() => location.reload()}>Recarregar</button>
      </div>
    );
  }
}

// Marca que o app iniciou (boot-check.js tenta se recuperar se isso não acontecer).
// Se o script foi carregado de novo pela recuperação, a segunda cópia não faz nada.
const W = window as unknown as { __rondaBooted?: boolean };
const duplicate = !!W.__rondaBooted;
W.__rondaBooted = true;

if (!duplicate) createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Boundary>
      <App />
    </Boundary>
  </StrictMode>,
);

if (!duplicate && 'serviceWorker' in navigator && import.meta.env.PROD) {
  const hadController = !!navigator.serviceWorker.controller;
  let pendingReload = false;
  // Recarrega só quando seguro: sem janela de edição aberta e sem campo em edição.
  const safeToReload = () => !document.querySelector('.sheet') && !(document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement);
  const tryReload = () => { if (pendingReload && safeToReload()) setTimeout(() => location.reload(), 600); };
  let forceReload = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (forceReload) { location.reload(); return; }
    if (!hadController) return; // primeira instalação: nada a atualizar
    pendingReload = true;
    tryReload();
  });
  /**
   * Atualização segura: baixa a versão nova ANTES de trocar (a cópia atual continua no aparelho);
   * troca e recarrega quando estiver pronta. Só apaga o cache se a atualização normal não for possível.
   */
  (window as unknown as { __rondaSafeUpdate?: (onState?: (s: string) => void) => void }).__rondaSafeUpdate = (onState) => {
    const hard = () => (window as unknown as { __rondaHardReset?: () => void }).__rondaHardReset?.();
    if (!navigator.onLine) { onState?.('Sem conexão: tente quando estiver online'); return; }
    forceReload = true;
    onState?.('Baixando versão nova…');
    navigator.serviceWorker.getRegistration().then(async (reg) => {
      if (!reg) { hard(); return; }
      await reg.update().catch(() => undefined);
      const sw = reg.installing ?? reg.waiting;
      if (!sw) {
        // nada novo para instalar: o próprio navegador pode estar com a página antiga em cache
        if (navigator.serviceWorker.controller && reg.active) { location.reload(); return; }
        hard(); return;
      }
      sw.addEventListener('statechange', () => { if (sw.state === 'redundant') hard(); });
      setTimeout(() => { onState?.('Demorando… recarregando'); hard(); }, 60000);
    }).catch(hard);
  };
  /** Pergunta ao servidor qual é a versão publicada; se for outra, avisa com um botão "Atualizar". */
  const checkVersion = () => {
    if (!navigator.onLine) return;
    fetch('./version.json?t=' + Date.now(), { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((v: { build?: string } | null) => { if (v?.build && v.build !== __BUILD_ID__) showUpdateBanner(); })
      .catch(() => undefined);
  };
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }).then((reg) => {
      reg.update().catch(() => undefined);
      // iOS reabre o app sem recarregar: procura versão nova sempre que ele volta ao primeiro plano
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        reg.update().catch(() => undefined);
        tryReload();
        checkVersion();
      });
      navigator.serviceWorker.ready.then((r) => r.active?.postMessage('warm')).catch(() => undefined);
    }).catch(() => undefined);
    setTimeout(checkVersion, 1500);
  });
}

function showUpdateBanner() {
  if (document.getElementById('update-banner')) return;
  const b = document.createElement('div');
  b.id = 'update-banner';
  b.setAttribute('role', 'status');
  b.innerHTML = '<span>Nova versão do Ronda disponível</span><button type="button">Atualizar</button><button type="button" aria-label="Agora não">✕</button>';
  const [upd, close] = Array.from(b.querySelectorAll('button'));
  upd.onclick = () => {
    upd.disabled = true;
    const label = b.querySelector('span')!;
    (window as unknown as { __rondaSafeUpdate?: (f: (s: string) => void) => void }).__rondaSafeUpdate?.((st) => { label.textContent = st; upd.textContent = '…'; });
  };
  close.onclick = () => b.remove();
  document.body.appendChild(b);
}

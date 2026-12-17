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

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Boundary>
      <App />
    </Boundary>
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  const hadController = !!navigator.serviceWorker.controller;
  let pendingReload = false;
  // Recarrega só quando seguro: sem janela de edição aberta e sem campo em edição.
  const safeToReload = () => !document.querySelector('.sheet') && !(document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement);
  const tryReload = () => { if (pendingReload && safeToReload()) setTimeout(() => location.reload(), 600); };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return; // primeira instalação: nada a atualizar
    pendingReload = true;
    tryReload();
  });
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
  upd.onclick = () => { upd.textContent = 'Atualizando…'; (window as unknown as { __rondaHardReset?: () => void }).__rondaHardReset?.(); };
  close.onclick = () => b.remove();
  document.body.appendChild(b);
}

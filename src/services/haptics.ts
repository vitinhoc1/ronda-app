// Feedback tátil: Vibration API quando disponível; no Safari do iOS 18+, o
// controle nativo <input switch> gera um toque háptico ao alternar.
let enabled = true;
let sw: HTMLLabelElement | null = null;

export function setHaptics(on: boolean) { enabled = on; }

export function tap(kind: 'light' | 'success' | 'warning' = 'light') {
  if (!enabled) return;
  try {
    if ('vibrate' in navigator && typeof navigator.vibrate === 'function') {
      navigator.vibrate(kind === 'light' ? 8 : kind === 'success' ? [10, 40, 10] : [20, 60, 20]);
      return;
    }
    if (!sw) {
      sw = document.createElement('label');
      sw.setAttribute('aria-hidden', 'true');
      sw.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;pointer-events:none';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.setAttribute('switch', '');
      sw.appendChild(input);
      document.body.appendChild(sw);
    }
    sw.click();
  } catch { /* sem suporte */ }
}

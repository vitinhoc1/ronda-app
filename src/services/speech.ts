// Ditado por voz usando o reconhecimento de fala do navegador (no iPhone,
// o serviço de ditado da Apple). Alternativa: o microfone do teclado do iOS.
type SR = { lang: string; continuous: boolean; interimResults: boolean; start(): void; stop(): void; onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null };

export function speechSupported(): boolean {
  const w = window as unknown as Record<string, unknown>;
  return !!(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export function startDictation(onText: (finalText: string, interim: string) => void, onEnd: (err?: string) => void): () => void {
  const w = window as unknown as Record<string, new () => SR>;
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!Ctor) { onEnd('Ditado não suportado neste navegador. Use o microfone do teclado.'); return () => {}; }
  const r = new Ctor();
  r.lang = 'pt-BR';
  r.continuous = true;
  r.interimResults = true;
  r.onresult = (e) => {
    let fin = '';
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const res = e.results[i];
      if (res.isFinal) fin += res[0].transcript;
      else interim += res[0].transcript;
    }
    onText(fin, interim);
  };
  r.onerror = (e) => onEnd(e.error === 'not-allowed' ? 'Permissão de microfone negada.' : e.error);
  r.onend = () => onEnd();
  r.start();
  return () => r.stop();
}

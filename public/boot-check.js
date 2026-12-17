// 1) "?reset" na URL: remove service worker e cache do app (não apaga os dados cifrados) e recarrega.
// 2) Se o app não abrir em alguns segundos, mostra o motivo em vez de uma tela em branco.
(function () {
  function hardReset() {
    var jobs = [];
    if ('serviceWorker' in navigator) jobs.push(navigator.serviceWorker.getRegistrations().then(function (rs) { return Promise.all(rs.map(function (r) { return r.unregister(); })); }));
    if (window.caches) jobs.push(caches.keys().then(function (ks) { return Promise.all(ks.map(function (k) { return caches.delete(k); })); }));
    // ?v= evita receber do cache do navegador a página antiga
    Promise.all(jobs).catch(function () {}).then(function () { location.replace(location.pathname + '?v=' + Date.now()); });
  }
  window.__rondaHardReset = hardReset;
  if (/[?&]reset\b/.test(location.search)) { hardReset(); return; }
  if (/[?&]v=\d+/.test(location.search) && history.replaceState) history.replaceState(null, '', location.pathname);

  var errors = [];
  window.addEventListener('error', function (e) { errors.push((e.message || 'erro') + (e.filename ? ' @ ' + e.filename.split('/').pop() + ':' + e.lineno : '')); });
  window.addEventListener('unhandledrejection', function (e) { errors.push('promise: ' + (e.reason && e.reason.message ? e.reason.message : String(e.reason))); });
  // Com erro: mostra o motivo após 5 s. Sem erro (rede lenta): a tela de carregamento já oferece "Tentar de novo"; só após 25 s mostra o diagnóstico.
  function check(final) {
    var root = document.getElementById('root');
    if (!root || !document.getElementById('boot-splash')) return; // o app já abriu
    if (!errors.length && !final) { setTimeout(function () { check(true); }, 20000); return; }
    var box = document.createElement('div');
    box.style.cssText = 'font:16px -apple-system,system-ui,sans-serif;padding:48px 20px;color:#0B1F3A;max-width:520px;margin:auto';
    box.innerHTML = '<h2 style="margin:0 0 8px">O Ronda não conseguiu abrir</h2>' +
      '<p>Toque em <b>Atualizar app</b>. Seus dados cifrados não são apagados. Se continuar, envie esta mensagem ao desenvolvedor.</p>' +
      '<button id="rb-reset" style="font:inherit;font-weight:700;padding:12px 18px;border-radius:12px;border:0;background:#0A64FF;color:#fff;width:100%">Atualizar app</button>' +
      '<pre style="white-space:pre-wrap;font-size:12px;background:#eef1f6;padding:10px;border-radius:10px;margin-top:14px"></pre>';
    box.querySelector('pre').textContent = (errors.join('\n') || 'Nenhum erro registrado (o script principal não executou).') + '\n\n' + navigator.userAgent;
    box.querySelector('#rb-reset').onclick = hardReset;
    box.style.cssText += ';position:fixed;inset:0;z-index:9;background:#fff;overflow:auto';
    document.body.appendChild(box);
  }
  setTimeout(function () { check(false); }, 5000);
})();

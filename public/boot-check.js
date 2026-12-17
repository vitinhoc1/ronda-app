// 1) "?reset" na URL: remove service worker e cache do app (não apaga os dados cifrados) e recarrega.
// 2) Se o app não abrir, tenta se recuperar sozinho (baixa de novo, sem service worker) e,
//    se ainda assim não abrir, mostra o motivo em vez de ficar presa na tela de carregamento.
(function () {
  var t0 = Date.now();
  function within(p, ms) { return Promise.race([p, new Promise(function (r) { setTimeout(r, ms); })]); }
  function clearAll() {
    var jobs = [];
    try { if ('serviceWorker' in navigator) jobs.push(navigator.serviceWorker.getRegistrations().then(function (rs) { return Promise.all(rs.map(function (r) { return r.unregister(); })); })); } catch (e) { /* ignora */ }
    try { if (window.caches) jobs.push(caches.keys().then(function (ks) { return Promise.all(ks.map(function (k) { return caches.delete(k); })); })); } catch (e) { /* ignora */ }
    // no iOS essas chamadas às vezes não respondem: não espera mais que 4 s
    return within(Promise.all(jobs).catch(function () {}), 4000);
  }
  function hardReset() {
    // ?v= evita receber do cache do navegador a página antiga
    clearAll().then(function () { location.replace(location.pathname + '?v=' + Date.now()); });
  }
  window.__rondaHardReset = hardReset;
  if (/[?&]reset\b/.test(location.search)) { hardReset(); return; }
  if (/[?&]v=\d+/.test(location.search) && history.replaceState) history.replaceState(null, '', location.pathname);

  function booted() { return !!window.__rondaBooted || !document.getElementById('boot-splash'); }
  function ss(k, v) { try { if (v === undefined) return sessionStorage.getItem(k); if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch (e) { return null; } }

  var errors = [];
  window.addEventListener('error', function (e) {
    var t = e.target;
    if (t && t !== window && (t.tagName === 'SCRIPT' || t.tagName === 'LINK')) {
      // falha ao baixar o script/estilo do app (não chega ao window.onerror normal)
      errors.push('falha ao carregar ' + (t.src || t.href || t.tagName).split('/').pop());
      if (t.tagName === 'SCRIPT') setTimeout(step, 300);
      return;
    }
    errors.push((e.message || 'erro') + (e.filename ? ' @ ' + e.filename.split('/').pop() + ':' + e.lineno : ''));
  }, true);
  window.addEventListener('unhandledrejection', function (e) { errors.push('promise: ' + (e.reason && e.reason.message ? e.reason.message : String(e.reason))); });

  function mainSrc() { var s = document.querySelector('script[type="module"][src*="assets/"]'); return s ? s.src : ''; }

  var stage = 0;
  function step() {
    if (booted()) { return; }
    if (stage === 0) {
      // 1ª tentativa: baixa o app de novo, direto da rede (endereço novo não passa por cache)
      stage = 1;
      var src = mainSrc();
      if (src) {
        var s = document.createElement('script');
        s.type = 'module';
        s.src = src.split('?')[0] + '?r=' + Date.now();
        document.head.appendChild(s);
      }
      setTimeout(step, 8000);
      return;
    }
    if (stage === 1 && !ss('ronda.heal')) {
      // 2ª tentativa (uma vez por sessão): remove o service worker e o cache do app e recarrega
      stage = 2;
      ss('ronda.heal', String(Date.now()));
      hardReset();
      return;
    }
    stage = 3;
    showDiagnostic();
  }

  function showDiagnostic() {
    if (document.getElementById('rb-diag')) return;
    var box = document.createElement('div');
    box.id = 'rb-diag';
    box.style.cssText = 'font:16px -apple-system,system-ui,sans-serif;padding:48px 20px;color:#0B1F3A;position:fixed;inset:0;z-index:9;background:#fff;overflow:auto';
    box.innerHTML = '<div style="max-width:520px;margin:auto"><h2 style="margin:0 0 8px">O Ronda não conseguiu abrir</h2>' +
      '<p>Toque em <b>Tentar de novo</b>. Seus dados cifrados não são apagados. Se continuar, tire um print desta tela e envie ao desenvolvedor.</p>' +
      '<button id="rb-reset" style="font:inherit;font-weight:700;padding:12px 18px;border-radius:12px;border:0;background:#0A64FF;color:#fff;width:100%">Tentar de novo</button>' +
      '<pre style="white-space:pre-wrap;font-size:12px;background:#eef1f6;padding:10px;border-radius:10px;margin-top:14px">coletando informações…</pre></div>';
    box.querySelector('#rb-reset').onclick = function () { ss('ronda.heal', null); hardReset(); };
    document.body.appendChild(box);
    var pre = box.querySelector('pre');
    var info = [];
    info.push(errors.length ? errors.join('\n') : 'Nenhum erro registrado (o script principal não executou).');
    info.push('tempo: ' + Math.round((Date.now() - t0) / 1000) + ' s; online: ' + navigator.onLine + '; recuperação: ' + (ss('ronda.heal') ? 'feita' : 'não'));
    info.push('service worker: ' + (!('serviceWorker' in navigator) ? 'indisponível' : navigator.serviceWorker.controller ? 'ativo' : 'nenhum'));
    var src = mainSrc();
    var probe = src ? within(fetch(src.split('?')[0] + '?p=' + Date.now(), { cache: 'no-store' }).then(function (r) {
      return r.text().then(function (t) { return 'script: HTTP ' + r.status + ', ' + (r.headers.get('content-type') || '?') + ', ' + t.length + ' bytes'; });
    }, function (e) { return 'script: falhou (' + (e && e.message) + ')'; }), 8000).then(function (x) { return x || 'script: sem resposta em 8 s'; })
      : Promise.resolve('script principal não encontrado na página');
    probe.then(function (p) {
      info.push(p);
      info.push((src || '').split('/').pop());
      info.push(navigator.userAgent);
      pre.textContent = info.join('\n');
    });
  }

  // Abriu? limpa a marca da recuperação. Não abriu em 7 s? começa a recuperar.
  setTimeout(function () { if (booted()) { ss('ronda.heal', null); return; } step(); }, 7000);
})();

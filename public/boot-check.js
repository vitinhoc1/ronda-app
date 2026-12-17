// Se o app não abrir (navegador antigo ou erro), mostra o motivo em vez de uma tela em branco.
(function () {
  var errors = [];
  window.addEventListener('error', function (e) { errors.push((e.message || 'erro') + (e.filename ? ' @ ' + e.filename.split('/').pop() + ':' + e.lineno : '')); });
  window.addEventListener('unhandledrejection', function (e) { errors.push('promise: ' + (e.reason && e.reason.message ? e.reason.message : String(e.reason))); });
  setTimeout(function () {
    var root = document.getElementById('root');
    if (!root || root.childElementCount > 0) return;
    var ua = navigator.userAgent;
    var box = document.createElement('div');
    box.style.cssText = 'font:16px -apple-system,system-ui,sans-serif;padding:32px 20px;color:#0B1F3A;max-width:520px;margin:auto';
    box.innerHTML = '<h2 style="margin:0 0 8px">O Ronda não conseguiu abrir</h2>' +
      '<p>Atualize o iOS (Ajustes → Geral → Atualização de Software) e tente de novo. Se continuar, envie esta mensagem ao desenvolvedor.</p>' +
      '<pre style="white-space:pre-wrap;font-size:12px;background:#eef1f6;padding:10px;border-radius:10px"></pre>' +
      '<button style="font:inherit;padding:10px 16px;border-radius:12px;border:0;background:#0A64FF;color:#fff">Recarregar</button>';
    box.querySelector('pre').textContent = (errors.join('\n') || 'Nenhum erro registrado (o script principal não executou).') + '\n\n' + ua;
    box.querySelector('button').onclick = function () { location.reload(); };
    document.body.appendChild(box);
  }, 6000);
})();

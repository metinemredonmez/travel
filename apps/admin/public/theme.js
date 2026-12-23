// Kayıtlı temayı sayfa çizilmeden önce <html data-theme> üstüne yazar. Olmazsa tema React başladıktan sonra değişir ve
// koyu temayı seçen kişi her açılışta bir an açık sayfa görür. Uygulamanın kendi dosyasıdır; CSP'ye izin eklenmez.
// Kayıt yoksa panel açık temada açılır (Karar 32). Anahtar: lib/theme.tsx.
(function () {
  var theme = 'light';
  try {
    var saved = globalThis.localStorage.getItem('birezerve.panel.theme');
    if (saved === 'dark' || saved === 'light') theme = saved;
  } catch {
    // Depolama kapalı: varsayılan kalır.
  }
  if (theme) globalThis.document.documentElement.dataset.theme = theme;
})();

// Kayıtlı temayı sayfa çizilmeden önce <html data-theme> üstüne yazar. Olmazsa tema React başladıktan sonra değişir ve
// koyu temayı seçen kişi her açılışta bir an açık sayfa görür. Uygulamanın kendi dosyasıdır; CSP'ye izin eklenmez.
// Kayıt yoksa hiçbir şey yazmaz: sayfa işletim sistemini izler (app/globals.css). Anahtar: app/auth-page.tsx.
(function () {
  var theme = null;
  try {
    var saved = globalThis.localStorage.getItem('travel-web.theme');
    if (saved === 'dark' || saved === 'light') theme = saved;
  } catch {
    // Depolama kapalı: varsayılan kalır.
  }
  if (theme) globalThis.document.documentElement.dataset.theme = theme;
})();

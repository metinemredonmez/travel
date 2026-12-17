// Yavaş açılan çizim alt süreci (yalnız test): gerçek alt süreci gecikmeyle yükler. CI'da görülen soğuk başlangıcı
// (süreç, sharp ve yazı tiplerinin ilk yüklenmesi saniyeler sürdü) taklit eder. OgRenderer'ın bayraklarıyla çalışır.
await new Promise((resolve) => setTimeout(resolve, 1_500));
await import('../../src/platform/og/render-child.js');

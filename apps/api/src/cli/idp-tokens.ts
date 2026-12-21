// Yerel hesap seçicinin renkleri: panel girişiyle aynı palet (airbnb yönetim paleti; sahip kararı 21.12.2026, seçici yok).
// Betiksiz sayfa panelin CSS'ini yükleyemez, bu yüzden değerlerin kopyası burada durur; panelle aynı kaldığını
// packages/auth-layout/test/palettes.test.ts denetler. Sıra: 900 → 100 (yazı, koyu menü, ana düğme, süs, seçili, zemin).
export const tones = ['#1b1523', '#481e33', '#872b48', '#b08b9e', '#dcd8e0', '#f6f5f9'] as const;

const [ink, , primary, accent, , paper] = tones;
export const roles = `
.tr-auth {
  --ap-surface: light-dark(${paper}, ${ink});
  --ap-field: light-dark(#ffffff, #261d2d);
  --ap-ink: light-dark(${ink}, ${paper});
  --ap-muted: light-dark(#6b6270, #b9aebf);
  --ap-accent: light-dark(${primary}, ${accent});
  --ap-accent-ink: light-dark(#ffffff, ${ink});
  --ap-line: light-dark(#8e8494, #7d7083);
  --ap-error: light-dark(#9a2335, #fde6e9);
  --ap-focus: var(--ap-accent);
  --ap-soft: light-dark(#f1e6ec, #31253a);
}
`;

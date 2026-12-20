// Yerel hesap seçicinin renkleri: panel girişiyle aynı palet (Gece mavisi; sahip kararı 20.12.2026, seçici yok).
// Betiksiz sayfa panelin CSS'ini yükleyemez, bu yüzden değerlerin kopyası burada durur; panelle aynı kaldığını
// packages/auth-layout/test/palettes.test.ts denetler. Sıra: 900 → 100 (yazı, koyu menü, ana düğme, süs, seçili, zemin).
export const tones = ['#111722', '#28334a', '#4756b5', '#889ae6', '#d5def8', '#f5f7fc'] as const;

const [ink, , primary, accent, , paper] = tones;
export const roles = `
.tr-auth {
  --ap-surface: light-dark(${paper}, ${ink});
  --ap-field: light-dark(#ffffff, #1a2232);
  --ap-ink: light-dark(${ink}, ${paper});
  --ap-muted: light-dark(#5d667a, #a3adc6);
  --ap-accent: light-dark(${primary}, ${accent});
  --ap-accent-ink: light-dark(#ffffff, ${ink});
  --ap-line: light-dark(#848b9a, #676f80);
  --ap-error: light-dark(#9a2335, #fde6e9);
  --ap-focus: var(--ap-accent);
  --ap-soft: light-dark(#e3e9fa, #222c40);
}
`;

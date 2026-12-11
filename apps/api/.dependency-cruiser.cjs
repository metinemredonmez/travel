// Modül sınırları (40-architecture §4.2, §4.4). CI aşama 4: ihlal build'i düşürür.
// "→" izinli senkron bağımlılık; olay dinlemek bağımlılık sayılmaz.
const ALLOWED = {
  platform: [],
  identity: ['platform', 'notifications'],
  geo: ['platform'],
  weather: ['geo', 'platform'],
  media: ['platform'],
  catalog: ['geo', 'media', 'platform'],
  outbound: ['catalog', 'platform'],
  radar: ['catalog', 'geo', 'weather', 'outbound', 'platform'],
  assistant: ['radar', 'catalog', 'geo', 'platform'],
  trips: ['identity', 'catalog', 'radar', 'geo', 'weather', 'platform'],
  ledger: ['trips', 'platform'],
  notifications: ['trips', 'catalog', 'platform'],
  backoffice: ['catalog', 'media', 'identity', 'trips', 'outbound', 'notifications', 'platform'],
};
const MODULES = Object.keys(ALLOWED).filter((m) => m !== 'platform');

const directionRules = MODULES.map((m) => {
  const forbidden = MODULES.filter((o) => o !== m && !ALLOWED[m].includes(o));
  return {
    name: `module-direction-${m}`,
    comment: `${m} yalnız şunlara bağlanabilir: ${ALLOWED[m].join(', ') || '—'} (40 §4.2)`,
    severity: 'error',
    from: { path: `^src/modules/${m}/` },
    to: { path: forbidden.length ? `^src/modules/(${forbidden.join('|')})/` : '^$' },
  };
});

module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      comment: 'Döngü yasak (40 §4.2).',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'platform-is-foundation',
      comment: 'platform hiçbir alan modülünü bilmez.',
      severity: 'error',
      from: { path: '^src/platform/' },
      to: { path: '^src/modules/' },
    },
    {
      name: 'module-public-entry-only',
      comment: 'Başka modülün yalnız index.ts giriş noktası içe aktarılabilir.',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/' },
      to: { path: '^src/modules/[^/]+/', pathNot: ['^src/modules/$1/', '^src/modules/[^/]+/index\\.ts$'] },
    },
    {
      name: 'composition-root-uses-public-entry',
      comment: 'Süreç bileşimi (api.module, admin.module) modülleri yalnız index.ts üzerinden yükler.',
      severity: 'error',
      from: { path: '^src/[^/]+\\.ts$' },
      to: { path: '^src/modules/[^/]+/', pathNot: '^src/modules/[^/]+/index\\.ts$' },
    },
    {
      name: 'api-never-loads-backoffice',
      comment: 'api süreci backoffice modülünü hiç yüklemez (40 §4.2).',
      severity: 'error',
      from: { path: '^src/(api\\.module|main|bootstrap)\\.ts$' },
      to: { path: '^src/modules/backoffice/', reachable: true },
    },
    ...directionRules,
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
  },
};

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
      comment: 'Süreç bileşimi modülleri yalnız index.ts (api) ya da worker.ts (worker) üzerinden yükler.',
      severity: 'error',
      from: { path: '^src/[^/]+\\.ts$' },
      to: { path: '^src/modules/[^/]+/', pathNot: '^src/modules/[^/]+/(index|worker)\\.ts$' },
    },
    {
      name: 'worker-entry-only-for-worker-root',
      comment: 'Modülün worker.ts giriş noktasını yalnız worker bileşimi yükler (40 §12).',
      severity: 'error',
      from: { pathNot: '^src/worker\\.module\\.ts$' },
      to: { path: '^src/modules/[^/]+/worker\\.ts$' },
    },
    {
      name: 'api-never-loads-worker',
      comment: 'api süreci kuyruk işçisi, röle, işleyici ya da BullMQ yüklemez; olayı yalnız outbox tablosuna yazar (40 §12.1).',
      severity: 'error',
      from: { path: '^src/(api\\.module|main|bootstrap)\\.ts$' },
      to: {
        path: ['^src/platform/worker/', '^src/modules/[^/]+/(worker|[^/]+\\.handler|[^/]+-worker\\.module|mail-transport)\\.ts$', '^src/modules/media/image-', 'node_modules/bullmq/'],
        reachable: true,
      },
    },
    {
      name: 'worker-never-loads-http',
      comment: 'worker süreci HTTP denetleyicisi, api bileşimi ya da api kapıları yüklemez.',
      severity: 'error',
      from: { path: '^src/(worker|worker-app|worker\\.module)\\.ts$' },
      to: {
        path: [
          '\\.controller\\.ts$',
          '^src/(api\\.module|bootstrap|main)\\.ts$',
          '^src/platform/(platform\\.module|access|body|csrf|cookies|query-params|rate-limit|idempotency|idempotency-guard|problem\\.filter)\\.ts$',
          'node_modules/@nestjs/platform-express/',
          'node_modules/express/',
        ],
        reachable: true,
      },
    },
    {
      name: 'api-never-loads-backoffice',
      comment: 'api ve worker süreçleri backoffice modülünü hiç yüklemez (40 §4.2).',
      severity: 'error',
      from: { path: '^src/(api\\.module|main|bootstrap|worker|worker-app|worker\\.module)\\.ts$' },
      to: { path: '^src/modules/backoffice/', reachable: true },
    },
    {
      name: 'api-never-loads-admin-platform',
      comment: 'api ve worker süreçleri admin bileşimini, admin kapılarını ve admin platformunu yüklemez (40 §8.7).',
      severity: 'error',
      from: { path: '^src/(api\\.module|main|bootstrap|worker|worker-app|worker\\.module)\\.ts$' },
      to: {
        path: ['^src/(admin\\.module|admin-bootstrap|admin-main)\\.ts$', '^src/platform/(admin-access|admin-platform\\.module)\\.ts$'],
        reachable: true,
      },
    },
    {
      name: 'admin-never-loads-client-modules',
      comment:
        'api-admin süreci (ADM-S; 40 §8.7) istemci API bileşimini, istemci platform modülünü, istemci kapılarını, alan modüllerinin ' +
        'denetleyicilerini ve worker kodunu yüklemez. Alan verisine yalnız backoffice üzerinden (ve onun izinli bağımlılıklarının ' +
        'index.ts girişinden) erişir.',
      severity: 'error',
      from: { path: '^src/(admin\\.module|admin-bootstrap|admin-main)\\.ts$' },
      to: {
        path: [
          '^src/(api\\.module|bootstrap|main|worker|worker-app|worker\\.module)\\.ts$',
          '^src/platform/(platform\\.module|access|captcha|idempotency-guard|analytics)\\.ts$',
          '^src/platform/worker/',
          '^src/modules/(?!backoffice/)[^/]+/[^/]+\\.controller\\.ts$',
          '^src/modules/[^/]+/worker\\.ts$',
          // Yüklenen görsel yalnız worker'ın alt sürecinde çözülür (FIL-02).
          '^src/modules/media/(image-|[^/]+\\.handler)',
          'node_modules/bullmq/',
        ],
        reachable: true,
      },
    },
    ...directionRules,
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    // Süreç kuralları kütüphane sınırını da denetler (bullmq, express); node_modules izlenmez, yalnız yaprak olarak görünür.
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
  },
};

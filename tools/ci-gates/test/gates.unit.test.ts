// CI kapılarının birim testleri (P-02). Ağ yok: OSV ve KEV yanıtları sahte getiriciden gelir.
// Sır fikstürleri parçalardan kurulur; bu dosya kendi sır taramasından geçer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activeExceptions, globToRegExp, matchesAny } from '../src/common.ts';
import { audit, cvss3, type Fetcher, severityOf } from '../src/deps.ts';
import { check, classify, pythonLicense } from '../src/licenses.ts';
import { parsePnpmLock, parseUvLock, purl } from '../src/lockfiles.ts';
import { BASELINE, lintMigration } from '../src/migrations.ts';
import { scanSource } from '../src/sast.ts';
import { cyclonedx } from '../src/sbom.ts';
import { entropy, scanText } from '../src/secrets.ts';

const j = (...p: string[]) => p.join('');

test('sır: biçimi belli anahtarlar yakalanır, değer çıktıda yok; yer tutucu, döngü adresi ve test fikstürü geçer', () => {
  const samples: [string, string][] = [
    ['private-key', j('-----BEGIN ', 'OPENSSH PRIVATE', ' KEY-----')],
    ['aws-access-key', j('AK', 'IA', 'QWERTYUIOPASDFGH')],
    ['github-token', j('gh', 'p_', 'a'.repeat(36))],
    ['slack-token', j('xo', 'xb-', '1234567890-abcdef')],
    ['stripe-live-key', j('sk', '_live_', 'A1'.repeat(12))],
    ['anthropic-key', j('sk-', 'ant-', 'api03-', 'x'.repeat(30))],
    ['google-api-key', j('AI', 'za', 'B'.repeat(35))],
    ['jwt', j('ey', 'JhbGciOiJIUzI1NiJ9', '.ey', 'JzdWIiOiIxMjM0NTY3ODkwIn0', '.', 's'.repeat(20))],
  ];
  for (const [rule, value] of samples) {
    const f = scanText('src/config.ts', `const x = "${value}";`);
    assert.deepEqual(
      f.map((x) => x.rule),
      [rule],
      rule,
    );
    assert.ok(!JSON.stringify(f).includes(value), `${rule}: değer çıktıda`);
    assert.match(f[0]?.key ?? '', /^[0-9a-f]{12}$/);
  }
  const url = (pw: string, host: string) => j('postgres://app', ':', pw, '@', host, '/db');
  assert.equal(scanText('a.ts', url('Zx9-Qw7-Lp3-Rt5', 'db.internal.net')).length, 1);
  assert.equal(scanText('a.ts', url('Zx9-Qw7-Lp3-Rt5', '127.0.0.1:5432')).length, 0);
  assert.equal(scanText('a.ts', url('ci-migrator', 'db.internal.net')).length, 0);

  const assign = (v: string) => `const apiKey = '${v}';`;
  assert.equal(scanText('src/a.ts', assign('q8Zr2Lm5Tx9Vb4Nk7Hp1')).length, 1);
  assert.equal(scanText('src/a.ts', assign('change-me-0123456789')).length, 0);
  assert.equal(scanText('src/a.ts', assign('aaaaaaaaaaaaaaaaaaaa1')).length, 0, 'düşük entropi');
  assert.equal(scanText('apps/x/test/a.ts', assign('q8Zr2Lm5Tx9Vb4Nk7Hp1')).length, 0, 'test fikstürü');
  assert.equal(scanText('README.md', assign('q8Zr2Lm5Tx9Vb4Nk7Hp1')).length, 0, 'yalnız kod ve yapılandırma');
  assert.ok(entropy('abcd') > entropy('aaab'));
});

test('SAST: kod çalıştırma, SQL birleştirme, TLS, süreç; bastırma gerekçe ister; testte SQL kurgusu serbest', () => {
  const rules = (file: string, src: string) => scanSource(file, src).map((f) => f.rule);
  assert.deepEqual(rules('apps/api/src/a.ts', 'const f = new Function("x");'), ['ts-new-function']);
  assert.deepEqual(rules('apps/api/src/a.ts', 'await pool.query(`SELECT * FROM t WHERE id = ${id}`);'), ['ts-query-template']);
  assert.deepEqual(rules('apps/api/src/a.ts', 'await pool.query<Row>(`SELECT ${col} FROM t`);'), ['ts-query-template']);
  assert.deepEqual(rules('apps/api/test/a.ts', 'await pool.query(`SELECT * FROM t WHERE id = ${id}`);'), []);
  assert.deepEqual(rules('apps/api/src/a.ts', 'await pool.query("SELECT * FROM t WHERE id = $1", [id]);'), []);
  assert.deepEqual(rules('apps/api/src/a.ts', 'sql.raw(`DROP TABLE ${name}`)'), ['ts-sql-raw-interpolation']);
  assert.deepEqual(rules('apps/api/src/a.ts', "import { spawn } from 'node:child_process';"), ['ts-child-process']);
  assert.deepEqual(rules('tools/x/a.ts', "import { spawn } from 'node:child_process';"), []);
  assert.deepEqual(rules('apps/api/src/a.ts', 'https.request({ rejectUnauthorized: false })'), ['ts-tls-off']);
  assert.deepEqual(rules('apps/api/src/a.ts', "jwtVerify(t, k, { algorithms: ['none'] })"), ['ts-jwt-none']);
  assert.deepEqual(rules('apps/web/a.tsx', 'el.innerHTML = text;'), ['ts-inner-html']);
  assert.deepEqual(rules('apps/api/src/a.ts', "createHash('md5')"), ['ts-weak-hash']);
  assert.deepEqual(rules('apps/api/src/a.ts', '// new Function yorumda'), []);
  assert.deepEqual(rules('apps/api/src/a.ts', 'x.eval(1); evaluate(2);'), [], 'yöntem ve benzer ad değil');
  assert.deepEqual(rules('apps/ai/a.py', 'subprocess.run(cmd, shell=True)'), ['py-shell']);
  assert.deepEqual(rules('apps/ai/a.py', 'yaml.load(s)'), ['py-yaml-load']);
  assert.deepEqual(rules('apps/ai/a.py', 'yaml.load(s, Loader=yaml.SafeLoader)'), []);
  assert.deepEqual(rules('apps/ai/a.py', 'httpx.get(u, verify=False)'), ['py-tls-off']);
  assert.deepEqual(rules('apps/ai/a.py', 'data = pickle.loads(b)'), ['py-pickle']);
  assert.deepEqual(rules('apps/ai/a.py', 'n = random.randint(1, 6)'), ['py-weak-random']);
  assert.deepEqual(rules('apps/ai/a.py', 'n = secrets.randbelow(6)'), []);
  assert.deepEqual(rules('apps/api/src/a.ts', 'new Function("x"); // sast-ignore: ts-new-function sınanan bayrak'), []);
  assert.deepEqual(rules('apps/api/src/a.ts', '// sast-ignore: ts-new-function\nnew Function("x");'), ['ignore-without-reason']);
  assert.deepEqual(rules('apps/api/src/a.ts', '// sast-ignore: ts-eval yanlış kural\nnew Function("x");'), ['ts-new-function']);
});

test('migration: taban çizgisinden sonra genişlet / daralt kuralları; yıkıcı işlem açık işaret ister; yetki grants.sql\'de', () => {
  const v = String(BASELINE + 1).padStart(4, '0');
  const file = `packages/db/migrations/${v}_ornek.sql`;
  const mig = (up: string, down = 'SELECT 1;') => `-- migrate:up\n${up}\n\n-- migrate:down\n${down}\n`;
  const rules = (text: string, name = file) => lintMigration(name, text).map((f) => `${f.level}:${f.rule}`);
  assert.deepEqual(rules(mig('ALTER TABLE a.t ADD COLUMN x int NOT NULL;')), ['error:add-not-null-without-default']);
  assert.deepEqual(rules(mig("ALTER TABLE a.t ADD COLUMN x int NOT NULL DEFAULT 0;")), []);
  assert.deepEqual(rules(mig('ALTER TABLE a.t ADD COLUMN x int;')), []);
  assert.deepEqual(rules(mig('ALTER TABLE a.t\n  ADD COLUMN x int DEFAULT 0,\n  ADD COLUMN y text NOT NULL;')), ['error:add-not-null-without-default']);
  assert.deepEqual(rules(mig('CREATE TABLE a.t (id int NOT NULL);')), []);
  assert.deepEqual(rules(mig('DROP TABLE a.eski;')), ['error:destructive']);
  assert.deepEqual(rules(mig('-- geri-alinamaz: eski tablo GRP-99 ile boşaldı\nDROP TABLE a.eski;')), ['warn:destructive']);
  assert.deepEqual(rules(mig('ALTER TABLE a.t RENAME COLUMN x TO y;')), ['error:destructive']);
  assert.deepEqual(rules(mig('CREATE INDEX t_x ON a.t (x);')), ['warn:index-not-concurrent']);
  assert.deepEqual(rules(mig('GRANT SELECT ON a.t TO app_api;')), ['error:grant-in-migration']);
  assert.deepEqual(rules(mig('-- DROP TABLE yorumda\nSELECT 1;')), []);
  assert.deepEqual(rules(mig('SELECT 1;', 'DROP TABLE a.t;')), [], 'down bölümü genişlet kuralına girmez');
  assert.deepEqual(rules('-- migrate:up\nSELECT 1;\n'), ['error:missing-down']);
  assert.deepEqual(rules(mig('DROP TABLE a.t;'), 'packages/db/migrations/0001_ilk.sql'), [], 'taban çizgisi');
  assert.deepEqual(rules(mig('SELECT 1;'), 'packages/db/migrations/49-kotu.sql'), ['error:file-name']);
  const found = lintMigration(file, mig('SELECT 1;\n\nALTER TABLE a.t\n  ADD COLUMN y text NOT NULL;'));
  assert.equal(found[0]?.line, 4, 'deyimin başladığı satır (ALTER TABLE)');
});

test('lisans: SPDX ifadesi; yasaklı, bilinmeyen ve zayıf copyleft; istisna anahtarı', () => {
  assert.equal(classify('MIT'), 'ok');
  assert.equal(classify('(MIT OR CC0-1.0)'), 'ok');
  assert.equal(classify('Apache-2.0 OR BSD-3-Clause'), 'ok');
  assert.equal(classify('AGPL-3.0-only'), 'deny');
  assert.equal(classify('GPL-3.0-or-later'), 'deny');
  assert.equal(classify('GPL-2.0 OR MIT'), 'ok', 'OR ile izinli seçenek');
  assert.equal(classify('LGPL-3.0-or-later'), 'review');
  assert.equal(classify('MPL-2.0'), 'review');
  assert.equal(classify('SSPL-1.0'), 'deny');
  assert.equal(classify('BUSL-1.1'), 'deny');
  assert.equal(classify(''), 'unknown');
  assert.equal(classify('SEE LICENSE IN LICENSE.md'), 'unknown');
  assert.equal(classify('UNLICENSED'), 'deny');
  assert.equal(pythonLicense('', '', ['MIT License']), 'MIT');
  assert.equal(pythonLicense('Apache-2.0', 'whatever', []), 'Apache-2.0');
  assert.equal(pythonLicense('', 'BSD-3-Clause\nuzun metin', []), 'BSD-3-Clause');
  const pkgs = [
    { ecosystem: 'npm' as const, name: 'a', version: '1.0.0', license: 'MIT' },
    { ecosystem: 'npm' as const, name: 'b', version: '1.0.0', license: 'AGPL-3.0' },
    { ecosystem: 'PyPI' as const, name: 'c', version: '1.0.0', license: '' },
    { ecosystem: 'npm' as const, name: 'd', version: '1.0.0', license: 'LGPL-3.0-or-later' },
  ];
  assert.deepEqual(
    check(pkgs, new Set()).map((f) => `${f.level}:${f.rule}:${f.key}`),
    ['error:denied:npm:b', 'error:unknown:PyPI:c', 'warn:weak-copyleft:npm:d'],
  );
  assert.deepEqual(check(pkgs, new Set(['npm:b', 'PyPI:c'])).map((f) => f.rule), ['weak-copyleft']);
});

test('istisna kaydı: gerekçe ve bitiş tarihi zorunlu, en çok 180 gün, süresi geçen kapıyı durdurur', () => {
  const now = new Date('2026-12-17T00:00:00Z');
  const { active, problems } = activeExceptions(
    [
      { key: 'GHSA-aaaa', reason: 'düzeltme yok, yol erişilmez', expires: '2027-01-31' },
      { key: 'GHSA-bbbb', reason: 'eski', expires: '2026-12-01' },
      { key: 'GHSA-cccc', reason: 'uzun', expires: '2028-01-01' },
      { key: 'GHSA-dddd', reason: '', expires: '2027-01-01' },
    ],
    now,
  );
  assert.deepEqual([...active], ['GHSA-aaaa']);
  assert.deepEqual(problems.map((p) => p.rule), ['expired', 'too-long', 'invalid']);
});

test('kilit dosyaları: pnpm v9 ve uv; yalnız kayıt defteri paketleri; purl biçimi', () => {
  const pnpm = [
    "lockfileVersion: '9.0'",
    '',
    'importers:',
    '  .:',
    '    devDependencies: {}',
    'packages:',
    '',
    "  '@babel/code-frame@7.29.17':",
    '    resolution: {integrity: sha512-x}',
    '',
    '  next@16.1.0:',
    '    resolution: {integrity: sha512-y}',
    '',
    '  ozel@https://codeload.example/x.tar.gz:',
    '    resolution: {tarball: x}',
    'snapshots:',
    "  'next@16.1.0(react@19.0.0)':",
    '    dependencies: {}',
  ].join('\n');
  assert.deepEqual(parsePnpmLock(pnpm), [
    { ecosystem: 'npm', name: '@babel/code-frame', version: '7.29.17' },
    { ecosystem: 'npm', name: 'next', version: '16.1.0' },
  ]);
  assert.throws(() => parsePnpmLock("lockfileVersion: '6.0'\n"), /sürüm 9/);
  const uv = [
    'version = 1',
    '[[package]]',
    'name = "pydantic_core"',
    'version = "2.50.5"',
    'source = { registry = "https://pypi.org/simple" }',
    '',
    '[[package]]',
    'name = "travel-ai"',
    'version = "0.0.0"',
    'source = { editable = "." }',
  ].join('\n');
  const py = parseUvLock(uv);
  assert.deepEqual(py, [{ ecosystem: 'PyPI', name: 'pydantic_core', version: '2.50.5' }]);
  assert.equal(purl(py[0]!), 'pkg:pypi/pydantic-core@2.50.5');
  assert.equal(purl({ ecosystem: 'npm', name: '@babel/code-frame', version: '7.29.17' }), 'pkg:npm/%40babel/code-frame@7.29.17');
});

test('CVSS 3.1 temel puanı (FIRST örnek vektörleri) ve önem derecesi', () => {
  assert.equal(cvss3('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H'), 9.8);
  assert.equal(cvss3('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H'), 10);
  assert.equal(cvss3('CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:N/A:N'), 5.9);
  assert.equal(cvss3('CVSS:3.1/AV:L/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H'), 7.8);
  assert.equal(cvss3('CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N'), 6.1);
  assert.equal(cvss3('CVSS:3.0/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N'), 0);
  assert.equal(cvss3('CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N'), null);
  assert.equal(cvss3('CVSS:3.1/AV:X/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H'), null);
  assert.deepEqual(severityOf({ id: 'x', database_specific: { severity: 'MODERATE' } }), { severity: 'MODERATE', score: null });
  assert.equal(severityOf({ id: 'x', severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' }] }).severity, 'CRITICAL');
  assert.equal(severityOf({ id: 'x' }).severity, 'UNKNOWN');
});

test('bağımlılık açığı: KEV önce, yüksek ve kritik durdurur, istisna uyarıya çevirir, mükerrer PYSEC düşer; bozuk yanıt hata', async () => {
  const vulns: Record<string, unknown> = {
    'GHSA-kev1': { id: 'GHSA-kev1', aliases: ['CVE-2026-0001'], database_specific: { severity: 'MODERATE' } },
    'GHSA-high': { id: 'GHSA-high', aliases: ['CVE-2026-0002'], database_specific: { severity: 'HIGH' } },
    'PYSEC-dup': { id: 'PYSEC-dup', aliases: ['CVE-2026-0002'] },
    'GHSA-low': { id: 'GHSA-low', database_specific: { severity: 'LOW' } },
  };
  const calls: string[] = [];
  const fetcher: Fetcher = (url, init) => {
    calls.push(url);
    if (url.endsWith('/v1/querybatch')) {
      const body = JSON.parse(init?.body ?? '{}') as { queries: { package: { name: string } }[] };
      const byName: Record<string, string[]> = { a: ['GHSA-kev1'], b: ['GHSA-high', 'PYSEC-dup'], c: ['GHSA-low'], d: [] };
      return Promise.resolve({ results: body.queries.map((q) => ({ vulns: (byName[q.package.name] ?? []).map((id) => ({ id })) })) });
    }
    if (url.includes('known_exploited')) return Promise.resolve({ vulnerabilities: [{ cveID: 'CVE-2026-0001' }] });
    const id = decodeURIComponent(url.split('/').pop() ?? '');
    return Promise.resolve(vulns[id]);
  };
  const pkgs = ['a', 'b', 'c', 'd'].map((name) => ({ ecosystem: 'npm' as const, name, version: '1.0.0' }));
  const found = await audit(pkgs, new Set(), fetcher);
  assert.deepEqual(
    found.map((f) => `${f.level}:${f.rule}:${f.key}`),
    ['error:kev:GHSA-kev1', 'error:high:GHSA-high', 'warn:low:GHSA-low'],
  );
  const excepted = await audit(pkgs, new Set(['CVE-2026-0002']), fetcher);
  assert.equal(excepted.find((f) => f.key === 'GHSA-high')?.level, 'warn');
  assert.ok(!calls.some((u) => /example|user|email/i.test(u)));
  assert.deepEqual(await audit([{ ecosystem: 'npm', name: 'd', version: '1.0.0' }], new Set(), fetcher), []);
  await assert.rejects(audit(pkgs, new Set(), () => Promise.resolve({ results: [] })), /beklenen biçimde/);
});

test('SBOM: CycloneDX 1.6, purl ve lisans; PyPI adı normalize edilir', () => {
  const bom = cyclonedx(
    [
      { ecosystem: 'PyPI', name: 'pydantic_core', version: '2.50.5' },
      { ecosystem: 'npm', name: 'next', version: '16.1.0' },
    ],
    [
      { ecosystem: 'PyPI', name: 'pydantic-core', version: '2.50.5', license: 'MIT' },
      { ecosystem: 'npm', name: 'next', version: '16.1.0', license: 'SEE LICENSE IN x' },
    ],
    'abc123',
    new Date('2026-12-17T00:00:00Z'),
  ) as { bomFormat: string; specVersion: string; serialNumber: string; components: { purl: string; licenses?: unknown[] }[] };
  assert.equal(bom.bomFormat, 'CycloneDX');
  assert.equal(bom.specVersion, '1.6');
  assert.match(bom.serialNumber, /^urn:uuid:[0-9a-f-]{36}$/);
  assert.deepEqual(
    bom.components.map((c) => [c.purl, c.licenses]),
    [
      ['pkg:npm/next@16.1.0', [{ license: { name: 'SEE LICENSE IN x' } }]],
      ['pkg:pypi/pydantic-core@2.50.5', [{ expression: 'MIT' }]],
    ],
  );
});

test('glob: ** ve * yol ayıracına göre', () => {
  assert.ok(globToRegExp('**/test/**').test('apps/api/test/unit/a.ts'));
  assert.ok(!globToRegExp('apps/*.ts').test('apps/api/a.ts'));
  assert.ok(matchesAny('.env.example', ['.env*']));
  assert.ok(matchesAny('apps/ai/uv.lock', ['**/uv.lock']));
});

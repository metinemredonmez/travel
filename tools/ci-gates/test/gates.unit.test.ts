// CI kapılarının birim testleri (P-02). Ağ yok: OSV ve KEV yanıtları sahte getiriciden gelir.
// Sır fikstürleri parçalardan kurulur; bu dosya kendi sır taramasından geçer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activeExceptions, chooseBase, globToRegExp, inCi, matchesAny, ROOT } from '../src/common.ts';
import { audit, cvss3, type Fetcher, severityOf } from '../src/deps.ts';
import { check, classify, pythonLicense } from '../src/licenses.ts';
import { parsePnpmLock, parseUvLock, purl } from '../src/lockfiles.ts';
import { BASELINE, immutabilityHistory, lintMigration } from '../src/migrations.ts';
import { check as checkSarif, type CodeqlException, codeqlExceptions, SarifFormatError, type SarifLog } from '../src/sarif.ts';
import { checkSuppressions, type SastException, scanSource, type Suppression } from '../src/sast.ts';
import { cyclonedx } from '../src/sbom.ts';
import { entropy, scanText } from '../src/secrets.ts';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { build, type EvidenceMapEntry, JunitFormatError, parseJunit, sourcePath } from '../src/evidence.ts';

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

test('migration (D6-03, OPS-04): tek transaction ile uyumsuz deyim up ya da down bölümünde hatadır; gövde, dize ve yorum sayılmaz', () => {
  const v = String(BASELINE + 1).padStart(4, '0');
  const file = `packages/db/migrations/${v}_ornek.sql`;
  const mig = (up: string, down = 'SELECT 1;') => `-- migrate:up\n${up}\n\n-- migrate:down\n${down}\n`;
  const hostile = (text: string) => lintMigration(file, text).filter((f) => f.rule === 'transaction-hostile');
  // Migrator birim testindeki örneklerle aynı (packages/db/test/migrator.unit.test.ts).
  for (const sql of [
    'CREATE INDEX CONCURRENTLY x_idx ON a.t (a);',
    'DROP INDEX CONCURRENTLY a.x_idx;',
    'ALTER TABLE a.p DETACH PARTITION a.p1 CONCURRENTLY;',
    'VACUUM ANALYZE a.t;',
    'ALTER SYSTEM SET work_mem = 1;',
    "ALTER TYPE a.x ADD VALUE 'b';",
    'COMMIT;',
    'CREATE FUNCTION a.f() RETURNS int LANGUAGE sql BEGIN ATOMIC SELECT 1; END;',
  ]) {
    assert.equal(hostile(mig(sql)).length, 1, sql);
    assert.equal(hostile(mig(sql))[0]?.level, 'error', sql);
  }
  assert.equal(hostile(mig('SELECT 1;', 'DROP INDEX CONCURRENTLY a.x_idx;')).length, 1, 'down bölümü de tek transaction');
  for (const sql of [
    'CREATE FUNCTION a.f() RETURNS void LANGUAGE plpgsql AS $$ BEGIN PERFORM 1; COMMIT; END $$;',
    "COMMENT ON TABLE a.t IS 'CREATE INDEX CONCURRENTLY yazmayın; BEGIN';",
    '-- CREATE INDEX CONCURRENTLY x ON a.t (a);\nSELECT 1;',
    'REFRESH MATERIALIZED VIEW CONCURRENTLY a.v;',
    "DO $$ BEGIN RAISE NOTICE 'a;b'; END $$;",
  ]) {
    assert.deepEqual(hostile(mig(sql)), [], sql);
  }
  // Satır: deyimin başladığı satır; çok satırlı gövdeden sonra da doğru.
  const text = mig('CREATE FUNCTION a.f() RETURNS void LANGUAGE plpgsql AS $$\nBEGIN\n  PERFORM 1;\nEND\n$$;\n\nCREATE INDEX CONCURRENTLY x ON a.t (a);');
  assert.equal(hostile(text)[0]?.line, 8);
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

test('taban seçimi (D2-06): CI\'da kullanılamayan taban kapıyı kısaltmaz, tam geçmişe döner; yerelde uyarıyla atlanır', () => {
  const known = 'a'.repeat(40);
  const exists = (c: string): boolean => c === known;
  const asked: string[] = [];
  const spy = (c: string): boolean => {
    asked.push(c);
    return exists(c);
  };
  assert.deepEqual(chooseBase(known, { ci: true, exists }), { mode: 'range', base: known });
  for (const value of [undefined, '', '0'.repeat(40), 'b'.repeat(40), '--output=/tmp/x', 'HEAD~1', 'a b']) {
    assert.equal(chooseBase(value, { ci: true, exists: spy }).mode, 'full', String(value));
    assert.equal(chooseBase(value, { ci: false, exists: spy }).mode, 'skip', String(value));
  }
  // Biçimi geçersiz değer git'e hiç gitmez (seçenek enjeksiyonu yok).
  assert.deepEqual([...new Set(asked)], ['b'.repeat(40)]);
  assert.equal(inCi({ CI: 'true' }), true);
  assert.equal(inCi({ GITHUB_ACTIONS: 'true' }), true);
  assert.equal(inCi({}), false);
});

test('migration geçmişi (D2-06): tabansız CI koşusunda değiştirilen ya da silinen migration hata', () => {
  const log = ['commit abc1234', 'M\tpackages/db/migrations/0003_x.sql', 'commit def5678', 'D\tpackages/db/migrations/0004_y.sql', ''].join('\n');
  const f = immutabilityHistory(log);
  assert.deepEqual(
    f.map((x) => [x.level, x.rule, x.file, x.message]),
    [
      ['error', 'immutable', 'packages/db/migrations/0003_x.sql', 'uygulanmış migration değiştirilmiş (commit abc1234)'],
      ['error', 'immutable', 'packages/db/migrations/0004_y.sql', 'uygulanmış migration silinmiş (commit def5678)'],
    ],
  );
  assert.deepEqual(immutabilityHistory(''), []);
  // İstisna yalnız tam commit + dosya eşleşince (başka dosya ya da kısa hash geçmez).
  const full = 'a'.repeat(40);
  const ex = [{ commit: full, file: 'packages/db/migrations/0003_x.sql' }];
  assert.deepEqual(immutabilityHistory(`commit ${full}\nM\tpackages/db/migrations/0003_x.sql\n`, ex), []);
  assert.equal(immutabilityHistory(`commit ${full}\nM\tpackages/db/migrations/0004_y.sql\n`, ex).length, 1);
  assert.equal(immutabilityHistory(`commit ${full.slice(0, 7)}\nM\tpackages/db/migrations/0003_x.sql\n`, ex).length, 1);
  // Gerçek depo geçmişi temiz (ekleme ve gerekçeli istisna dışında değişiklik yok). Sığ klonda (CI checks işi) geçmiş
  // görünmez; tam geçmiş CI'da security işindeki kapıda (fetch-depth 0) taranır.
  assert.deepEqual(immutabilityHistory(), []);
});

test('SAST bastırma kaydı (D2-07): kayıtsız, süresi geçmiş ve adedi aşan bastırma hata; inceleyen zorunlu; kullanılmayan kayıt uyarı', () => {
  const now = new Date('2026-12-17T00:00:00Z');
  const found: Suppression[] = [];
  scanSource('apps/api/src/a.ts', 'new Function("x"); // sast-ignore: ts-new-function sınanan bayrak\nnew Function("y"); // sast-ignore: ts-new-function ikinci', undefined, found);
  assert.deepEqual(found.map((s) => [s.rule, s.line]), [['ts-new-function', 1], ['ts-new-function', 2]]);
  const rec = (o: Partial<SastException> = {}): SastException => ({
    key: 'ts-new-function@apps/api/src/a.ts',
    reason: 'sınanan bayrak',
    reviewer: 'güvenlik incelemesi',
    expires: '2027-03-01',
    count: 2,
    ...o,
  });
  const rules = (list: SastException[]) => checkSuppressions(found, list, now).map((f) => `${f.level}:${f.rule}`);
  assert.deepEqual(rules([rec()]), []);
  assert.deepEqual(rules([]), ['error:ignore-unregistered', 'error:ignore-unregistered']);
  assert.deepEqual(rules([rec({ expires: '2026-12-01' })]), ['error:expired', 'error:ignore-unregistered', 'error:ignore-unregistered']);
  assert.deepEqual(rules([rec({ expires: '2027-12-01' })]), ['error:too-long', 'error:ignore-unregistered', 'error:ignore-unregistered']);
  assert.deepEqual(rules([rec({ count: 1 })]), ['error:ignore-count']);
  assert.deepEqual(rules([rec({ reviewer: ' ' })]), ['error:ignore-invalid-record', 'error:ignore-unregistered', 'error:ignore-unregistered']);
  assert.deepEqual(rules([rec(), rec({ key: 'ts-eval@apps/api/src/b.ts', count: 1 })]), ['warn:ignore-stale-record']);
});

test('kanıt pilotu: JUnit okunur; eşlenen test geçtiyse Geçti, düşen / atlanan / eksik test Kaldı ve hata; çıktıda hata metni yok', () => {
  const root = '/r';
  const xml = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<testsuites>',
    '\t<testcase name="AUT-02: a &amp; &quot;b&quot; &lt;c>" time="0.25" classname="test" file="/r/apps/api/dist/test/x.int.test.js"/>',
    '\t<testcase name="BUS-05 b" time="0.1" classname="test" file="/r/apps/api/dist/test/y.int.test.js">',
    '\t\t<skipped type="skipped" message="true"/>',
    '\t</testcase>',
    '\t<testcase name="BUS-05 c" time="0.1" classname="test" file="/r/apps/api/dist/test/y.int.test.js" failure="gizli@example.test">',
    '\t\t<failure type="testCodeFailure" message="gizli@example.test">yığın</failure>',
    '\t</testcase>',
    '\t<!-- tests 3 -->', '\t<!-- suites 0 -->', '\t<!-- pass 1 -->', '\t<!-- fail 1 -->',
    '\t<!-- cancelled 0 -->', '\t<!-- skipped 1 -->', '\t<!-- todo 0 -->',
    '</testsuites>',
  ].join('\n');
  const cases = parseJunit(xml, root);
  assert.deepEqual(
    cases.map((c) => [c.file, c.name, c.result, c.durationMs]),
    [
      ['apps/api/test/x.int.test.ts', 'AUT-02: a & "b" <c>', 'pass', 250],
      ['apps/api/test/y.int.test.ts', 'BUS-05 b', 'skipped', 100],
      ['apps/api/test/y.int.test.ts', 'BUS-05 c', 'fail', 100],
    ],
  );
  assert.equal(sourcePath('/r/packages/db/test/a.int.test.ts', root), 'packages/db/test/a.int.test.ts');
  const map = [
    { control: 'AUT-02', tests: [{ file: 'apps/api/test/x.int.test.ts', name: 'AUT-02: a & "b" <c>' }] },
    {
      control: 'BUS-05',
      tests: [
        { file: 'apps/api/test/y.int.test.ts', name: 'BUS-05 b' },
        { file: 'apps/api/test/y.int.test.ts', name: 'BUS-05 c' },
        { file: 'apps/api/test/y.int.test.ts', name: 'yok' },
      ],
    },
  ];
  const r = build(map, cases, { commit: 'c0ffee', env: { GITHUB_RUN_ID: '7' }, now: new Date('2026-12-17T00:00:00Z'), junit: ['api-int.xml'] });
  assert.deepEqual(r.evidence.controls.map((c) => [c.id, c.status, c.tests.map((t) => t.result)]), [
    ['AUT-02', 'Geçti', ['pass']],
    ['BUS-05', 'Kaldı', ['skipped', 'fail', 'missing']],
  ]);
  assert.deepEqual(r.findings.map((f) => f.rule), ['test-skipped', 'test-fail', 'test-missing']);
  assert.equal(r.evidence.run.id, '7');
  assert.ok(!JSON.stringify(r.evidence).includes('gizli@example.test'), 'hata metni kanıta girmez');
  // Başka dosyada aynı ad eşleşmez.
  assert.equal(build([{ control: 'X', tests: [{ file: 'apps/api/test/z.int.test.ts', name: 'BUS-05 b' }] }], cases, { commit: 'c', env: {}, now: new Date(), junit: [] }).evidence.controls[0]?.status, 'Kaldı');
});

/** Node'un özetiyle birlikte en küçük JUnit belgesi (birim testi için). */
function junit(cases: string[], sum: Partial<Record<'tests' | 'pass' | 'fail' | 'cancelled' | 'skipped' | 'todo', number>>): string {
  const all = { tests: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0, ...sum };
  return ['<?xml version="1.0" encoding="utf-8"?>', '<testsuites>', ...cases, ...Object.entries(all).map(([k, v]) => `<!-- ${k} ${v} -->`), '</testsuites>'].join('\n');
}

test('kanıt pilotu (D3-04): hata öğesi, kesik XML, tutarsız özet ve tanınmayan sonuç Geçti üretmez', () => {
  const ok = '<testcase name="t" time="0.1" classname="test" file="/r/apps/api/dist/test/x.int.test.js"/>';
  const map = [{ control: 'AUT-02', tests: [{ file: 'apps/api/test/x.int.test.ts', name: 't' }] }];
  const status = (xml: string) => build(map, parseJunit(xml, '/r'), { commit: 'c', env: {}, now: new Date(), junit: [] });
  assert.equal(status(junit([ok], { tests: 1, pass: 1 })).evidence.controls[0]?.status, 'Geçti');

  // JUnit `<error>` öğesi (ve özniteliği) hata sayılır; kanıtta Kaldı ve bulgu.
  const err = '<testcase name="t" time="0.1" classname="test" file="/r/apps/api/dist/test/x.int.test.js"><error message="patladı">yığın</error></testcase>';
  const r = status(junit([err], { tests: 1, fail: 1 }));
  assert.deepEqual([r.evidence.controls[0]?.status, r.evidence.controls[0]?.tests[0]?.result, r.findings.map((f) => f.rule)], ['Kaldı', 'error', ['test-error']]);
  assert.ok(!JSON.stringify(r.evidence).includes('patladı'));

  const rejects = (xml: string, re: RegExp) => assert.throws(() => parseJunit(xml, '/r'), (e: unknown) => e instanceof JunitFormatError && re.test(e.reason));
  // Kesik girdi: kök kapanmıyor ya da yok.
  const full = junit([ok], { tests: 1, pass: 1 });
  rejects(full.slice(0, full.indexOf('<!-- tests')), /kesik/);
  rejects(ok, /kesik/);
  rejects('', /kesik/);
  // Özet yok, tekrarlı ya da kayıtlarla tutarsız.
  rejects(['<testsuites>', ok, '</testsuites>'].join('\n'), /özet/);
  rejects(junit([ok], { tests: 1, pass: 1 }).replace('<!-- pass 1 -->', '<!-- pass 1 --><!-- pass 1 -->'), /tekrar/);
  rejects(junit([ok], { tests: 2, pass: 2 }), /örtüşmüyor/);
  rejects(junit([ok], { tests: 1, pass: 0, skipped: 1 }), /örtüşmüyor/);
  rejects(junit([ok], { tests: 1, pass: 0 }), /örtüşmüyor/);
  rejects(junit([err], { tests: 1, pass: 1 }), /örtüşmüyor/);
  // Tanınmayan sonuç türü ve gövdede düz metin geçti sayılmaz.
  rejects(junit(['<testcase name="t" time="0.1" classname="test" file="/r/apps/api/dist/test/x.int.test.js"><flaky/></testcase>'], { tests: 1, pass: 1 }), /tanınmayan/);
  rejects(junit(['<testcase name="t" time="0.1" classname="test" file="/r/apps/api/dist/test/x.int.test.js">beklenmedik</testcase>'], { tests: 1, pass: 1 }), /tanınmayan/);
  // Okunamayan test kaydı (tek tırnaklı öznitelik) sessizce düşmez.
  rejects(junit([ok, "<testcase name='t2' time='0.1'/>"], { tests: 2, pass: 2 }), /okunamayan/);
});

test('kanıt pilotu (D3-04): Node’un gerçek JUnit çıktısı iki pilot kontrolü Geçti yapar; tek düşen test Kaldı yapar', () => {
  const map = JSON.parse(readFileSync(new URL('../evidence-map.json', import.meta.url), 'utf8')) as EvidenceMapEntry[];
  const run = (failName: string | null) => {
    // macOS'ta geçici dizin bağlantıdır (/var → /private/var); Node gerçek yolu yazar.
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'kanit-')));
    try {
      const byFile = new Map<string, string[]>();
      for (const t of map.flatMap((e) => e.tests)) byFile.set(t.file, [...(byFile.get(t.file) ?? []), t.name]);
      const files: string[] = [];
      for (const [file, names] of byFile) {
        // Derlenmiş yol: apps/api/test/x.int.test.ts → apps/api/dist/test/x.int.test.js (CI'daki gibi).
        const out = join(root, file.replace('/test/', '/dist/test/').replace(/\.ts$/, '.mjs'));
        mkdirSync(dirname(out), { recursive: true });
        const body = names.map((n) => `test(${JSON.stringify(n)}, () => { ${n === failName ? "throw new Error('düştü');" : ''} });`);
        writeFileSync(out, ["import { test } from 'node:test';", ...body].join('\n'));
        files.push(out);
      }
      // Üst koşucunun NODE_TEST_CONTEXT değişkeni alt koşucuyu JUnit yerine iç biçime çevirir; CI'daki gibi bağımsız koşar.
      const env = { ...process.env };
      delete env.NODE_TEST_CONTEXT;
      const res = spawnSync(process.execPath, ['--test', '--test-reporter=junit', ...files], { cwd: root, encoding: 'utf8', env });
      const cases = parseJunit(res.stdout.replace(/\.mjs"/g, '.js"'), root);
      return build(map, cases, { commit: 'c', env: {}, now: new Date(), junit: ['api-int.xml'] }).evidence.controls.map((c) => [c.id, c.status]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };
  assert.deepEqual(run(null), [['AUT-02', 'Geçti'], ['BUS-05', 'Geçti']]);
  assert.deepEqual(run(map[1]?.tests[0]?.name ?? ''), [['AUT-02', 'Geçti'], ['BUS-05', 'Kaldı']]);
});

test('CodeQL SARIF (INP-02): yüksek ve kritik bulgu kapıyı durdurur, altı uyarı; kayıtlı bastırma bulguya bağlı; boş ya da bozuk çıktı düşer', () => {
  const RULES = [
    { id: 'js/sql-injection', shortDescription: { text: 'SQL enjeksiyonu' }, properties: { 'security-severity': '8.8', tags: ['security'] } },
    { id: 'js/log-injection', shortDescription: { text: 'Log enjeksiyonu' }, properties: { 'security-severity': '6.1', tags: ['security'] } },
    { id: 'js/unused-local-variable', shortDescription: { text: 'Kullanılmayan değişken' }, properties: { tags: ['maintainability'] } },
  ];
  const run = (results: object[], rules: object[] = RULES, over: object = {}) => ({
    tool: { driver: { name: 'CodeQL', rules: [] }, extensions: [{ name: 'codeql/javascript-queries', rules }, { name: 'codeql/javascript-all' }] },
    automationDetails: { id: '/language:javascript-typescript/' },
    invocations: [{ executionSuccessful: true }],
    results,
    ...over,
  });
  const log = (results: object[], rules: object[] = RULES, over: object = {}): SarifLog => ({ version: '2.1.0', runs: [run(results, rules, over)] as SarifLog['runs'] });
  const at = (uri: string, startLine: number) => [{ physicalLocation: { artifactLocation: { uri }, region: { startLine } } }];
  const ref = (index: number) => ({ index, toolComponent: { index: 0 } });
  const results = [
    { ruleId: 'js/sql-injection', rule: ref(0), locations: at('apps/api/src/a.ts', 12) },
    { ruleId: 'js/log-injection', locations: at('apps/api/src/b.ts', 3) },
    { ruleId: 'js/unused-local-variable', locations: at('apps/api/src/c.ts', 1) },
  ];
  const f = checkSarif([log(results)], new Set());
  assert.deepEqual(
    f.map((x) => [x.rule, x.level, x.file, x.line]),
    [
      ['js/sql-injection', 'error', 'apps/api/src/a.ts', 12],
      ['js/log-injection', 'warn', 'apps/api/src/b.ts', 3],
      ['js/unused-local-variable', 'warn', 'apps/api/src/c.ts', 1],
    ],
  );
  assert.ok(f.every((x) => !x.message.includes('SELECT')));
  // Eşik tam 7.0: durdurur.
  const seven = [{ id: 'py/path-injection', properties: { 'security-severity': '7.0', tags: ['security'] } }];
  assert.equal(checkSarif([log([{ ruleId: 'py/path-injection', rule: ref(0), locations: at('apps/ai/x.py', 9) }], seven)], new Set())[0]?.level, 'error');

  // Olumlu: tamamlanmış bulgusuz analiz ve kapsamı doğrulanmış süreli istisna geçer; özet satırı yazılır.
  const lines: string[] = [];
  assert.deepEqual(checkSarif([log([])], new Set(), { expectLanguages: ['javascript-typescript'], report: (l) => lines.push(l) }), []);
  assert.match(lines[0] ?? '', /javascript-typescript koşusu, codeql\/javascript-queries; 0 sonuç, 0 engelleyici/);
  assert.deepEqual(checkSarif([log(results.slice(0, 1))], new Set(['js/sql-injection apps/api/src/a.ts:12'])), []);
  // Olumsuz: aynı dosyada farklı konumdaki yeni yüksek bulgu istisnaya girmez; eski dosya düzeyi anahtar da geçmez.
  assert.equal(checkSarif([log([{ ...results[0], locations: at('apps/api/src/a.ts', 40) }])], new Set(['js/sql-injection apps/api/src/a.ts:12']))[0]?.level, 'error');
  assert.equal(checkSarif([log(results.slice(0, 1))], new Set(['js/sql-injection apps/api/src/a.ts']))[0]?.level, 'error');
  // Olumsuz: SARIF içi bastırma kayıtsız geçmez.
  const suppressed = [{ ...results[0], suppressions: [{ kind: 'inSource' }] }];
  assert.equal(checkSarif([log(suppressed)], new Set())[0]?.level, 'error');
  // Olumsuz: güvenlik kuralında eksik ya da geçersiz önem, kuralı bulunamayan sonuç hata.
  for (const sev of [undefined, 'yüksek', '11']) {
    const rules = [{ id: 'js/xss', properties: { ...(sev === undefined ? {} : { 'security-severity': sev }), tags: ['security'] } }];
    const [x] = checkSarif([log([{ ruleId: 'js/xss', rule: ref(0), locations: at('apps/web/x.ts', 2) }], rules)], new Set());
    assert.deepEqual([x?.level, /geçersiz önem/.test(x?.message ?? '')], ['error', true], String(sev));
  }
  assert.equal(checkSarif([log([{ ruleId: 'js/yok', locations: at('apps/web/x.ts', 2) }])], new Set())[0]?.level, 'error');

  // Tarama kanıtı: hiç çıktı, boş runs, başka üretici, sorgu paketi yok, yürütme kaydı yok ya da başarısız, başka dil.
  assert.throws(() => checkSarif([], new Set()), SarifFormatError);
  assert.throws(() => checkSarif([{ version: '2.0.0', runs: [] }], new Set()), SarifFormatError);
  assert.throws(() => checkSarif([{ version: '2.1.0', runs: [] }], new Set()), /koşusu yok/);
  assert.throws(() => checkSarif([{ version: '2.1.0', runs: [{ tool: {} }] as SarifLog['runs'] }], new Set()), /CodeQL değil/);
  assert.throws(() => checkSarif([log([], RULES, { tool: { driver: { name: 'Semgrep' } } })], new Set()), /CodeQL değil/);
  assert.throws(() => checkSarif([log([], RULES, { tool: { driver: { name: 'CodeQL' }, extensions: [{ name: 'codeql/javascript-all' }] } })], new Set()), /sorgu paketi/);
  assert.throws(() => checkSarif([log([], RULES, { invocations: undefined })], new Set()), /yürütme kaydı/);
  assert.throws(() => checkSarif([log([], RULES, { invocations: [] })], new Set()), /yürütme kaydı/);
  assert.throws(() => checkSarif([log([], RULES, { invocations: [{ executionSuccessful: false }] })], new Set()), /başarısız/);
  assert.throws(() => checkSarif([log([], RULES, { results: undefined })], new Set()), /results yok/);
  assert.throws(() => checkSarif([log([])], new Set(), { expectLanguages: ['python'] }), /beklenmeyen CodeQL kategorisi/);
  assert.throws(() => checkSarif([log([], RULES, { automationDetails: undefined })], new Set(), { expectLanguages: ['javascript-typescript'] }), /beklenmeyen/);
  assert.throws(() => checkSarif([log([])], new Set(), { expectLanguages: ['javascript-typescript', 'python'] }), /beklenen dilin CodeQL koşusu yok: python/);

  // D6-04: kural dizini kimlikle uyuşmalı; dizin listede olmalı; ruleId ile rule.id aynı olmalı.
  const bound = (r: object) => checkSarif([log([{ locations: at('apps/api/src/a.ts', 12), ...r }])], new Set())[0];
  assert.match(bound({ ruleId: 'js/sql-injection', rule: ref(1) })?.message ?? '', /kural dizini başka kuralı gösteriyor/);
  assert.equal(bound({ ruleId: 'js/sql-injection', rule: ref(1) })?.level, 'error');
  assert.match(bound({ ruleId: 'js/sql-injection', rule: ref(9) })?.message ?? '', /kural listesinde yok/);
  assert.match(bound({ ruleId: 'js/sql-injection', rule: { id: 'js/log-injection', index: 0, toolComponent: { index: 0 } } })?.message ?? '', /uyuşmuyor/);
  assert.equal(bound({ ruleId: 'js/log-injection', rule: ref(1) })?.level, 'warn', 'tutarlı dizin');
  // D6-04: önem değeri tamamen sayı ve 0–10.
  for (const [sev, level] of [['8.8abc', 'invalid'], [' 8.8', 'invalid'], ['1e1', 'invalid'], ['-1', 'invalid'], ['10.5', 'invalid'], ['10', 'error'], ['10.0', 'error'], ['7', 'error'], ['6.9', 'warn'], ['0', 'warn']] as const) {
    const rules = [{ id: 'js/xss', properties: { 'security-severity': sev, tags: ['security'] } }];
    const [x] = checkSarif([log([{ ruleId: 'js/xss', rule: ref(0), locations: at('apps/web/x.ts', 2) }], rules)], new Set());
    assert.equal(level === 'invalid' ? /geçersiz önem/.test(x?.message ?? '') : x?.level, level === 'invalid' ? true : level, sev);
  }
  // D6-04: sorgu paketi koşunun diline bağlı; bilinmeyen ya da kategorisiz dil kabul edilmez.
  const packsOf = (names: string[], category = '/language:javascript-typescript/') =>
    log([], RULES, { tool: { driver: { name: 'CodeQL', rules: [] }, extensions: names.map((name) => ({ name, rules: RULES })) }, automationDetails: { id: category } });
  assert.deepEqual(checkSarif([packsOf(['codeql/javascript-queries', 'codeql/javascript-all'])], new Set()), []);
  assert.throws(() => checkSarif([packsOf(['codeql/javascript-queries', 'baskasi/javascript-queries'])], new Set()), /izinsiz sorgu paketi: baskasi\/javascript-queries/);
  assert.throws(() => checkSarif([packsOf(['codeql/python-queries'])], new Set()), /izinsiz sorgu paketi/);
  assert.throws(() => checkSarif([packsOf(['bos-queries'])], new Set()), /izinsiz/);
  assert.deepEqual(checkSarif([packsOf(['codeql/actions-queries'], '/language:actions/')], new Set()), []);
  assert.throws(() => checkSarif([packsOf(['codeql/go-queries'], '/language:go/')], new Set()), /dili bilinmiyor/);
  assert.throws(() => checkSarif([log([], RULES, { automationDetails: undefined })], new Set()), /dili bilinmiyor/);
  // D6-04: parmak izli istisna satır kayınca da aynı bulguyu tanır; başka parmak izi ya da kural geçmez.
  const fp = (line: number, hash: string, ruleId = 'js/sql-injection') => ({ ruleId, rule: ref(ruleId === 'js/sql-injection' ? 0 : 1), locations: at('apps/api/src/a.ts', line), partialFingerprints: { primaryLocationLineHash: hash } });
  const fpAllow = new Set(['js/sql-injection apps/api/src/a.ts#9f3c2b1a0d4e5f67:1']);
  const fpLines: string[] = [];
  assert.deepEqual(checkSarif([log([fp(40, '9f3c2b1a0d4e5f67:1')])], fpAllow, { report: (l) => fpLines.push(l) }), []);
  assert.match(fpLines[0] ?? '', /1 sonuç, 0 engelleyici, 1 parmak izli/);
  assert.equal(checkSarif([log([fp(12, '0000000000000000:1')])], fpAllow)[0]?.level, 'error');
  assert.deepEqual(codeqlExceptions([{ key: 'js/sql-injection apps/api/src/a.ts#9f3c2b1a0d4e5f67:1', reason: 'r', expires: '2027-01-30', reviewed: '2026-12-10' }], new Date('2026-12-17T00:00:00Z')).problems, []);
  assert.equal(codeqlExceptions([{ key: 'js/sql-injection apps/api/src/a.ts#', reason: 'r', expires: '2027-01-30', reviewed: '2026-12-10' }], new Date('2026-12-17T00:00:00Z')).problems[0]?.rule, 'unbound');
});

test('CodeQL istisnaları (D5-05): anahtar bulguya bağlı, gözden geçirme tarihi ve en çok 180 günlük bitiş zorunlu; depodaki kayıt geçerli', () => {
  const now = new Date('2026-12-18T12:00:00Z');
  const ok = { key: 'js/sql-injection apps/api/src/a.ts:12', reason: 'gerekçe', reviewed: '2026-12-18', expires: '2027-03-01' };
  assert.deepEqual(codeqlExceptions([ok], now), { active: new Set([ok.key]), problems: [] });
  const bad = [
    { ...ok, key: 'js/sql-injection apps/api/src/a.ts' },
    { ...ok, key: 'js/sql-injection apps/api/src/a.ts:0' },
    { ...ok, reviewed: undefined },
    { ...ok, reviewed: '2027-01-01' },
    { ...ok, reviewed: '2026-01-01' },
    { ...ok, expires: '2028-01-01' },
    { ...ok, expires: '2026-12-01' },
    { ...ok, reason: '' },
  ];
  const r = codeqlExceptions(bad, now);
  assert.equal(r.active.size, 0);
  assert.deepEqual(r.problems.map((p) => p.rule), ['unbound', 'unbound', 'unreviewed', 'unreviewed', 'unreviewed', 'too-long', 'expired', 'invalid']);
  const repo = JSON.parse(readFileSync(join(ROOT, 'tools/ci-gates/codeql-exceptions.json'), 'utf8')) as CodeqlException[];
  assert.deepEqual(codeqlExceptions(repo, now).problems, []);
});

// SEC-1 çapraz test: dışa çıkış envanteri (EXT-01, ARC-01, ARC-04; 40 §14.1, §8.9).
// Kaynak koddaki her ağ çıkışı burada adıyla durur: hedefi, adresin nereden geldiği ve kontrolü. Yeni bir çıkış
// noktası envantere yazılmadan test geçmez (bileşen envanteri ile kod arasındaki fark). HTTP çıkışlarının hepsi
// yönlendirme izlemez (`redirect: 'error'`; SSRF zinciri) ve süre sınırlıdır (`signal`; RES-01).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../../../src/', import.meta.url));

/** Dosya → beklenen çıkış sayısı ve hedefi. Adresler yapılandırmada ya da kodda sabit (40 §8.9). */
const INVENTORY: Record<string, { calls: number; target: string }> = {
  'modules/assistant/ai-client.ts': { calls: 1, target: 'ai servisi (AI_SERVICE_BASE_URL; ci loopback, staging/prod https iç ağ)' },
  'platform/captcha.ts': { calls: 1, target: 'CAPTCHA siteverify (Turnstile / hCaptcha, kodda sabit; ci yalnız loopback taklit; IP gönderilmez)' },
  'platform/oidc-protocol.ts': { calls: 2, target: 'Google ve Apple token / JWKS uçları (kodda sabit) ve admin IdP (ADMIN_OIDC_*; local/ci yalnız loopback)' },
  'modules/geo/valhalla.ts': { calls: 1, target: 'routing (VALHALLA_BASE_URL; ci loopback, staging/prod https iç ağ)' },
  'modules/weather/open-meteo.ts': { calls: 1, target: 'Open-Meteo (staging/prod yalnız ticari host, kodda sabit)' },
  'modules/catalog/earthquakes.ts': { calls: 1, target: 'EMSC SeismicPortal deprem listesi (kodda sabit https host; local/ci yalnız loopback taklit; kişisel veri gitmez)' },
  'modules/notifications/sms-providers.ts': {
    calls: 1,
    target: 'SMS sağlayıcısı (Netgsm OTP ya da İleti Merkezi; kodda sabit https host; local/ci yalnız loopback taklit)',
  },
  'modules/outbound/providers/http.ts': {
    calls: 1,
    target: 'ürün sağlayıcısı (Viator; kodda sabit https host; local/ci yalnız loopback taklit)',
  },
  'cli/routing-smoke.ts': { calls: 1, target: 'operatör: Valhalla /status (loopback ya da https)' },
  'cli/routing-dataset.ts': { calls: 2, target: 'operatör: Valhalla /status ve migrator bağlantısı' },
  'cli/beta-invite.ts': { calls: 1, target: 'operatör: migrator bağlantısı' },
  'cli/admin-grant.ts': { calls: 1, target: 'operatör: migrator bağlantısı (ilk admin rolü; hedef ekrana yazılır)' },
  'cli/admin-local.ts': { calls: 1, target: 'operatör: migrator bağlantısı (yerel admin hesabı, şifre ve doğrulayıcı sıfırlama; hedef ekrana yazılır)' },
  'cli/analytics-report.ts': { calls: 1, target: 'operatör: rapor rolü bağlantısı' },
  'platform/database.ts': { calls: 1, target: 'PostgreSQL (DATABASE_URL_*; servis başına rol)' },
  'platform/valkey.ts': { calls: 1, target: 'Valkey (VALKEY_URL)' },
  'platform/worker/bull.ts': { calls: 2, target: 'Valkey kuyruk bağlantıları (VALKEY_URL)' },
};

const PRIMITIVES =
  /\bfetch\(|\bhttps?\.(?:request|get)\(|\bnet\.(?:connect|createConnection)\(|\btls\.connect\(|new WebSocket\(|\bdgram\b|new Redis\(|new (?:pg\.)?(?:Pool|Client)\(|from 'undici'|require\('undici'\)/g;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return name.endsWith('.ts') ? [path] : [];
  });
}

function scan(): Map<string, { line: number; text: string; window: string }[]> {
  const out = new Map<string, { line: number; text: string; window: string }[]>();
  for (const file of sources(SRC)) {
    const code = readFileSync(file, 'utf8');
    const lines = code.split('\n');
    lines.forEach((text, i) => {
      if (/^\s*(\/\/|\*)/.test(text)) return;
      const hits = [...text.matchAll(PRIMITIVES)].length;
      if (hits === 0) return;
      const rel = relative(SRC, file).split('\\').join('/');
      const list = out.get(rel) ?? [];
      for (let n = 0; n < hits; n++) list.push({ line: i + 1, text: text.trim(), window: lines.slice(i, i + 25).join('\n') });
      out.set(rel, list);
    });
  }
  return out;
}

test('kaynak koddaki her ağ çıkışı envanterde ve sayısı tutuyor', () => {
  const found = scan();
  const unknown = [...found.keys()].filter((f) => !(f in INVENTORY)).map((f) => `${f}: ${found.get(f)?.map((c) => c.line).join(',')}`);
  assert.deepEqual(unknown, [], 'envanterde olmayan çıkış');
  const counts = Object.entries(INVENTORY)
    .filter(([f, v]) => (found.get(f)?.length ?? 0) !== v.calls)
    .map(([f, v]) => `${f}: beklenen ${v.calls}, bulunan ${found.get(f)?.length ?? 0}`);
  assert.deepEqual(counts, []);
});

test('her HTTP çıkışı yönlendirme izlemez ve süre sınırlıdır', () => {
  const problems: string[] = [];
  for (const [file, calls] of scan()) {
    for (const c of calls.filter((x) => x.text.includes('fetch('))) {
      if (!/redirect: 'error'/.test(c.window)) problems.push(`${file}:${c.line} redirect: 'error' yok`);
      if (!/\bsignal\b/.test(c.window)) problems.push(`${file}:${c.line} signal (süre sınırı) yok`);
    }
  }
  assert.deepEqual(problems, []);
});

test('uygulama kodu ham soket ya da üçüncü taraf HTTP istemcisi kullanmaz', () => {
  const raw = [...scan()].flatMap(([file, calls]) =>
    calls.filter((c) => /net\.|tls\.|dgram|WebSocket|undici|https?\.(request|get)/.test(c.text)).map((c) => `${file}:${c.line}`),
  );
  assert.deepEqual(raw, []);
});

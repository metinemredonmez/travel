// AI servisi, api ve worker tarafı (AI-S; 42 §2; TOK-01, TOK-02, KEY-01, OPS-04): referans paketi belirlenimci ve
// imzası doğrulanır; servis JWT'si sözleşmeye uyar; yapılandırma güvensiz değerle başlamaz.
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { test } from 'node:test';
import { AiServiceClient, AiServiceUnavailable, serviceToken } from '../../src/modules/assistant/ai-client.js';
import { MASKING_DICTIONARIES } from '../../src/modules/assistant/masking-dictionaries.js';
import { buildPayload, REFERENCE_FORMAT, type ReferenceSources, seal, versionOf } from '../../src/modules/assistant/reference-package.js';
import { type ApiConfig, loadConfig, loadWorkerConfig } from '../../src/platform/config.js';
import { productionSecrets, productionUrls, useTestEnv } from '../support/env.js';

const ed = () => generateKeyPairSync('ed25519');
const pem = (k: ReturnType<typeof ed>) => k.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const sources: ReferenceSources = {
  tagVocabularyVersion: 1,
  tags: [
    { code: 'lakeside', group: 'nature', labelTr: 'Göl kenarı' },
    { code: 'calm', group: 'atmosphere', labelTr: 'Sakin' },
  ],
  districts: [{ id: '01938a30-0000-7000-8000-000000000001', province: 'İstanbul', district: 'Kadıköy' }],
  regions: [{ id: '01938a30-0000-7000-8000-000000000003', slug: 'sapanca-kartepe', name: 'Sapanca–Kartepe' }],
  holidays: [
    { id: '01938a30-0000-7000-8000-000000000032', name: 'Ramazan Bayramı', kind: 'religious', startDate: '2027-03-09', endDate: '2027-03-11' },
    { id: '01938a30-0000-7000-8000-000000000031', name: 'Yılbaşı', kind: 'national', startDate: '2027-01-01', endDate: '2027-01-01' },
  ],
};

test('referans paketi: sürüm içerikten (tarih ve sıradan bağımsız); imza ham payload üzerinde', () => {
  const a = buildPayload(sources, new Date('2026-12-17T02:35:00Z'));
  const b = buildPayload({ ...sources, tags: [...sources.tags].reverse(), holidays: [...sources.holidays].reverse() }, new Date('2026-12-18T02:35:00Z'));
  assert.equal(a.version, b.version);
  assert.match(a.version, /^[0-9a-f]{16}$/);
  const changed = buildPayload({ ...sources, regions: [] }, new Date('2026-12-17T02:35:00Z'));
  assert.notEqual(changed.version, a.version);

  const key = ed();
  const envelope = seal(a.payload, key.privateKey);
  const parsed = JSON.parse(envelope) as { format: string; payload: string; signature: string };
  assert.equal(parsed.format, REFERENCE_FORMAT);
  const payload = Buffer.from(parsed.payload, 'base64');
  assert.ok(verify(null, payload, key.publicKey, Buffer.from(parsed.signature, 'base64')));
  assert.ok(!verify(null, payload, ed().publicKey, Buffer.from(parsed.signature, 'base64')));
  const body = JSON.parse(payload.toString('utf8')) as Record<string, unknown>;
  assert.deepEqual(Object.keys(body).sort(), ['districts', 'generatedAt', 'holidays', 'masking', 'regions', 'schema', 'tagVocabularyVersion', 'tags', 'version']);
  assert.deepEqual(body.masking, MASKING_DICTIONARIES);
  assert.equal(body.schema, 2);
  assert.deepEqual((body.holidays as { name: string }[]).map((h) => h.name), ['Yılbaşı', 'Ramazan Bayramı'], 'başlangıca göre');
  assert.equal(versionOf(envelope, key.privateKey), a.version);
  assert.equal(versionOf('{bozuk', key.privateKey), null);
  // Anahtar değişince eski imza geçersizdir: paket "değişmedi" sayılmaz, yeniden yazılır (KEY-01).
  assert.equal(versionOf(envelope, generateKeyPairSync('ed25519').privateKey), null);
});

test('maskeleme sözlükleri: tekrarsız; belirsiz adlar ayrı; sözlükler kesişmez', () => {
  const fold = (s: string) => s.replace(/I/g, 'ı').replace(/İ/g, 'i').toLowerCase();
  for (const list of [MASKING_DICTIONARIES.names, MASKING_DICTIONARIES.ambiguousNames, MASKING_DICTIONARIES.health, MASKING_DICTIONARIES.special]) {
    assert.equal(new Set(list.map(fold)).size, list.length);
  }
  const names = new Set(MASKING_DICTIONARIES.names.map(fold));
  assert.deepEqual(MASKING_DICTIONARIES.ambiguousNames.filter((n) => names.has(fold(n))), []);
});

test('servis JWT: EdDSA, typ=svc+jwt, kid=iss, aud=ai, ≤ 60 sn, rastgele jti, tek kapsam; rezervasyon yalnız verilince', () => {
  const key = ed();
  const now = new Date('2026-12-17T10:00:00Z');
  const token = serviceToken(key.privateKey, 'api', 'ai:mask', now);
  const [h, c, s] = token.split('.') as [string, string, string];
  assert.ok(verify(null, Buffer.from(`${h}.${c}`), key.publicKey, Buffer.from(s, 'base64url')));
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url').toString()), { alg: 'EdDSA', typ: 'svc+jwt', kid: 'api' });
  const claims = JSON.parse(Buffer.from(c, 'base64url').toString()) as Record<string, unknown>;
  assert.equal(claims.iss, 'api');
  assert.equal(claims.aud, 'ai');
  assert.equal(claims.scope, 'ai:mask');
  assert.equal((claims.exp as number) - (claims.iat as number), 30);
  assert.match(claims.jti as string, /^[A-Za-z0-9_-]{24}$/);
  assert.equal('rsv' in claims, false);
  const other = JSON.parse(Buffer.from(serviceToken(key.privateKey, 'api', 'ai:mask', now).split('.')[1] as string, 'base64url').toString()) as {
    jti: string;
  };
  assert.notEqual(other.jti, claims.jti);
  const reserved = serviceToken(key.privateKey, 'worker', 'ai:summarize', now, { rsv: 'r', maxCostMicros: 10 });
  const rc = JSON.parse(Buffer.from(reserved.split('.')[1] as string, 'base64url').toString()) as Record<string, unknown>;
  assert.deepEqual([rc.iss, rc.rsv, rc.maxCostMicros], ['worker', 'r', 10]);
});

test('yapılandırma: AI servisi adres + Ed25519 anahtar birlikte; ci yalnız yerel, üretim yalnız https; anahtarlar ayrı', () => {
  useTestEnv();
  const env = { ...process.env };
  const svc = pem(ed());
  const ref = pem(ed());
  assert.equal(loadConfig(env).aiService, null);
  const ok = loadConfig({ ...env, AI_SERVICE_URL: 'http://127.0.0.1:8000', AI_SVC_JWT_PRIVATE_KEY: svc.replace(/\n/g, '\\n') }).aiService;
  assert.equal(ok?.baseUrl, 'http://127.0.0.1:8000');
  assert.equal(ok?.signingKey.asymmetricKeyType, 'ed25519');
  assert.throws(() => loadConfig({ ...env, AI_SERVICE_URL: 'http://127.0.0.1:8000' }), /birlikte/);
  assert.throws(() => loadConfig({ ...env, AI_SVC_JWT_PRIVATE_KEY: svc }), /birlikte/);
  assert.throws(() => loadConfig({ ...env, AI_SERVICE_URL: 'http://10.0.0.5:8000', AI_SVC_JWT_PRIVATE_KEY: svc }), /yerel adres/);
  assert.throws(() => loadConfig({ ...env, AI_SERVICE_URL: 'http://127.0.0.1:8000/x', AI_SVC_JWT_PRIVATE_KEY: svc }), /AI_SERVICE_URL/);
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  assert.throws(() => loadConfig({ ...env, AI_SERVICE_URL: 'http://127.0.0.1:8000', AI_SVC_JWT_PRIVATE_KEY: ec }), /Ed25519/);
  assert.throws(
    () => loadConfig({ ...env, AI_SERVICE_URL: 'http://127.0.0.1:8000', AI_SVC_JWT_PRIVATE_KEY: svc, AI_REFERENCE_SIGNING_KEY: svc }),
    /aynı olamaz/,
  );
  const staging = { ...env, ...productionSecrets(), ...productionUrls(), APP_PROFILE: 'staging', WEB_ORIGINS: 'https://ornek.app', APP_PUBLIC_ORIGIN: 'https://ornek.app', ROUTING_PROVIDER: 'disabled' };
  assert.throws(() => loadConfig({ ...staging, AI_SERVICE_URL: 'http://ai.internal:8000', AI_SVC_JWT_PRIVATE_KEY: svc }), /https/);
  assert.equal(loadConfig({ ...staging, AI_SERVICE_URL: 'https://ai.internal:8443', AI_SVC_JWT_PRIVATE_KEY: svc }).aiService?.baseUrl, 'https://ai.internal:8443');

  assert.deepEqual(loadWorkerConfig(env).aiReference, { transport: 'none' });
  const file = loadWorkerConfig({ ...env, AI_REFERENCE_TRANSPORT: 'file', AI_REFERENCE_DIR: '/tmp/travel-ai-ref', AI_REFERENCE_SIGNING_KEY: ref }).aiReference;
  assert.equal(file.transport, 'file');
  assert.throws(() => loadWorkerConfig({ ...env, AI_REFERENCE_TRANSPORT: 'file', AI_REFERENCE_DIR: 'goreli', AI_REFERENCE_SIGNING_KEY: ref }), /mutlak/);
  assert.throws(() => loadWorkerConfig({ ...env, AI_REFERENCE_TRANSPORT: 'file', AI_REFERENCE_DIR: '/tmp/x' }), /AI_REFERENCE_SIGNING_KEY/);
  assert.throws(() => loadWorkerConfig({ ...env, AI_REFERENCE_TRANSPORT: 's3' }), /Desteklenmeyen/);
  assert.throws(
    () => loadWorkerConfig({ ...env, AI_REFERENCE_TRANSPORT: 'file', AI_REFERENCE_DIR: '/tmp/x', AI_REFERENCE_SIGNING_KEY: ref, AI_SVC_JWT_PRIVATE_KEY: ref }),
    /aynı olamaz/,
  );
});

test('istemci: yapılandırılmamış ya da erişilemeyen AI servisi AiServiceUnavailable (form geri dönüşü)', async () => {
  const none = new AiServiceClient({ aiService: null } as ApiConfig);
  assert.equal(none.configured, false);
  await assert.rejects(none.mask('merhaba'), (e: unknown) => e instanceof AiServiceUnavailable && e.reason === 'unavailable');
  const closed = new AiServiceClient({ aiService: { baseUrl: 'http://127.0.0.1:9', signingKey: ed().privateKey } } as ApiConfig);
  await assert.rejects(closed.mask('merhaba'), (e: unknown) => e instanceof AiServiceUnavailable && e.reason === 'unavailable');
});

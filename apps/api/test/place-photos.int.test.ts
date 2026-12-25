// Tesis fotoğrafı uçtan uca (PLC-01 AC3; FIL-01, FIL-04, AZ-02, AZ-04): kartta kapak, ayrıntıda hepsi; dosya yalnız yayındayken ve yalnız
// yayın boylarıyla verilir. Kaldırılan fotoğraf, kapanan tesis ve kanıt belgesi aynı 404'ü alır. Gerçek PostgreSQL + Valkey.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { FileMediaStore, variantKeyOf } from '../src/modules/media/media-store.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

const validate = responseValidator(loadSpec('43-openapi.yaml'));
let app: NestExpressApplication;
let base = '';
let root = '';
let store: FileMediaStore;

async function* one(b: Uint8Array): AsyncGenerator<Uint8Array> {
  yield await Promise.resolve(b);
}
const get = (path: string, headers: Record<string, string> = {}): Promise<Response> => fetch(`${base}${path}`, { headers });
async function json<T>(path: string): Promise<T> {
  const r = await get(path);
  assert.equal(r.status, 200, path);
  return (await r.json()) as T;
}
const place = (id: string) => json<Schemas['PlaceDetail']>(`/v1/places/${id}`);
async function gone(path: string): Promise<void> {
  const r = await get(path);
  assert.deepEqual([r.status, ((await r.json()) as { code: string }).code], [404, 'not-found'], path);
  assert.doesNotMatch(r.headers.get('cache-control') ?? '', /public/u, 'yokluk ara belleğe alınmaz');
}

/** Temiz bir dosya; `published` ise tesisin yayındaki fotoğrafı olur. Her boyun içeriği adını taşır. */
async function addPhoto(placeId: string, o: { cover?: boolean; order: number; alt: string; kind?: 'place_photo' | 'license_evidence' }): Promise<{ id: string; key: string }> {
  const id = uuidv7();
  const kind = o.kind ?? 'place_photo';
  const hex = createHash('sha256').update(id).digest('hex').slice(0, 48);
  const key = `${hex.slice(0, 2)}/${hex}.jpg`;
  await asOwner(
    `INSERT INTO media.media (id, kind, quarantine_key, uploaded_by_admin_id, place_id, declared_mime, extension, size_bytes, sha256, rights_source)
     VALUES ($1, $2, $3, $4, $5, 'image/jpeg', 'jpg', 100, $6, $7)`,
    [id, kind, `q-${hex}`, S.adminSubmitter, placeId, createHash('sha256').update(key).digest(), kind === 'place_photo' ? 'own' : null],
  );
  await asOwner(
    `UPDATE media.media SET state = 'clean', final_key = $2, final_prefix = $3, sniffed_mime = 'image/jpeg', exif_stripped = true, width = 4000, height = 3000,
       scanned_at = now(), processed_at = now() WHERE id = $1`,
    [id, key, kind === 'place_photo' ? 'public' : 'private'],
  );
  const bucket = kind === 'place_photo' ? 'media' : 'evidence';
  for (const size of ['small', 'large'] as const) await (await store.stage(bucket, variantKeyOf(key, size), one(Buffer.from(`${o.alt}-${size}`)), 1_000)).commit();
  await (await store.stage(bucket, key, one(Buffer.from('ASIL-DOSYA')), 1_000)).commit();
  if (kind === 'place_photo') {
    await asOwner(
      `INSERT INTO catalog.place_media (place_id, media_id, sort_order, is_cover, alt_text, credit, added_by_admin_id) VALUES ($1, $2, $3, $4, $5, 'Foto: deneme', $6)`,
      [placeId, id, o.order, o.cover ?? false, o.alt, S.adminSubmitter],
    );
  }
  return { id, key };
}

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  root = await mkdtemp(join(tmpdir(), 'travel-photos-int-'));
  store = new FileMediaStore(root, 0);
  useTestEnv({ MEDIA_STORE_DIR: root });
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

after(async () => {
  await app.close();
  await rm(root, { recursive: true, force: true });
});

test('kapak kartta ve listede, hepsi ayrıntıda; iki boy WebP olarak iner, ETag 304 döner', async () => {
  const second = await addPhoto(S.placeGlamping, { order: 1, alt: 'Göl' });
  const cover = await addPhoto(S.placeGlamping, { order: 2, alt: 'Çadır', cover: true });
  const detail = await place(S.placeGlamping);
  assert.deepEqual(validate('#/components/schemas/PlaceDetail', { ...detail }), []);
  assert.deepEqual(detail.media.map((m) => [m.id, m.alt, m.credit]), [[cover.id, 'Çadır', 'Foto: deneme'], [second.id, 'Göl', 'Foto: deneme']]);
  assert.equal(detail.heroMedia?.id, cover.id);
  const list = await json<{ items: Schemas['PlaceCard'][] }>('/v1/places?limit=50');
  const heroes = new Map(list.items.map((c) => [c.id, c.heroMedia?.id ?? null]));
  assert.equal(heroes.get(S.placeGlamping), cover.id);
  assert.equal(heroes.get(S.placeBungalow), null);
  assert.ok(!JSON.stringify(detail).includes(cover.key), 'depo anahtarı yanıtta yok');

  for (const [url, text] of [[detail.heroMedia?.url, 'Çadır-large'], [detail.heroMedia?.thumbUrl, 'Çadır-small']] as const) {
    const r = await get(url ?? '');
    assert.equal(r.status, 200);
    assert.equal(await r.text(), text);
    assert.deepEqual(
      ['content-type', 'cache-control', 'x-content-type-options', 'content-security-policy'].map((h) => r.headers.get(h)),
      ['image/webp', 'public, max-age=300', 'nosniff', "default-src 'none'; sandbox"],
    );
    const again = await get(url ?? '', { 'if-none-match': r.headers.get('etag') ?? '' });
    assert.deepEqual([again.status, await again.text()], [304, '']);
  }
});

test('yayında olmayan hiçbir dosya verilmez: kanıt, taslak, kaldırılan fotoğraf, kapanan tesis, bilinmeyen boy (AZ-04, FIL-04)', async () => {
  const photo = await addPhoto(S.placeCafe, { order: 0, alt: 'Kafe', cover: true });
  const path = `/v1/photos/${photo.id}`;
  const etag = (await get(`${path}/small`)).headers.get('etag') ?? '';
  const evidence = await addPhoto(S.placeCafe, { order: 0, alt: 'Kanıt', kind: 'license_evidence' });
  await gone(`/v1/photos/${evidence.id}/large`);
  for (const bad of [`${path}/original`, `${path}/constructor`, `/v1/photos/${uuidv7()}/small`, '/v1/photos/bozuk/small']) await gone(bad);
  assert.equal((await get(`${path}/small?w=9999`)).status, 422);

  // Boy dosyası yoksa asıl dosyaya düşülmez.
  await store.remove('media', variantKeyOf(photo.key, 'large'));
  await gone(`${path}/large`);

  // Tesis yayından kalkınca elindeki etiketle bile alınamaz.
  await asOwner(`UPDATE catalog.place SET status = 'suspended', suspension_reason = 'ops', suspended_at = now() WHERE id = $1`, [S.placeCafe]);
  assert.equal((await get(`${path}/small`, { 'if-none-match': etag })).status, 404);
  await asOwner(`UPDATE catalog.place SET status = 'published', suspension_reason = NULL, suspended_at = NULL WHERE id = $1`, [S.placeCafe]);
  assert.equal((await get(`${path}/small`)).status, 200);

  // Yayından çıkarılan fotoğraf ayrıntıda da yok.
  await asOwner('DELETE FROM catalog.place_media WHERE media_id = $1', [photo.id]);
  await gone(`${path}/small`);
  assert.deepEqual((await place(S.placeCafe)).media, []);
});

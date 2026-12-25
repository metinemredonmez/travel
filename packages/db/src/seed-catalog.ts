// Yönetim panelinin tesis, belge ve medya ekranları için örnek veri (ADM-01, ADM-02, ADM-03: A-02…A-05, A-07).
// Yalnız `local` ve `ci`; `seed-operations.ts` çağırır, `seed-synthetic.ts` ile aynı transaction'da çalışır. Bütün satırlar
// `is_synthetic` tesislere bağlıdır: yeniden yükleme tesisle birlikte siler.
//
// Her durum en az bir kez görünür: taslak (eksikli ve tam), onayda, yayında (bekleyen değişiklikle), askıda, arşivde;
// belge bekliyor, geçerli, süresi yaklaşan, süresi geçmiş, geçersiz; medya bekliyor, temiz, reddedilmiş, hakkı gözden
// geçirilecek. Örnek görüntüler burada üretilir (gerçek bir yerin ya da belgenin fotoğrafı değildir).
import { createHash } from 'node:crypto';
import { chmod, mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { observedSource, type SeedQuery as Q, SYNTHETIC_IDS as S } from './seed-synthetic.ts';

const id = (n: number): string => `01900000-0000-7000-8001-${(0x40_0000 + n).toString(16).padStart(12, '0')}`;

export const SAMPLE_IDS = {
  /** Taslak: kaynak, ünite ve doğrulanmış iletişim eksik. */
  placeIncomplete: id(0x01),
  /** Onayda; belgesi doğrulama bekliyor, kanıt dosyası hazır. */
  placeLicensePending: id(0x02),
  /** Onayda; hiçbir eksiği yok, onaylanabilir. */
  placeReady: id(0x03),
  /** Taslak; revizyonu reddedildi, belgesi geçersiz bulundu. */
  placeRejected: id(0x04),
  /** Askıda; belgesinin süresi geçti. */
  placeSuspended: id(0x05),
  /** Arşivde. */
  placeArchived: id(0x06),
} as const;
const P = SAMPLE_IDS;
const NOTE = 'Doğanın içinde, sakin bir tesis.';

interface SamplePlace {
  id: string;
  category: 'accommodation' | 'activity' | 'food' | 'poi';
  subtype: string;
  name: string;
  slug: string;
  region: string;
  district: string;
  lat: number;
  lon: number;
  description: string | null;
  tags: string[];
  capacity?: number;
  water?: { body: 'lake' | 'sea' | 'river'; distanceM: number };
  booking?: { depositPercent: number; depositDueDays: number; freeCancellationDays: number };
  units?: { id: string; name: string; unitType: string; adults: number; children: number; count: number }[];
  experiences?: { id: string; name: string; durationMin: number; minAge: number }[];
  phone: { id: string; value: string; verified: boolean };
  license?: { type: string; number: string };
  /** Kaynağı yazılmamış alanlar (yayın eksiği örneği). */
  unsourced?: string[];
}

const PLACES: SamplePlace[] = [
  {
    id: P.placeIncomplete, category: 'accommodation', subtype: 'bungalow', name: 'Yamaç Bungalov', slug: 'test-yamac-bungalov',
    region: S.regionSapancaKartepe, district: S.districtSapanca, lat: 40.676, lon: 30.24, description: null, tags: ['forest', 'quiet'],
    phone: { id: id(0x21), value: '+900000000011', verified: false }, unsourced: ['/tags', '/location'],
  },
  {
    id: P.placeLicensePending, category: 'accommodation', subtype: 'campsite', name: 'Dere Kenarı Kampı', slug: 'test-dere-kenari-kampi',
    region: S.regionSapancaKartepe, district: S.districtKartepe, lat: 40.665, lon: 30.09, description: NOTE,
    tags: ['campfire', 'forest', 'shower_wc', 'tent_pitch'], capacity: 40, water: { body: 'river', distanceM: 60 },
    booking: { depositPercent: 25, depositDueDays: 3, freeCancellationDays: 7 },
    units: [{ id: id(0x31), name: 'Çadır yeri', unitType: 'tent_pitch', adults: 4, children: 2, count: 10 }],
    phone: { id: id(0x22), value: '+900000000012', verified: true }, license: { type: 'simple_accommodation', number: 'SYN-000012' },
  },
  {
    id: P.placeReady, category: 'activity', subtype: 'atv', name: 'Tepe ATV Turu', slug: 'test-tepe-atv-turu',
    region: S.regionSapancaKartepe, district: S.districtKartepe, lat: 40.71, lon: 30.07, description: NOTE, tags: ['atv', 'forest'],
    experiences: [{ id: id(0x32), name: '2 saatlik tur', durationMin: 120, minAge: 16 }],
    phone: { id: id(0x23), value: '+900000000013', verified: true },
  },
  {
    id: P.placeRejected, category: 'accommodation', subtype: 'bungalow', name: 'Orman İçi Bungalov', slug: 'test-orman-ici-bungalov',
    region: S.regionIgneada, district: S.districtDemirkoy, lat: 41.88, lon: 27.94, description: NOTE, tags: ['forest', 'quiet'], capacity: 8,
    units: [{ id: id(0x33), name: 'Orman evi', unitType: 'bungalow', adults: 4, children: 0, count: 2 }],
    phone: { id: id(0x24), value: '+900000000014', verified: true }, license: { type: 'tourism_operation', number: 'SYN-000014' },
  },
  {
    id: P.placeSuspended, category: 'accommodation', subtype: 'campsite', name: 'Sahil Kampı', slug: 'test-sahil-kampi',
    region: S.regionIgneada, district: S.districtDemirkoy, lat: 41.89, lon: 27.99, description: NOTE, tags: ['campfire', 'seaside'], capacity: 60,
    water: { body: 'sea', distanceM: 80 },
    units: [{ id: id(0x34), name: 'Sahilde çadır yeri', unitType: 'tent_pitch', adults: 4, children: 2, count: 15 }],
    phone: { id: id(0x25), value: '+900000000015', verified: true }, license: { type: 'simple_accommodation', number: 'SYN-000015' },
  },
  {
    id: P.placeArchived, category: 'food', subtype: 'cafe', name: 'Kapanan Kafe', slug: 'test-kapanan-kafe',
    region: S.regionSapancaKartepe, district: S.districtSapanca, lat: 40.69, lon: 30.26, description: NOTE, tags: ['lakeside'],
    phone: { id: id(0x26), value: '+900000000016', verified: true },
  },
];

/** `catalog.place_document` ile aynı biçim. */
function documentOf(p: SamplePlace): Record<string, unknown> {
  const filled = ['/name', '/location', '/district', '/tags', ...(p.description === null ? [] : ['/description']),
    ...(p.capacity === undefined ? [] : ['/capacityTotal']), ...(p.water === undefined ? [] : ['/water']),
    ...(p.booking === undefined ? [] : ['/bookingPolicy'])].filter((f) => !(p.unsourced ?? []).includes(f));
  const source = observedSource('phone', 6);
  return {
    name: p.name, slug: p.slug, subtype: p.subtype, districtId: p.district, description: p.description, addressText: null,
    location: { lat: p.lat, lon: p.lon }, tags: p.tags, petPolicy: null, capacityTotal: p.capacity ?? null, water: p.water ?? null,
    bookingPolicy: p.booking ?? null, sources: Object.fromEntries(filled.map((f) => [f, source])),
    units: (p.units ?? []).map((u) => ({ id: u.id, name: u.name, unitType: u.unitType, capacityAdults: u.adults, capacityChildren: u.children, count: u.count, source, tags: [], version: 1 })),
    experiences: (p.experiences ?? []).map((e) => ({ id: e.id, name: e.name, durationMin: e.durationMin, minAge: e.minAge, source, tags: [], version: 1 })),
    seasons: [],
    contactChannels: [{ id: p.phone.id, type: 'phone', value: p.phone.value, verifiedAt: p.phone.verified ? source.observedAt : null, version: 1 }],
    photos: [],
  };
}

// ---- Örnek görüntüler ----

type Rgb = readonly [number, number, number];
export interface SampleMedia {
  id: string;
  kind: 'place_photo' | 'license_evidence' | 'rights_document' | 'business_document';
  place?: string;
  /** Yalnız işletme belgesinde: yükleyen kullanıcı. */
  uploader?: string;
  /** Kaç saat önce açıldı. */
  hoursAgo: number;
  /** `waiting`: bilet alındı, dosya gelmedi; `pending`: dosya karantinada, tarama bekliyor (worker çalışıyorsa sonuçlandırır). */
  state: 'waiting' | 'pending' | 'clean' | 'rejected';
  reason?: string;
  rights?: { source: 'own' | 'owner_written_permission' | 'business_declaration'; document?: string; credit?: string; reviewInDays?: number };
  sky?: Rgb;
}
const M = { cover: id(0x41), second: id(0x42), permission: id(0x43), cafe: id(0x44), mismatch: id(0x45), dimensions: id(0x46), waiting: id(0x47), scanning: id(0x4b), evidenceReady: id(0x48), evidenceInvalid: id(0x49), evidenceExpired: id(0x4a) } as const;
/** Hak belgesi, ona dayanan fotoğraftan önce gelir. */
const MEDIA: SampleMedia[] = [
  { id: M.permission, kind: 'rights_document', place: S.placeBungalow, hoursAgo: 130, state: 'clean' },
  { id: M.cover, kind: 'place_photo', place: S.placeBungalow, hoursAgo: 126, state: 'clean', rights: { source: 'own' }, sky: [244, 214, 190] },
  { id: M.second, kind: 'place_photo', place: S.placeBungalow, hoursAgo: 125, state: 'clean', rights: { source: 'owner_written_permission', document: M.permission, credit: 'İşletme', reviewInDays: -3 }, sky: [250, 226, 176] },
  { id: M.cafe, kind: 'place_photo', place: S.placeCafe, hoursAgo: 5, state: 'clean', rights: { source: 'own' }, sky: [238, 200, 196] },
  { id: M.mismatch, kind: 'place_photo', place: S.placeCafe, hoursAgo: 6, state: 'rejected', reason: 'signature_mismatch', rights: { source: 'own' } },
  { id: M.dimensions, kind: 'place_photo', place: S.placeGlamping, hoursAgo: 30, state: 'rejected', reason: 'dimensions', rights: { source: 'own' } },
  { id: M.waiting, kind: 'place_photo', place: S.placeGlamping, hoursAgo: 0, state: 'waiting', rights: { source: 'own' } },
  { id: M.scanning, kind: 'place_photo', place: P.placeIncomplete, hoursAgo: 0, state: 'pending', rights: { source: 'own' }, sky: [246, 220, 205] },
  { id: M.evidenceReady, kind: 'license_evidence', place: P.placeLicensePending, hoursAgo: 20, state: 'clean' },
  { id: M.evidenceInvalid, kind: 'license_evidence', place: P.placeRejected, hoursAgo: 70, state: 'clean' },
  { id: M.evidenceExpired, kind: 'license_evidence', place: P.placeSuspended, hoursAgo: 200 * 24, state: 'clean' },
];

function png(width: number, height: number, pixel: (x: number, y: number) => Rgb): Buffer {
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) rows.set(pixel(x, y), y * (width * 3 + 1) + 1 + x * 3);
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

/** Fotoğraf yerine: düz gökyüzü ve üç tepe. Belge yerine: satırları çizgi olan boş sayfa. */
function sampleImage(m: SampleMedia): { width: number; height: number; bytes: Buffer } {
  if (m.kind === 'place_photo') {
    const [width, height] = [960, 640];
    const sky = m.sky ?? [240, 215, 200];
    const hills: readonly (readonly [number, number, number, Rgb])[] = [[0.52, 0.1, 1.3, [206, 150, 128]], [0.66, 0.08, 2.1, [168, 104, 92]], [0.82, 0.05, 3.2, [110, 66, 66]]];
    return {
      width, height,
      bytes: png(width, height, (x, y) => hills.reduce<Rgb>((c, [base, swing, freq, color]) => (y / height > base + swing * Math.sin((x / width) * freq * Math.PI) ? color : c), sky)),
    };
  }
  const [width, height] = [640, 900];
  return {
    width, height,
    bytes: png(width, height, (x, y) => (x > 60 && x < (y % 120 < 60 ? 580 : 430) && y > 80 && y < 820 && y % 30 < 4 ? [150, 140, 136] : [252, 250, 248])),
  };
}

const keyOf = (label: string, m: SampleMedia): string => {
  const hex = createHash('sha256').update(`synthetic-${label}-${m.id}`).digest('hex').slice(0, 48);
  return `${hex.slice(0, 2)}/${hex}`;
};

/** `seed-synthetic.ts` içindeki doğrulanmış belgelerin kanıt satırları: kaydı orada, örnek dosyası burada. */
const LEAN_EVIDENCE: SampleMedia = { id: 'seed-synthetic', kind: 'license_evidence', place: S.placeBungalow, hoursAgo: 0, state: 'clean' };
const LEAN_EVIDENCE_KEYS = [1, 2, 3].map((n) => `private/synthetic/evidence-${n}.png`);

/** Temiz ve taranmayı bekleyen örnek görüntüler, panelin okuduğu depo düzeninde (`<kök>/<alan>/<anahtar>`; api `media-store.ts`). */
export async function writeSampleMedia(root: string, more: readonly SampleMedia[]): Promise<number> {
  const files = [...MEDIA, ...more].filter((m) => m.state === 'clean' || m.state === 'pending').map((m) => ({
    path: m.state === 'pending' ? join('quarantine', keyOf('quarantine', m)) : join(m.kind === 'place_photo' ? 'media' : 'evidence', `${keyOf('final', m)}.png`),
    bytes: sampleImage(m).bytes,
  }));
  files.push(...LEAN_EVIDENCE_KEYS.map((key) => ({ path: join('evidence', key), bytes: sampleImage(LEAN_EVIDENCE).bytes })));
  for (const f of files) {
    const target = join(root, f.path);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await writeFile(`${target}.seed`, f.bytes, { mode: 0o600 });
    await chmod(`${target}.seed`, 0o600);
    await rename(`${target}.seed`, target);
  }
  return files.length;
}

export async function seedCatalogSamples(q: Q): Promise<void> {
  for (const p of PLACES) {
    await q(
      `INSERT INTO catalog.place (id, region_id, district_id, category, subtype, name, slug, location, is_synthetic, created_by_admin_id, updated_by_admin_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, ext.ST_GeogFromText($8), true, $9, $9)`,
      [p.id, p.region, p.district, p.category, p.subtype, p.name, p.slug, `SRID=4326;POINT(${String(p.lon)} ${String(p.lat)})`, S.adminSubmitter],
    );
    const license = p.license === undefined ? null : JSON.stringify({ licenseType: p.license.type, licenseNumber: p.license.number, normalized: p.license.number, holderName: 'Örnek İşletme' });
    await q(
      `INSERT INTO catalog.place_draft (place_id, document, license, license_entered_by_admin_id, editor_ids, updated_by_admin_id)
       VALUES ($1, $2, $3::jsonb, CASE WHEN $3::jsonb IS NULL THEN NULL ELSE $4::uuid END, ARRAY[$4::uuid], $4)`,
      [p.id, JSON.stringify(documentOf(p)), license, S.adminSubmitter],
    );
  }
  for (const m of MEDIA) await insertMedia(q, m);

  // Bungalovun yayındaki iki fotoğrafı.
  await q(
    `INSERT INTO catalog.place_media (place_id, media_id, sort_order, is_cover, alt_text, credit, added_by_admin_id)
     VALUES ($1, $2, 0, true, 'Çizim: tepeler ve gün batımı', NULL, $4), ($1, $3, 1, false, 'Çizim: tepeler, sabah', 'İşletme', $4)`,
    [S.placeBungalow, M.cover, M.second, S.adminSubmitter],
  );
  await q('UPDATE catalog.place_draft SET document = catalog.place_document(place_id) WHERE place_id = $1', [S.placeBungalow]);
  // Taranmayı bekleyen fotoğraf eksik taslağın içindedir: yayın eksikleri arasında görünür.
  await q(
    `UPDATE catalog.place_draft SET document = document || jsonb_build_object('photos', jsonb_build_array(jsonb_build_object('mediaId', $2::uuid, 'alt', NULL, 'credit', NULL, 'sortOrder', 0)))
      WHERE place_id = $1`,
    [P.placeIncomplete, M.scanning],
  );

  const evidence = sampleImage(LEAN_EVIDENCE);
  await q(
    `UPDATE media.media SET size_bytes = $2, sha256 = $3, width = $4, height = $5, uploaded_by_admin_id = $6, uploaded_at = created_at WHERE final_key = ANY($1::text[])`,
    [LEAN_EVIDENCE_KEYS, evidence.bytes.length, createHash('sha256').update(evidence.bytes).digest(), evidence.width, evidence.height, S.adminVerifier],
  );

  await licenses(q);
  await revisions(q);

  // Taslaktaki ünitenin fiyat gözlemi (yayında olmayan ünite `draft` satırıyla durur).
  await q(
    `INSERT INTO catalog.unit (id, place_id, name, unit_type, capacity_adults, capacity_children, count, status)
     VALUES ($1, $2, 'Çadır yeri', 'tent_pitch', 4, 2, 10, 'draft')`,
    [id(0x31), P.placeLicensePending],
  );
  await q(
    `INSERT INTO catalog.price_observation (subject_type, unit_id, root_place_id, amount_kurus, basis, day_type, valid_from, valid_to, observed_at, source, observed_by_admin_id)
     VALUES ('unit', $1, $2, 55500, 'per_unit_night', 'any', current_date - 6, current_date + 180, now() - interval '6 days', 'phone', $3)`,
    [id(0x31), P.placeLicensePending, S.adminSubmitter],
  );
  await freshness(q);
}

export async function insertMedia(q: Q, m: SampleMedia): Promise<void> {
  const image = sampleImage(m);
  await q(
    `INSERT INTO media.media (id, kind, quarantine_key, uploaded_by_admin_id, place_id, declared_mime, extension, size_bytes, sha256, rights_source,
       rights_document_media_id, rights_note, review_due_at, created_at, uploaded_at, upload_expires_at, uploader_kind, uploaded_by_user_id)
     VALUES ($1, $2, $3, $4, $5, 'image/png', 'png', $6, $7, $8, $9, $10, now() + make_interval(days => $11), now() - make_interval(hours => $12),
             CASE WHEN $13::boolean THEN now() - make_interval(hours => $12) END, now() - make_interval(hours => $12) + interval '1 hour',
             CASE WHEN $14::uuid IS NULL THEN 'admin' ELSE 'business' END, $14)`,
    // Kanıtı belgeyi doğrulayan yükler, fotoğraf ve hak belgesini veri giren (sözleşme `adminRequestUpload`).
    [m.id, m.kind, keyOf('quarantine', m), m.uploader !== undefined ? null : m.kind === 'license_evidence' ? S.adminVerifier : S.adminSubmitter, m.place ?? null, image.bytes.length, createHash('sha256').update(image.bytes).digest(),
      m.rights?.source ?? null, m.rights?.document ?? null, m.rights?.credit ?? null, m.rights?.reviewInDays ?? null, m.hoursAgo, m.state !== 'waiting', m.uploader ?? null],
  );
  if (m.state === 'clean') {
    await q(
      `UPDATE media.media SET state = 'clean', final_key = $2, final_prefix = $3, sniffed_mime = 'image/png', exif_stripped = true, width = $4, height = $5,
         scanned_at = created_at + interval '5 seconds', processed_at = created_at + interval '6 seconds' WHERE id = $1`,
      [m.id, `${keyOf('final', m)}.png`, m.kind === 'place_photo' ? 'public' : 'private', image.width, image.height],
    );
  } else if (m.state === 'rejected') {
    await q(`UPDATE media.media SET state = 'rejected', reject_reason = $2, scanned_at = created_at + interval '5 seconds' WHERE id = $1`, [m.id, m.reason]);
  }
}

/** Geçersiz bulunan ve süresi geçen belge. Süresi geçen, askıdaki tesisindir: önce yayındaydı. */
async function licenses(q: Q): Promise<void> {
  const insert = `INSERT INTO catalog.license (id, place_id, license_type, license_number, license_number_normalized, holder_name, submitted_by_admin_id)
                  VALUES ($1, $2, $3, $4, $4, 'Örnek İşletme', $5)`;
  await q(insert, [id(0x51), P.placeRejected, 'tourism_operation', 'SYN-000014', S.adminSubmitter]);
  await q(
    `UPDATE catalog.license SET verification_status = 'invalid', verified_by_admin_id = $2, evidence_media_id = $3, title_match = 'mismatch',
       query_performed_at = now() - interval '2 days', invalid_reason = 'Belge başka bir işletmeye ait görünüyor.' WHERE id = $1`,
    [id(0x51), S.adminVerifier, M.evidenceInvalid],
  );
  await q(insert, [id(0x52), P.placeSuspended, 'simple_accommodation', 'SYN-000015', S.adminSubmitter]);
  await q(
    `UPDATE catalog.license SET verification_status = 'verified', verified_by_admin_id = $2, evidence_media_id = $3, title_match = 'exact',
       query_performed_at = now() - interval '200 days', verified_at = now() - interval '200 days' WHERE id = $1`,
    [id(0x52), S.adminVerifier, M.evidenceExpired],
  );
  await q(`UPDATE catalog.license SET verification_status = 'expired' WHERE id = $1`, [id(0x52)]);
  // Askıdaki tesisin yayın tabloları doludur: içerik onay yolundan uygulanır.
  await q('SELECT catalog.apply_place_document(place_id, document, $2, $3) FROM catalog.place_draft WHERE place_id = $1', [P.placeSuspended, S.adminSubmitter, S.adminVerifier]);
  await q(`UPDATE catalog.place SET status = 'in_review' WHERE id = $1`, [P.placeSuspended]);
  await q(`UPDATE catalog.place SET status = 'published', published_at = now() - interval '199 days' WHERE id = $1`, [P.placeSuspended]);
  await q(`UPDATE catalog.place SET status = 'suspended', suspended_at = now() - interval '20 days', suspension_reason = 'license_expired' WHERE id = $1`, [P.placeSuspended]);
  await q('UPDATE catalog.place_draft SET document = catalog.place_document(place_id), editor_ids = $2 WHERE place_id = $1', [P.placeSuspended, []]);
  await q(`UPDATE catalog.place SET status = 'archived', archived_at = now() - interval '12 days' WHERE id = $1`, [P.placeArchived]);
}

/**
 * Tazelik panosu (A-09): geciken satırlar yalın fikstürden gelir (belge, fiyat, sezon, iletişim, fotoğraf). Buradakiler
 * günü yaklaşanlar ve taslakta yenilenip onay bekleyen bilgi.
 */
async function freshness(q: Q): Promise<void> {
  await q(
    `INSERT INTO catalog.price_observation (subject_type, unit_id, root_place_id, amount_kurus, basis, day_type, valid_from, valid_to, observed_at, source, observed_by_admin_id)
     VALUES ('unit', $1, $2, 72000, 'per_unit_night', 'holiday', current_date - 36, current_date + 120, now() - interval '36 days', 'phone', $3)`,
    [S.unitCampPitch, S.placeCamp, S.adminSubmitter],
  );
  await q(`UPDATE catalog.contact_channel SET verified_at = now() - make_interval(days => CASE WHEN place_id = $1 THEN 172 ELSE 186 END) WHERE place_id = ANY($2::uuid[]) AND verified_at IS NOT NULL`, [S.placeAtv, [S.placeAtv, S.placeGlamping]]);
  await q('UPDATE catalog.place_draft SET document = catalog.place_document(place_id) WHERE place_id = ANY($1::uuid[])', [[S.placeAtv, S.placeGlamping]]);
  // Editör telefonu dün yeniden doğruladı, değişikliği henüz onaya göndermedi: sitede eski tarih görünür.
  await q(
    `UPDATE catalog.place_draft SET version = version + 1, editor_ids = ARRAY[$2::uuid], updated_by_admin_id = $2, updated_at = now() - interval '1 day',
       document = jsonb_set(document, '{contactChannels}', (SELECT jsonb_agg(c || jsonb_build_object('verifiedAt', $3::text)) FROM jsonb_array_elements(document -> 'contactChannels') c))
      WHERE place_id = $1`,
    [S.placeGlamping, S.adminSubmitter, new Date(Date.now() - 86_400_000).toISOString()],
  );
}

/** Revizyonlar: üçü bekliyor, geçmişte her karar en az bir kez. */
async function revisions(q: Q): Promise<void> {
  // Yayındaki kafenin bekleyen değişikliği: açıklama ve yeni fotoğraf.
  await q(
    `UPDATE catalog.place_draft SET version = version + 1, editor_ids = ARRAY[$2::uuid], updated_by_admin_id = $2, updated_at = now() - interval '4 hours',
       document = document || jsonb_build_object('description', $3::text,
         'sources', (document -> 'sources') || jsonb_build_object('/description', $4::jsonb),
         'photos', jsonb_build_array(jsonb_build_object('mediaId', $5::uuid, 'alt', 'Çizim: göl kıyısı', 'credit', NULL, 'sortOrder', 0)))
      WHERE place_id = $1`,
    [S.placeCafe, S.adminSubmitter, 'Göl manzaralı teras, ev yapımı tatlılar. Kahvaltı hafta sonu 14.00\'e kadar.', JSON.stringify(observedSource('phone', 1)), M.cafe],
  );
  await q(
    `UPDATE catalog.place SET status = 'in_review' WHERE id = ANY($1::uuid[])`,
    [[P.placeLicensePending, P.placeReady]],
  );
  const insert = `INSERT INTO catalog.revision (id, place_id, kind, status, base_version, payload, payload_sha256, live_document, note, submitted_by_admin_id, submitted_at,
                    editor_ids, decided_by_admin_id, decided_at, decision_note, version)
                  SELECT $1, d.place_id, $3::text, $4::text, d.version, d.document, sha256(convert_to(d.document::text, 'UTF8')),
                         CASE WHEN $3::text = 'publish' THEN NULL ELSE catalog.place_document(d.place_id) END, $5, $6::uuid, now() - make_interval(hours => $7),
                         ARRAY[$6::uuid], $8::uuid, CASE WHEN $4::text <> 'pending' THEN now() - make_interval(hours => $9) END, $10,
                         CASE WHEN $4::text = 'pending' THEN 1 ELSE 2 END
                    FROM catalog.place_draft d WHERE d.place_id = $2`;
  // [kimlik, tesis, tür, durum, not, gönderim (saat önce), karar veren, karar (saat önce), karar notu]
  const rows: readonly (readonly [number, string, string, string, string | null, number, string | null, number | null, string | null])[] = [
    [0x61, P.placeLicensePending, 'publish', 'pending', 'Belge kanıtı yüklendi.', 19, null, null, null],
    [0x62, P.placeReady, 'publish', 'pending', null, 9, null, null, null],
    [0x63, S.placeCafe, 'update', 'pending', 'Yeni fotoğraf ve kahvaltı saati.', 4, null, null, null],
    [0x64, P.placeRejected, 'publish', 'rejected', null, 72, S.adminVerifier, 48, 'Belge başka bir işletmeye ait; numarayı tesisle yeniden konuşun.'],
    [0x65, S.placeBungalow, 'publish', 'approved', null, 130, S.adminVerifier, 120, null],
    [0x66, S.placeTrail, 'update', 'withdrawn', 'Konum düzeltmesi.', 60, S.adminSubmitter, 58, null],
    [0x67, S.placeGlamping, 'update', 'stale', null, 90, null, 80, null],
  ];
  for (const [n, place, kind, status, note, submitted, decider, decided, decision] of rows) {
    await q(insert, [id(n), place, kind, status, note, S.adminSubmitter, submitted, decider, decided, decision]);
  }
}

// Sentetik katalog fikstürü (41-data-model §18.4). Yalnız local, ci ve staging; üretimde çalışmaz.
// Gerçek bir işletmeye benzemeyen, açıkça yapay veri:
// - `is_synthetic = true` (üretim bu satırı kabul etmez, varsa açılmaz); belge no `SYN-` önekiyle başlar. Adda işaret yoktur (Karar 42).
// - Fiyatlar piyasa izlenimi vermeyen yapay değerlerdir (111,00 TL katları).
// - İletişim kanalları kimseye ulaşmaz: telefon/WhatsApp numaraları atanamayan +90 000 aralığında; web adresleri
//   çözülmeyen `.test` alan adında (RFC 6761); Instagram hesap adları art arda nokta içerir (Instagram'da geçersiz).
//   Affiliate partner `partner.test` alan adındadır; gerçek bir partnerlik izlenimi vermez.
// - İlçe merkezleri yaklaşık; bölge sınırları kaba dikdörtgendir (operasyon ekibinin poligonu değildir).
// Zamanlar yükleme anına göredir: tazelik durumları (taze, eski, gizli; 150. gün görevi) her yüklemede aynı görünür.
// Betik idempotenttir: önceki sentetik tesisleri silip yeniden yazar; tek transaction'da çalışır.
import { latLngToCell } from 'h3-js';
import pg from 'pg';

const ALLOWED_PROFILES = new Set(['local', 'ci', 'staging']);

/** Sabit kimlikler: geliştirme bağlantıları yeniden yüklemeden sonra da çalışır. */
const id = (n: number): string => `01900000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;

export const SYNTHETIC_IDS = {
  adminSubmitter: id(0xa01),
  adminVerifier: id(0xa02),
  /** ADM-07: rol taleplerinde karar veren üçüncü kişi (dört göz: isteyen ve hedeften farklı). */
  adminApprover: id(0xa03),
  /** ADM-07 örnek talepleri: reddedilmiş ve süresi geçmiş (değişmez, silinmez; bir kez yazılır). */
  roleRequestRejected: id(0xa11),
  roleRequestExpired: id(0xa12),
  districtSapanca: id(0xd01),
  districtKartepe: id(0xd02),
  districtDemirkoy: id(0xd03),
  /** Çıkış noktası ilçeleri (GEO-01): tesis yok; ilçe araması ve çıkış noktası çözümlemesi için. */
  districtKadikoy: id(0xd04),
  districtUskudar: id(0xd05),
  districtBesiktas: id(0xd06),
  districtIzmit: id(0xd07),
  regionSapancaKartepe: id(0xe01),
  regionIgneada: id(0xe02),
  /** Yayında; taze, eski (45+) ve gizli (90+) fiyat; doğrulanmış belge. */
  placeBungalow: id(0xf01),
  /** Yayında; belgesi 160 günlük (150. gün görevi açılmalı); evcil hayvan politikası bilinmiyor. */
  placeCamp: id(0xf02),
  /** Yayında aktivite; belge gerekmez. */
  placeAtv: id(0xf03),
  /** Yayında yeme-içme. */
  placeCafe: id(0xf04),
  /** Yayında, İğneada bölgesinde doğa noktası. */
  placeTrail: id(0xf05),
  /** Yayında; açıklık gözlemi 120 günlük. */
  placeGlamping: id(0xf06),
  /** Taslak: hiçbir görünümde yok. */
  placeDraft: id(0xf07),
  unitBungalowLarge: id(0x1101),
  unitBungalowSmall: id(0x1102),
  unitCampPitch: id(0x1103),
  unitGlampingTent: id(0x1104),
  experienceAtv: id(0x1201),
  channelBungalowWhatsapp: id(0x1301),
  channelBungalowPhone: id(0x1302),
  channelBungalowWebsite: id(0x1303),
  channelBungalowInstagram: id(0x1304),
  channelCampPhone: id(0x1305),
  channelAtvWhatsapp: id(0x1306),
  channelGlampingWebsite: id(0x1307),
  channelDraftWhatsapp: id(0x1308),
  /** WhatsApp hazır mesajlı (PLC-03 AC2). */
  linkBungalowWhatsapp: id(0x1401),
  linkBungalowWebsite: id(0x1402),
  linkBungalowInstagram: id(0x1403),
  linkAtvWhatsapp: id(0x1404),
  /** Deneyime bağlı affiliate bağlantı (OUT-01). */
  linkAtvAffiliate: id(0x1405),
  linkGlampingWebsite: id(0x1406),
  /** Kanala bağlı olmayan doğrudan bağlantı (tesisin rezervasyon sayfası). */
  linkGlampingBooking: id(0x1407),
  /** Taslak tesiste: hiçbir görünümde yok, yönlendirilmez. */
  linkDraftWhatsapp: id(0x1408),
  partnerTest: id(0x1501),
} as const;

const S = SYNTHETIC_IDS;
/** Alan kaynağı (ADM-01 AC2): `catalog.place.field_sources`, `unit.source`, `experience.source`. */
export const observedSource = (source: 'phone' | 'website' | 'onsite' | 'owner_document', daysAgo: number, note?: string) => ({
  source,
  observedAt: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
  ...(note === undefined ? {} : { note }),
});
const ISSUER = 'https://idp.synthetic.invalid';
const SOURCE_REF = 'synthetic-fixture';

function box(minLon: number, minLat: number, maxLon: number, maxLat: number): string {
  return `MULTIPOLYGON(((${minLon} ${minLat}, ${maxLon} ${minLat}, ${maxLon} ${maxLat}, ${minLon} ${maxLat}, ${minLon} ${minLat})))`;
}

function point(lat: number, lon: number): string {
  return `POINT(${lon} ${lat})`;
}

/** H3 çözünürlük 8 hücresi, `bigint` saklama biçiminde (41 §6.2). */
function cell(lat: number, lon: number): string {
  return BigInt(`0x${latLngToCell(lat, lon, 8)}`).toString();
}

interface PlaceSeed {
  id: string;
  regionId: string;
  districtId: string;
  category: 'accommodation' | 'activity' | 'food' | 'poi';
  subtype: string;
  name: string;
  slug: string;
  description: string;
  lat: number;
  lon: number;
  publish: boolean;
  capacityTotal?: number;
  /** Kapora ve ücretsiz iptal kuralı (ADM-01; karardaki son günler buradan, 0085). */
  booking?: { depositPercent: number; depositDueDays: number; freeCancellationDays: number };
  pet?: { allowed: boolean; maxCount?: number; maxWeightKg?: number; feeKurus?: number; observedDaysAgo: number };
  water?: { body: 'lake' | 'sea' | 'river'; distanceM: number };
  tags: string[];
  license?: { type: string; number: string; verifiedDaysAgo: number | null };
}

const PLACES: PlaceSeed[] = [
  {
    id: S.placeBungalow,
    regionId: S.regionSapancaKartepe,
    districtId: S.districtSapanca,
    category: 'accommodation',
    subtype: 'bungalow',
    name: 'Göl Kenarı Bungalov',
    slug: 'test-gol-kenari-bungalov',
    description: 'Göle 150 metre, şömineli ve jakuzili bungalovlar. Bahçede ateş yeri, kapıda otopark var.',
    lat: 40.688,
    lon: 30.305,
    publish: true,
    capacityTotal: 16,
    booking: { depositPercent: 30, depositDueDays: 7, freeCancellationDays: 5 },
    pet: { allowed: true, maxCount: 1, maxWeightKg: 15, feeKurus: 11_100, observedDaysAgo: 20 },
    water: { body: 'lake', distanceM: 150 },
    tags: ['lakeside', 'quiet', 'parking', 'pet_friendly'],
    license: { type: 'tourism_operation', number: 'SYN-000001', verifiedDaysAgo: 10 },
  },
  {
    id: S.placeCamp,
    regionId: S.regionSapancaKartepe,
    districtId: S.districtKartepe,
    category: 'accommodation',
    subtype: 'campsite',
    name: 'Orman Kampı',
    slug: 'test-orman-kampi',
    description: 'Kayın ormanının içinde çadır alanı. Duş, tuvalet ve elektrik var; akşam ortak ateş yanıyor.',
    lat: 40.68,
    lon: 30.12,
    publish: true,
    capacityTotal: 80,
    tags: ['forest', 'campfire', 'shower_wc', 'electricity', 'tent_pitch'],
    license: { type: 'simple_accommodation', number: 'SYN-000002', verifiedDaysAgo: 160 },
  },
  {
    id: S.placeAtv,
    regionId: S.regionSapancaKartepe,
    districtId: S.districtKartepe,
    category: 'activity',
    subtype: 'atv',
    name: 'ATV Parkuru',
    slug: 'test-atv-parkuru',
    description: 'Orman yollarında rehberli ATV turu. Kask ve eğitim ücrete dahil.',
    lat: 40.72,
    lon: 30.1,
    publish: true,
    tags: ['atv', 'forest'],
  },
  {
    id: S.placeCafe,
    regionId: S.regionSapancaKartepe,
    districtId: S.districtSapanca,
    category: 'food',
    subtype: 'cafe',
    name: 'Göl Manzaralı Kafe',
    slug: 'test-gol-manzarali-kafe',
    description: 'Göl manzaralı teras, ev yapımı tatlılar ve gün boyu kahvaltı.',
    lat: 40.6905,
    lon: 30.27,
    publish: true,
    tags: ['lakeside'],
  },
  {
    id: S.placeTrail,
    regionId: S.regionIgneada,
    districtId: S.districtDemirkoy,
    category: 'poi',
    subtype: 'trailhead',
    name: 'Longoz Patikası',
    slug: 'test-longoz-patikasi',
    description: 'Longoz ormanından göle inen işaretli yürüyüş yolu.',
    lat: 41.87,
    lon: 27.96,
    publish: true,
    tags: ['longoz', 'hiking', 'forest'],
  },
  {
    id: S.placeGlamping,
    regionId: S.regionIgneada,
    districtId: S.districtDemirkoy,
    category: 'accommodation',
    subtype: 'glamping',
    name: 'Deniz Kenarı Glamping',
    slug: 'test-deniz-kenari-glamping',
    description: 'Denize 300 metre, ahşap zeminli glamping çadırları.',
    lat: 41.885,
    lon: 27.98,
    publish: true,
    capacityTotal: 12,
    pet: { allowed: false, observedDaysAgo: 10 },
    water: { body: 'sea', distanceM: 300 },
    tags: ['seaside', 'romantic'],
    license: { type: 'simple_accommodation', number: 'SYN-000003', verifiedDaysAgo: 30 },
  },
  {
    id: S.placeDraft,
    regionId: S.regionSapancaKartepe,
    districtId: S.districtSapanca,
    category: 'accommodation',
    subtype: 'bungalow',
    name: 'Taslak Bungalov',
    slug: 'test-taslak-bungalov',
    description: 'Göl kıyısında iki bungalov; bilgileri tamamlanıyor.',
    lat: 40.692,
    lon: 30.28,
    publish: false,
    tags: ['lakeside'],
    license: { type: 'tourism_operation', number: 'SYN-000004', verifiedDaysAgo: null },
  },
];

/** Dolu alanların kaynağı; evcil hayvan politikasının tarihi gözlem tarihidir (tazelik 180 gün). */
function fieldSources(p: PlaceSeed): Record<string, ReturnType<typeof observedSource>> {
  const filled = ['/name', '/location', '/district', '/description', ...(p.tags.length > 0 ? ['/tags'] : []),
    ...(p.capacityTotal === undefined ? [] : ['/capacityTotal']), ...(p.water === undefined ? [] : ['/water'])];
  const out = Object.fromEntries(filled.map((f) => [f, observedSource('onsite', 10)]));
  if (p.booking !== undefined) out['/bookingPolicy'] = observedSource('phone', 10);
  if (p.pet !== undefined) out['/petPolicy'] = observedSource('phone', p.pet.observedDaysAgo);
  return out;
}

export type SeedQuery = (text: string, values?: unknown[]) => Promise<unknown>;
export interface SeedExtra {
  /** Önceki yüklemenin satırları; sentetik tesis silinmeden önce çağrılır. */
  clear: (q: SeedQuery) => Promise<void>;
  seed: (q: SeedQuery) => Promise<void>;
}

export interface SeedOptions {
  connectionString: string;
  /** APP_PROFILE; üretim profili ve tanımsız profil reddedilir. */
  profile: string | undefined;
  /** Aynı transaction'da çalışan ek örnek veri (seed-operations.ts); testler yalın fikstürü kullanır. */
  extra?: SeedExtra;
  log?: (line: string) => void;
}

export async function seedSynthetic(opts: SeedOptions): Promise<void> {
  if (opts.profile === undefined || !ALLOWED_PROFILES.has(opts.profile)) {
    throw new Error(`Sentetik fikstür yalnız local, ci ve staging profilinde yüklenir (APP_PROFILE=${opts.profile ?? 'tanımsız'})`);
  }
  const log = opts.log ?? ((line: string) => console.log(line));
  const client = new pg.Client({ connectionString: opts.connectionString });
  await client.connect();
  const q = (text: string, values: unknown[] = []) => client.query(text, values);
  const returningId = async (text: string, values: unknown[]): Promise<string> => {
    const id = (await client.query<{ id: string }>(text, values)).rows[0]?.id;
    if (!id) throw new Error('RETURNING id boş');
    return id;
  };
  try {
    await q('BEGIN');
    await q("SET LOCAL lock_timeout = '5s'");

    await opts.extra?.clear(q);
    // Önceki sentetik veriyi sil. Belge ve bildirim tesise CASCADE ile bağlı değildir (geçmiş korunur); önce
    // onlar silinir. Sentetik tesise yazılmış bildirim de sentetiktir (test ve yerel deneme).
    await q('DELETE FROM catalog.license WHERE place_id IN (SELECT id FROM catalog.place WHERE is_synthetic)');
    await q('DELETE FROM catalog.report WHERE place_id IN (SELECT id FROM catalog.place WHERE is_synthetic)');
    // Sentetik tesise bağlı plan da yerel deneme ya da testtir (gerçek tesis silinmez, yayından kalkar). Kararı olan plan bütünüyle
    // gider: program ve B planı karara, harcama plana bağlıdır.
    const decided = '(SELECT d.trip_id FROM trips.trip_decision d JOIN catalog.place p ON p.id = d.place_id WHERE p.is_synthetic)';
    await q(`DELETE FROM ledger.expense WHERE trip_id IN ${decided}`);
    await q(`DELETE FROM ledger.transfer WHERE trip_id IN ${decided}`);
    await q(`DELETE FROM trips.trip WHERE id IN ${decided}`);
    await q('DELETE FROM trips.poll_option WHERE place_id IN (SELECT id FROM catalog.place WHERE is_synthetic)');
    // Taslak, revizyon ve fotoğraf bağı CASCADE ile gider; tesisin medya kaydı (kim yüklediyse) ayrıca silinir.
    const old = await client.query<{ id: string }>('DELETE FROM catalog.place WHERE is_synthetic RETURNING id');
    await q('DELETE FROM media.media WHERE place_id = ANY($1::uuid[]) OR uploaded_by_admin_id = ANY($2::uuid[])', [
      old.rows.map((r) => r.id),
      [S.adminSubmitter, S.adminVerifier],
    ]);
    // Tesis silinince kanal ve bağlantılar CASCADE ile gider; partner ve alan adı ayrıca (başka bağlantı yoksa).
    await q('DELETE FROM outbound.outbound_link WHERE created_by_admin_id = ANY($1::uuid[])', [[S.adminSubmitter, S.adminVerifier]]);
    await q('DELETE FROM outbound.affiliate_partner WHERE id = $1', [S.partnerTest]);
    await q(
      `DELETE FROM outbound.allowed_domain d WHERE d.added_by_admin_id = ANY($1::uuid[])
         AND NOT EXISTS (SELECT 1 FROM outbound.outbound_link l WHERE l.allowed_domain = d.domain)`,
      [[S.adminSubmitter, S.adminVerifier]],
    );

    // Dört göz için iki ayrı sentetik yönetici. Sahte IdP adresi (.invalid) gerçek bir girişle eşleşemez.
    await q(
      `INSERT INTO identity.admin_user (id, idp_issuer, idp_subject, email, display_name) VALUES
         ($1, $3, 'synthetic-submitter', 'submitter@synthetic.invalid', 'Giren'),
         ($2, $3, 'synthetic-verifier', 'verifier@synthetic.invalid', 'Doğrulayan'),
         ($4, $3, 'synthetic-approver', 'approver@synthetic.invalid', 'Onaylayan')
       ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name`,
      [S.adminSubmitter, S.adminVerifier, ISSUER, S.adminApprover],
    );
    // A-18 (ADM-07) boş açılmasın: roller ve her durumda rol talebi. Atama ve talep silinmez (0060, 0062): yalnız
    // eksikse yazılır. Sentetik yöneticilerin `admin` rolü yoktur (ilk kurulum ve son admin sayımına girmez).
    for (const [admin, role] of [[S.adminSubmitter, 'ops_editor'], [S.adminVerifier, 'ops_verifier'], [S.adminApprover, 'support']] as const) {
      await q(
        `INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via)
         SELECT $1, $2, 'bootstrap' WHERE NOT EXISTS (
           SELECT 1 FROM identity.admin_role_assignment WHERE admin_user_id = $1 AND role = $2 AND revoked_at IS NULL)`,
        [admin, role],
      );
    }
    await q(
      `INSERT INTO identity.admin_role_change_request (id, target_admin_id, role, action, reason, status, requested_by_admin_id,
         decided_by_admin_id, decision_note, created_at, decided_at, expires_at)
       VALUES ($1, $3, 'support', 'grant', 'Destek ekibine geçici katkı.', 'rejected', $4, $5, 'Gerek görülmedi.',
               now() - interval '5 days', now() - interval '4 days', now() - interval '5 days' + interval '72 hours'),
              ($2, $4, 'moderator', 'grant', 'Bildirim kuyruğuna yardım.', 'pending', $3, NULL, NULL,
               now() - interval '10 days', NULL, now() - interval '10 days' + interval '72 hours')
       ON CONFLICT (id) DO NOTHING`,
      [S.roleRequestRejected, S.roleRequestExpired, S.adminSubmitter, S.adminVerifier, S.adminApprover],
    );
    // Bekleyen talep: süresi geçtiyse bir sonraki yüklemede yenisi açılır (eski satır önce `expired` olur; aynı kişi
    // ve rol için tek bekleyen talep kuralı).
    await q('SELECT identity.admin_role_requests_expire()');
    await q(
      `INSERT INTO identity.admin_role_change_request (target_admin_id, role, action, reason, requested_by_admin_id, expires_at)
       SELECT $1, 'moderator', 'grant', 'Pilot bölge bildirimleri için.', $2, now() + interval '72 hours'
        WHERE NOT EXISTS (SELECT 1 FROM identity.admin_role_change_request
                           WHERE target_admin_id = $1 AND role = 'moderator' AND status = 'pending' AND expires_at > now())`,
      [S.adminSubmitter, S.adminVerifier],
    );

    const districts = [
      { id: S.districtSapanca, province: 'Sakarya', name: 'Sapanca', slug: 'sakarya-sapanca', lat: 40.6917, lon: 30.265 },
      { id: S.districtKartepe, province: 'Kocaeli', name: 'Kartepe', slug: 'kocaeli-kartepe', lat: 40.751, lon: 30.03 },
      { id: S.districtDemirkoy, province: 'Kırklareli', name: 'Demirköy', slug: 'kirklareli-demirkoy', lat: 41.8236, lon: 27.7642 },
      { id: S.districtKadikoy, province: 'İstanbul', name: 'Kadıköy', slug: 'istanbul-kadikoy', lat: 40.99, lon: 29.03 },
      { id: S.districtUskudar, province: 'İstanbul', name: 'Üsküdar', slug: 'istanbul-uskudar', lat: 41.023, lon: 29.015 },
      { id: S.districtBesiktas, province: 'İstanbul', name: 'Beşiktaş', slug: 'istanbul-besiktas', lat: 41.043, lon: 29.007 },
      { id: S.districtIzmit, province: 'Kocaeli', name: 'İzmit', slug: 'kocaeli-izmit', lat: 40.765, lon: 29.94 },
    ];
    for (const d of districts) {
      await q(
        `INSERT INTO geo.district (id, province_name, district_name, slug, centroid, centroid_cell_id, source, source_ref)
         VALUES ($1, $2, $3, $4, ext.ST_GeogFromText($5), $6, 'manual', $7)
         ON CONFLICT (id) DO UPDATE SET centroid = EXCLUDED.centroid, centroid_cell_id = EXCLUDED.centroid_cell_id,
           updated_at = now()`,
        [d.id, d.province, d.name, d.slug, `SRID=4326;${point(d.lat, d.lon)}`, cell(d.lat, d.lon), SOURCE_REF],
      );
    }

    const regions = [
      { id: S.regionSapancaKartepe, slug: 'sapanca-kartepe', name: 'Sapanca–Kartepe', boundary: box(29.95, 40.55, 30.45, 40.85), lat: 40.7, lon: 30.2 },
      { id: S.regionIgneada, slug: 'igneada', name: 'İğneada', boundary: box(27.6, 41.7, 28.1, 42.0), lat: 41.87, lon: 27.95 },
    ];
    for (const r of regions) {
      // Fikstürde bölge etkin başlar; gerçek bölge seed'i gizli başlar (§18.3).
      await q(
        `INSERT INTO catalog.region (id, slug, name, status, boundary, centroid)
         VALUES ($1, $2, $3, 'active', ext.ST_GeogFromText($4), ext.ST_GeogFromText($5))
         ON CONFLICT (id) DO UPDATE SET status = 'active', boundary = EXCLUDED.boundary, centroid = EXCLUDED.centroid,
           updated_at = now()`,
        [r.id, r.slug, r.name, `SRID=4326;${r.boundary}`, `SRID=4326;${point(r.lat, r.lon)}`],
      );
    }

    let evidence = 0;
    for (const p of PLACES) {
      await q(
        `INSERT INTO catalog.place (id, region_id, district_id, category, subtype, name, slug, description, location,
           pet_allowed, pet_max_count, pet_max_weight_kg, pet_fee_kurus, pet_fee_basis, pet_policy_observed_at,
           capacity_total, water_body, distance_to_water_m, is_synthetic, created_by_admin_id, field_sources,
           deposit_percent, deposit_due_days, free_cancellation_days)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, ext.ST_GeogFromText($9),
           $10, $11, $12, $13, $14, now() - make_interval(days => $15), $16, $17, $18, true, $19, $20, $21, $22, $23)`,
        [
          p.id, p.regionId, p.districtId, p.category, p.subtype, p.name, p.slug, p.description,
          `SRID=4326;${point(p.lat, p.lon)}`,
          p.pet?.allowed ?? null, p.pet?.maxCount ?? null, p.pet?.maxWeightKg ?? null, p.pet?.feeKurus ?? null,
          p.pet?.feeKurus === undefined ? null : 'per_pet_night', p.pet === undefined ? null : p.pet.observedDaysAgo,
          p.capacityTotal ?? null, p.water?.body ?? null, p.water?.distanceM ?? null, S.adminSubmitter, JSON.stringify(fieldSources(p)),
          p.booking?.depositPercent ?? null, p.booking?.depositDueDays ?? null, p.booking?.freeCancellationDays ?? null,
        ],
      );
      for (const tag of p.tags) {
        await q(
          `INSERT INTO catalog.place_tag (place_id, tag_code, value, source, observed_at, observed_by_admin_id)
           VALUES ($1, $2, true, 'onsite', now() - interval '10 days', $3)`,
          [p.id, tag, S.adminSubmitter],
        );
      }
      if (p.license) {
        const licenseId = await returningId(
          `INSERT INTO catalog.license (place_id, license_type, license_number, license_number_normalized, holder_name,
             submitted_by_admin_id)
           VALUES ($1, $2, $3, $3, 'Örnek İşletme', $4) RETURNING id`,
          [p.id, p.license.type, p.license.number, S.adminSubmitter],
        );
        if (p.license.verifiedDaysAgo !== null) {
          // Kanıt dosyası nesne deposunda yoktur; kayıt yalnız kısıtları karşılamak içindir (özel önek).
          evidence += 1;
          const mediaId = await returningId(
            `INSERT INTO media.media (kind, quarantine_key, uploaded_by_admin_id, place_id, declared_mime, extension, size_bytes)
             VALUES ('license_evidence', $1, $2, $3, 'image/png', 'png', 1024) RETURNING id`,
            [`quarantine/synthetic/evidence-${evidence}`, S.adminSubmitter, p.id],
          );
          await q(
            `UPDATE media.media SET state = 'clean', final_key = $2, final_prefix = 'private', sniffed_mime = 'image/png',
               exif_stripped = true, scanned_at = now(), processed_at = now(), width = 1, height = 1
             WHERE id = $1`,
            [mediaId, `private/synthetic/evidence-${evidence}.png`],
          );
          await q(
            `UPDATE catalog.license SET verification_status = 'verified', verified_by_admin_id = $2, evidence_media_id = $3,
               title_match = 'exact', verified_at = now() - make_interval(days => $4),
               query_performed_at = now() - make_interval(days => $4)
             WHERE id = $1`,
            [licenseId, S.adminVerifier, mediaId, p.license.verifiedDaysAgo],
          );
        }
      }
      if (p.publish) {
        // Geçiş kuralı: draft → in_review → published (41 §4.6). Belge kuralı commit anında denetlenir.
        await q("UPDATE catalog.place SET status = 'in_review' WHERE id = $1", [p.id]);
        await q("UPDATE catalog.place SET status = 'published', published_at = now() - interval '5 days' WHERE id = $1", [p.id]);
      }
    }

    const units = [
      { id: S.unitBungalowLarge, place: S.placeBungalow, name: '4 kişilik bungalov', type: 'bungalow', adults: 4, children: 1, count: 3, tags: ['fireplace', 'hot_tub', 'kitchen'] },
      { id: S.unitBungalowSmall, place: S.placeBungalow, name: '2 kişilik bungalov', type: 'bungalow', adults: 2, children: 0, count: 2, tags: ['fireplace'] },
      { id: S.unitCampPitch, place: S.placeCamp, name: 'Çadır alanı', type: 'tent_pitch', adults: 4, children: 2, count: 20, tags: ['electricity'] },
      { id: S.unitGlampingTent, place: S.placeGlamping, name: 'Glamping çadırı', type: 'glamping_tent', adults: 2, children: 1, count: 6, tags: [] },
    ];
    for (const u of units) {
      await q(
        `INSERT INTO catalog.unit (id, place_id, name, unit_type, capacity_adults, capacity_children, count, source)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [u.id, u.place, u.name, u.type, u.adults, u.children, u.count, JSON.stringify(observedSource('onsite', 10))],
      );
      for (const tag of u.tags) {
        await q(
          `INSERT INTO catalog.unit_tag (unit_id, tag_code, value, source, observed_at, observed_by_admin_id)
           VALUES ($1, $2, true, 'onsite', now() - interval '10 days', $3)`,
          [u.id, tag, S.adminSubmitter],
        );
      }
    }

    await q(
      `INSERT INTO catalog.experience (id, place_id, name, description, duration_min, min_age, source)
       VALUES ($1, $2, '1 saatlik ATV turu', 'Orman parkurunda rehberli tur; kask dahil.', 60, 16, $3)`,
      [S.experienceAtv, S.placeAtv, JSON.stringify(observedSource('onsite', 10))],
    );

    // Fiyat gözlemleri: 10 gün (taze), 50 gün (güncel olmayabilir), 100 gün (gizli) (PLC-02 AC2).
    const prices: { subject: 'unit' | 'experience'; subjectId: string; place: string; amount: number; basis: string; dayType: string; days: number }[] = [
      { subject: 'unit', subjectId: S.unitBungalowLarge, place: S.placeBungalow, amount: 333_300, basis: 'per_unit_night', dayType: 'weekday', days: 10 },
      { subject: 'unit', subjectId: S.unitBungalowLarge, place: S.placeBungalow, amount: 444_400, basis: 'per_unit_night', dayType: 'weekend', days: 50 },
      { subject: 'unit', subjectId: S.unitBungalowSmall, place: S.placeBungalow, amount: 222_200, basis: 'per_unit_night', dayType: 'any', days: 100 },
      { subject: 'unit', subjectId: S.unitCampPitch, place: S.placeCamp, amount: 44_400, basis: 'per_unit_night', dayType: 'any', days: 5 },
      { subject: 'unit', subjectId: S.unitGlampingTent, place: S.placeGlamping, amount: 666_600, basis: 'per_unit_night', dayType: 'weekend', days: 20 },
      { subject: 'experience', subjectId: S.experienceAtv, place: S.placeAtv, amount: 55_500, basis: 'per_person', dayType: 'any', days: 7 },
    ];
    for (const p of prices) {
      await q(
        `INSERT INTO catalog.price_observation (subject_type, unit_id, experience_id, root_place_id, amount_kurus, basis, day_type,
           valid_from, valid_to, observed_at, source, observed_by_admin_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, current_date - 120, current_date + 240, now() - make_interval(days => $8), 'onsite', $9)`,
        [p.subject, p.subject === 'unit' ? p.subjectId : null, p.subject === 'experience' ? p.subjectId : null, p.place,
          p.amount, p.basis, p.dayType, p.days, S.adminSubmitter],
      );
    }

    // Açıklık: bungalov taze (30 gün), glamping eski (120 gün → "açıklık doğrulanmadı"); kampta gözlem yok.
    await q(
      `INSERT INTO catalog.season (subject_type, place_id, root_place_id, starts_on, ends_on, recurring_yearly, state,
         observed_at, source, observed_by_admin_id) VALUES
         ('place', $1, $1, DATE '2026-01-01', DATE '2026-12-31', true, 'open', now() - interval '30 days', 'phone', $3),
         ('place', $2, $2, DATE '2026-05-01', DATE '2026-10-31', true, 'open', now() - interval '120 days', 'phone', $3)`,
      [S.placeBungalow, S.placeGlamping, S.adminSubmitter],
    );

    // İletişim kanalları ve dış bağlantılar (PLC-03, OUT-01). Alan adları dört gözle onaylı (EXT-01).
    const domains: { domain: string; purpose: 'direct' | 'affiliate' | 'channel'; channel?: boolean }[] = [
      { domain: 'wa.me', purpose: 'channel', channel: true },
      { domain: 'instagram.com', purpose: 'channel', channel: true },
      { domain: 'gol-kenari-bungalov.test', purpose: 'channel', channel: true },
      { domain: 'deniz-kenari-glamping.test', purpose: 'direct', channel: true },
      { domain: 'partner.test', purpose: 'affiliate' },
    ];
    for (const d of domains) {
      await q(
        `INSERT INTO outbound.allowed_domain (domain, purpose, channel, added_by_admin_id, approved_by_admin_id)
         VALUES ($1, $2, $5, $3, $4) ON CONFLICT (domain) DO NOTHING`,
        [d.domain, d.purpose, S.adminSubmitter, S.adminVerifier, d.channel ?? false],
      );
    }
    await q(
      `INSERT INTO outbound.affiliate_partner (id, code, name, disclosure_text, status, terms_reviewed_at)
       VALUES ($1, 'test_partner', 'Örnek Partner', 'Partner: Örnek Partner · Bu bağlantıdan komisyon alabiliriz',
         'active', now() - interval '30 days')`,
      [S.partnerTest],
    );
    await q(`INSERT INTO outbound.partner_domain (partner_id, domain) VALUES ($1, 'partner.test')`, [S.partnerTest]);
    const channels: { id: string; place: string; type: string; value: string; primary?: boolean; order: number; days: number }[] = [
      { id: S.channelBungalowWhatsapp, place: S.placeBungalow, type: 'whatsapp', value: '+900000000001', primary: true, order: 0, days: 20 },
      { id: S.channelBungalowPhone, place: S.placeBungalow, type: 'phone', value: '+900000000001', primary: true, order: 1, days: 20 },
      { id: S.channelBungalowWebsite, place: S.placeBungalow, type: 'website', value: 'https://gol-kenari-bungalov.test/', order: 2, days: 20 },
      { id: S.channelBungalowInstagram, place: S.placeBungalow, type: 'instagram', value: 'test..gol.kenari', order: 3, days: 200 },
      { id: S.channelCampPhone, place: S.placeCamp, type: 'phone', value: '+900000000002', primary: true, order: 0, days: 40 },
      { id: S.channelAtvWhatsapp, place: S.placeAtv, type: 'whatsapp', value: '+900000000003', primary: true, order: 0, days: 15 },
      { id: S.channelGlampingWebsite, place: S.placeGlamping, type: 'website', value: 'https://deniz-kenari-glamping.test/', order: 0, days: 60 },
      { id: S.channelDraftWhatsapp, place: S.placeDraft, type: 'whatsapp', value: '+900000000004', primary: true, order: 0, days: 5 },
    ];
    for (const c of channels) {
      await q(
        `INSERT INTO catalog.contact_channel (id, place_id, type, value, is_primary, display_order, verified_at)
         VALUES ($1, $2, $3, $4, $5, $6, now() - make_interval(days => $7))`,
        [c.id, c.place, c.type, c.value, c.primary ?? false, c.order, c.days],
      );
    }
    const links: {
      id: string; place?: string; experience?: string; channel?: string; kind: 'direct' | 'affiliate'; label?: string;
      url: string; domain: string; template?: 'whatsapp_prefill'; partner?: string; disclosure?: string;
    }[] = [
      { id: S.linkBungalowWhatsapp, place: S.placeBungalow, channel: S.channelBungalowWhatsapp, kind: 'direct', url: 'https://wa.me/900000000001', domain: 'wa.me', template: 'whatsapp_prefill' },
      { id: S.linkBungalowWebsite, place: S.placeBungalow, channel: S.channelBungalowWebsite, kind: 'direct', url: 'https://gol-kenari-bungalov.test/', domain: 'gol-kenari-bungalov.test' },
      { id: S.linkBungalowInstagram, place: S.placeBungalow, channel: S.channelBungalowInstagram, kind: 'direct', url: 'https://www.instagram.com/test..gol.kenari/', domain: 'instagram.com' },
      { id: S.linkAtvWhatsapp, place: S.placeAtv, channel: S.channelAtvWhatsapp, kind: 'direct', url: 'https://wa.me/900000000003', domain: 'wa.me', template: 'whatsapp_prefill' },
      { id: S.linkAtvAffiliate, experience: S.experienceAtv, kind: 'affiliate', label: 'ATV turu partner sayfası', url: 'https://www.partner.test/urun/atv-turu', domain: 'partner.test', partner: S.partnerTest, disclosure: 'Partner: Örnek Partner · Bu bağlantıdan komisyon alabiliriz' },
      { id: S.linkGlampingWebsite, place: S.placeGlamping, channel: S.channelGlampingWebsite, kind: 'direct', url: 'https://deniz-kenari-glamping.test/', domain: 'deniz-kenari-glamping.test' },
      { id: S.linkGlampingBooking, place: S.placeGlamping, kind: 'direct', label: 'Tesisin rezervasyon sayfası', url: 'https://deniz-kenari-glamping.test/rezervasyon?kaynak=yonlendirme', domain: 'deniz-kenari-glamping.test' },
      { id: S.linkDraftWhatsapp, place: S.placeDraft, channel: S.channelDraftWhatsapp, kind: 'direct', url: 'https://wa.me/900000000004', domain: 'wa.me', template: 'whatsapp_prefill' },
    ];
    for (const l of links) {
      await q(
        `INSERT INTO outbound.outbound_link (id, place_id, experience_id, contact_channel_id, kind, partner_id, label, url,
           allowed_domain, template_kind, disclosure, created_by_admin_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [l.id, l.place ?? null, l.experience ?? null, l.channel ?? null, l.kind, l.partner ?? null, l.label ?? null, l.url,
          l.domain, l.template ?? 'static', l.disclosure ?? null, S.adminSubmitter],
      );
    }

    // Panelin taslağı (0072): yayındaki içerikle aynı başlar.
    await q('SELECT catalog.ensure_place_draft(id) FROM catalog.place WHERE is_synthetic');
    await opts.extra?.seed(q);

    await q('COMMIT');
    log(
      `sentetik fikstür yüklendi: ${PLACES.length} tesis, ${units.length} ünite, ${prices.length} fiyat gözlemi, ` +
        `${channels.length} iletişim kanalı, ${links.length} dış bağlantı`,
    );
  } catch (err) {
    await q('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    await client.end();
  }
}

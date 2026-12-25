// Yönetim panelinin işletim ekranları için örnek veri (ADM-10: A-14 sistem, A-19 gönderimler, A-20 raporlar; ADM-06: A-06 bildirimler;
// ADM-09: A-11 sıralama taslağı, A-12 davet kodları ve bekleme listesi; ADM-08: A-08 destek örnekleri; ADM-11: A-15 AI çağrıları;
// ADM-12: A-16 güvenlik olayları). Tesis, belge ve medya örnekleri `seed-catalog.ts` içindedir.
// Yalnız `local` ve `ci`: staging'de gerçek worker kendi kayıtlarını yazar, uydurma sayı onların arasına karışmaz.
// `seed-synthetic.ts` ile aynı transaction'da çalışır; testlerin çağırdığı yalın fikstürde yoktur.
//
// - Adresler `synthetic.invalid` alan adında, numaralar atanamayan +90 000 aralığında: kimseye ulaşmaz (LOG-02).
// - Sunucu, kuyruk ve dış bağlantı durumu (`service_heartbeat`, `queue_state`, `integration_state`) bilerek YAZILMAZ: onlar anlık
//   gerçektir, süreçler kendileri yazar. Uydurma "çalışıyor" bilgisi verilmez (EXC-01).
// - Yeniden yükleme kendi satırlarını siler. İki ayrık: komut ve izin kayıtları silinemez (0063, 0061), bir kez yazılır (güvenlik
//   olayı da silinemez, son yedi günde örnek yoksa yazılır);
//   günlük sayaçlar gerçek sayaçlarla aynı satırdadır, yalnız boş gün doldurulur.
import { latLngToCell } from 'h3-js';
import { SAMPLE_IDS, seedCatalogSamples, writeSampleMedia } from './seed-catalog.ts';
import { type SeedOptions, type SeedQuery as Q, SYNTHETIC_IDS as S, seedSynthetic } from './seed-synthetic.ts';

/** Bu dosyanın kimlikleri: `01900000-0000-7000-8001-…` (katalog fikstürü `8000`). */
const PREFIX = '01900000-0000-7000-8001-';
const id = (n: number): string => `${PREFIX}${n.toString(16).padStart(12, '0')}`;
const USERS = [id(1), id(2), id(3)];
/** Destek örnekleri (ADM-08, A-08): etkin iki hesap ve destekten silinmesi planlanmış bir hesap. */
const SUPPORT_USERS = [id(0x700001), id(0x700002), id(0x700003)];
const MAIL = '@synthetic.invalid';
const PHONE = '+90000000';

/** Dış bağlantı örnekleri (ADM-05, A-13): açık ve durdurulmuş iki partner, dört bağlantı. */
const PARTNERS = [id(0x300001), id(0x300002)];
const OUTBOUND_LINKS = [id(0x300011), id(0x300012), id(0x300013), id(0x300014)];
/** Sağlayıcı örnekleri (ADM-18, A-23): [bağlantı, ürün]. Kodlar ve yer numaraları uydurmadır. */
const PRODUCTS: readonly (readonly [string, string, string])[] = [
  [id(0x300015), id(0x300051), 'ORNEK501P1'], [id(0x300016), id(0x300052), 'ORNEK502P3'], [id(0x300017), id(0x300053), 'ORNEK503P2'],
];
/** [bağlantı, son 30 günün tıklaması]. */
const CLICKED: readonly (readonly [string, number])[] = [
  [S.linkBungalowWhatsapp, 64], [S.linkBungalowWebsite, 21], [S.linkBungalowInstagram, 9], [S.linkAtvWhatsapp, 33], [S.linkAtvAffiliate, 17],
  [S.linkGlampingWebsite, 12], [S.linkGlampingBooking, 26], [id(0x300011), 38], [id(0x300012), 6],
];

/** AI örnekleri (ADM-11, A-15): uydurma sağlayıcının kapanmış ve geçerli fiyatı. Gerçek bir sağlayıcının fiyatı değildir. */
const AI_PRICES = [id(0x800001), id(0x800002)];
const AI_PROVIDER = 'ornek';

/** Çıkış ilçeleri (ilki en sık) ve bölgeler: arama örnekleri. */
const ORIGINS = [S.districtKadikoy, S.districtUskudar, S.districtBesiktas, S.districtIzmit];

/**
 * Katalog fikstürü ve panelin örnekleri. `staging` yalnız katalog fikstürünü alır. `mediaDir` verilirse örnek görüntülerin
 * dosyaları da medya deposuna yazılır; verilmezse (testler) panel görüntü yerine "dosya bulunamadı" gösterir.
 */
export async function seedWithOperations(opts: Omit<SeedOptions, 'extra'> & { mediaDir?: string }): Promise<void> {
  if (opts.profile === 'staging') return seedSynthetic(opts);
  await seedSynthetic({ ...opts, extra: { clear: clearOperations, seed: seedOperations } });
  const log = opts.log ?? console.log;
  log('panelin işletim örnekleri yüklendi: iş geçmişi, gönderim, ölçüm, arama, karar verilmiş plan, revizyon, belge, medya, aday tesis, bildirim, doğa uyarısı');
  if (opts.mediaDir !== undefined) log(`örnek görüntüler yazıldı: ${String(await writeSampleMedia(opts.mediaDir))} dosya`);
}

/** Önceki yüklemenin satırları. Plan kararı sentetik tesise bağlıdır: tesis silinmeden ÖNCE çağrılır. */
async function clearOperations(q: Q): Promise<void> {
  await q('DELETE FROM ledger.expense WHERE trip_id::text LIKE $1', [`${PREFIX}%`]);
  await q('DELETE FROM trips.trip WHERE id::text LIKE $1', [`${PREFIX}%`]);
  await q('DELETE FROM identity.deletion_request WHERE subject_id = ANY($1::uuid[])', [SUPPORT_USERS]);
  await q('DELETE FROM identity.app_user WHERE id = ANY($1::uuid[])', [SUPPORT_USERS]);
  await q(`DELETE FROM radar.radar_search WHERE request_id LIKE 'synthetic-%'`);
  await q(`DELETE FROM catalog.place_question_count WHERE place_id IN (SELECT id FROM catalog.place WHERE name LIKE '[TEST]%')`);
  // E-postanın işi kuyrukta e-posta kimliğiyle durur: önce iş geçmişi, sonra e-posta.
  await q(`DELETE FROM platform.job_run WHERE job_id LIKE 'synthetic-%'
              OR job_id IN (SELECT e.id::text FROM notifications.email_outbox e WHERE e.dedupe_key LIKE 'synthetic-%')`);
  await q(`DELETE FROM notifications.email_outbox WHERE dedupe_key LIKE 'synthetic-%'`);
  await q('DELETE FROM notifications.sms_outbox WHERE to_number LIKE $1', [`${PHONE}%`]);
  await q('DELETE FROM notifications.notification WHERE id::text LIKE $1', [`${PREFIX}%`]);
  await q('DELETE FROM notifications.device_token WHERE id::text LIKE $1', [`${PREFIX}%`]);
  await q('DELETE FROM platform.retention_run WHERE id::text LIKE $1', [`${PREFIX}%`]);
  await q('DELETE FROM catalog.report WHERE id::text LIKE $1', [`${PREFIX}%`]);
  await q('DELETE FROM catalog.nature_alert WHERE id::text LIKE $1', [`${PREFIX}%`]);
  // Bekleme listesi davet koduna bağlıdır: önce kayıt, sonra kod. Denemede etkinleştirilen sıralama sürümü kalır.
  await q(
    `WITH gone AS (DELETE FROM identity.waitlist_entry WHERE email_normalized LIKE $2 RETURNING beta_invite_id)
     DELETE FROM identity.beta_invite b WHERE (b.id::text LIKE $1 OR b.id IN (SELECT beta_invite_id FROM gone))
        AND NOT EXISTS (SELECT 1 FROM identity.beta_invite_redemption r WHERE r.beta_invite_id = b.id)`,
    [`${PREFIX}%`, `%${MAIL}`],
  );
  // 0079 geri alınıp yeniden uygulanınca satırın kimliği değişir: örnek taslak gerekçesinden de tanınır.
  await q(`DELETE FROM radar.ranking_version WHERE status = 'draft' AND (id::text LIKE $1 OR reason LIKE '[TEST]%')`, [`${PREFIX}%`]);
  // Sağlayıcı (0077): denemede girilen anahtar kalır, örnek partner bağı ve örnek satırlar gider.
  await q('UPDATE outbound.provider SET partner_id = NULL, enabled = false WHERE partner_id = ANY($1::uuid[])', [PARTNERS]);
  await q(`DELETE FROM outbound.provider_booking WHERE event_ref LIKE 'ornek-%'`);
  await q(`DELETE FROM outbound.provider_call WHERE tracking_id LIKE 'ornek-%'`);
  await q('DELETE FROM outbound.provider_request WHERE id::text LIKE $1', [`${PREFIX}%`]);
  await q(`DELETE FROM outbound.provider_destination WHERE name LIKE '[TEST]%'`);
  // Yerel denemede örnek partnere eklenen bağlantı da gider; partner başka türlü silinemez.
  await q('DELETE FROM outbound.outbound_click WHERE link_id = ANY($1::uuid[])', [[...OUTBOUND_LINKS, ...PRODUCTS.map(([link]) => link), ...CLICKED.map(([link]) => link)]]);
  await q('DELETE FROM outbound.outbound_link WHERE id = ANY($1::uuid[]) OR partner_id = ANY($2::uuid[])', [OUTBOUND_LINKS, PARTNERS]);
  await q('DELETE FROM outbound.domain_request WHERE id::text LIKE $1 OR partner_id = ANY($2::uuid[])', [`${PREFIX}%`, PARTNERS]);
  await q('DELETE FROM outbound.affiliate_partner WHERE id = ANY($1::uuid[])', [PARTNERS]);
  // Aday tesisler (0076): gerçek kaynak yüklenmişse yalnız örnek satırlar gider, kaynağın sürümü kalır.
  await q(`DELETE FROM research.candidate WHERE external_id LIKE 'synthetic-%'`);
  await q('DELETE FROM research.import_rule WHERE id::text LIKE $1', [`${PREFIX}%`]);
  await q(`DELETE FROM research.source_place WHERE external_id LIKE 'synthetic-%'`);
  await q(`UPDATE research.source SET release = NULL, loaded_at = NULL, place_count = 0 WHERE release LIKE 'ornek%'`);
  // AI çağrıları: sayaç gerçek çağrılarla ortaktır, örnek satırların payı düşülür; denemede kullanılmış fiyat kalır.
  await q(
    `UPDATE assistant.ai_budget_counter c
        SET calls = greatest(c.calls - x.calls, 0), parse_calls = greatest(c.parse_calls - x.parse, 0), narrate_calls = greatest(c.narrate_calls - x.narrate, 0),
            summary_calls = greatest(c.summary_calls - x.summary, 0), cost_micros = greatest(c.cost_micros - x.cost, 0)
       FROM (${AI_COUNTS}) x
      WHERE c.day = x.day AND c.actor_ref = x.actor_ref`,
    [`${PREFIX}%`],
  );
  await q('DELETE FROM assistant.ai_call_ledger WHERE id::text LIKE $1', [`${PREFIX}%`]);
  await q('DELETE FROM assistant.model_price p WHERE p.provider = $1 AND NOT EXISTS (SELECT 1 FROM assistant.ai_call_ledger l WHERE l.model_price_id = p.id)', [AI_PROVIDER]);
  await q(`DELETE FROM platform.analytics_event WHERE actor_ref IN (SELECT sha256(convert_to('synthetic-' || n, 'UTF8')) FROM generate_series(1, 9) n)`);
}

async function seedOperations(q: Q): Promise<void> {
  await seedCatalogSamples(q);
  await jobs(q);
  await deliveries(q);
  await trips(q);
  await analytics(q);
  await searches(q);
  await placeQuestions(q);
  await outbound(q);
  await providers(q);
  await candidates(q);
  await reports(q);
  await natureAlerts(q);
  await beta(q);
  await support(q);
  await savedSearches(q);
  await assistantCalls(q);
  await security(q);
}

/** Örnek çağrıların sayaçtaki payı: bütün kullanıcılar (…0000) ve ziyaretçi havuzu (…0001). Bütçeden dönen çağrı sayılmaz. */
const AI_COUNTS = `
  SELECT assistant.ai_day(l.created_at) AS day, r.actor_ref, count(*)::int AS calls, count(*) FILTER (WHERE l.purpose = 'parse')::int AS parse,
         count(*) FILTER (WHERE l.purpose = 'narrate')::int AS narrate, count(*) FILTER (WHERE l.purpose = 'summary')::int AS summary, sum(l.cost_micros)::bigint AS cost
    FROM assistant.ai_call_ledger l
   CROSS JOIN LATERAL (SELECT '00000000-0000-0000-0000-000000000000'::uuid AS actor_ref UNION ALL SELECT '00000000-0000-0000-0000-000000000001'::uuid WHERE l.actor_kind = 'anonymous') r
   WHERE l.id::text LIKE $1 AND l.status <> 'budget_denied'
   GROUP BY 1, 2`;

/**
 * Son iki haftanın AI çağrıları (ADM-11): her sonuç ve sık görülen nedenler. Süren çağrı yazılmaz (süpürme işi onu gerçek
 * sayaçtan düşer) ve servisin durumu yazılmaz: onu api kendisi bildirir (EXC-01).
 */
async function assistantCalls(q: Q): Promise<void> {
  await q(
    `INSERT INTO assistant.model_price (id, provider, model_id, input_micros_per_mtok, output_micros_per_mtok, cache_read_micros_per_mtok, region_multiplier, source_url, verified_at, valid_from, valid_to, created_by_admin_id, reason) VALUES
       ($1, $3, 'ornek-kucuk-1', 300000, 1800000, NULL, 1.000, 'https://ornek.invalid/fiyatlar', now() - interval '21 days', now() - interval '20 days', now() - interval '6 days', $4, '[TEST] İlk fiyat, örnek kayıt.'),
       ($2, $3, 'ornek-kucuk-1', 250000, 1500000, 25000, 1.000, 'https://ornek.invalid/fiyatlar', now() - interval '7 days', now() - interval '6 days', NULL, $4, '[TEST] Sağlayıcı fiyatı düşürdü, örnek kayıt.')
     ON CONFLICT DO NOTHING`,
    [AI_PRICES[0], AI_PRICES[1], AI_PROVIDER, S.adminSubmitter],
  );
  await q(
    `INSERT INTO assistant.ai_call_ledger (created_at, id, actor_ref, actor_kind, purpose, prompt_version, model_price_id, status, reserved_cost_micros,
            input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, llm_calls, cost_micros, settled_at, latency_ms, error_code)
     SELECT z.at, ($1 || lpad(to_hex(8392704 + z.d * 64 + z.n), 12, '0'))::uuid, ($1 || lpad(to_hex(8454144 + z.s % 23), 12, '0'))::uuid, z.actor, z.purpose,
            CASE WHEN z.status NOT IN ('budget_denied', 'timeout', 'unknown') THEN z.purpose || '-v1' END, p.id, z.status, CASE WHEN z.status = 'budget_denied' THEN 0 ELSE 9000 END,
            z.input, z.output, CASE WHEN z.input IS NOT NULL THEN 0 END, CASE WHEN z.input IS NOT NULL THEN 0 END, CASE WHEN z.status = 'budget_denied' THEN 0 WHEN z.input IS NOT NULL THEN 1 END,
            CASE WHEN z.status = 'budget_denied' THEN 0 WHEN z.input IS NULL THEN 9000 ELSE assistant.ai_cost(p, z.input, z.output, 0, 0) END,
            z.at + make_interval(secs => coalesce(z.latency, 0) / 1000.0), z.latency, z.code
       FROM (SELECT y.*,
                    CASE WHEN y.status IN ('ok', 'rejected_output', 'error') THEN y.size + y.s % 340 END AS input,
                    CASE WHEN y.status IN ('ok', 'rejected_output', 'error') THEN y.size / 6 + y.s % 90 END AS output,
                    CASE y.status WHEN 'budget_denied' THEN NULL WHEN 'timeout' THEN 8000 ELSE y.size + y.s * 97 % 1500 END AS latency,
                    CASE y.status WHEN 'rejected_output' THEN (ARRAY['v4_numeric_in_text', 'v5_forbidden_term', 'v3_unknown_entity', 'r_length'])[1 + y.s % 4]
                                  WHEN 'error' THEN (ARRAY['provider_error', 'schema'])[1 + y.s % 2] WHEN 'timeout' THEN 'timeout' WHEN 'unknown' THEN 'aborted'
                                  WHEN 'budget_denied' THEN CASE WHEN y.actor = 'anonymous' THEN 'budget_pool' ELSE 'budget_actor_calls' END
                                  ELSE CASE WHEN y.purpose = 'parse' AND y.s % 17 = 4 THEN 'evidence_dropped' END END AS code
               FROM (SELECT x.*, CASE x.purpose WHEN 'parse' THEN 1100 WHEN 'narrate' THEN 1700 ELSE 800 END AS size,
                            CASE WHEN x.s % 29 = 7 THEN 'error' WHEN x.s % 31 = 5 THEN 'timeout' WHEN x.s % 37 = 9 THEN 'budget_denied' WHEN x.s % 53 = 11 THEN 'unknown'
                                 WHEN x.s % 13 = 3 AND x.purpose <> 'parse' THEN 'rejected_output' ELSE 'ok' END AS status
                       FROM (SELECT d, n, d * 31 + n * 7 AS s, now() - make_interval(days => d, mins => n * 53 % 600) AS at,
                                    (ARRAY['parse', 'narrate', 'parse', 'narrate', 'summary'])[1 + (d + n) % 5] AS purpose, (ARRAY['user', 'anonymous', 'user', 'guest'])[1 + (d * 3 + n) % 4] AS actor
                               FROM generate_series(0, 13) d CROSS JOIN LATERAL generate_series(1, 9 + (d * 5) % 11) n) x) y) z
       JOIN assistant.model_price p ON p.id = CASE WHEN z.at >= now() - interval '6 days' THEN $3::uuid ELSE $2::uuid END
      WHERE to_regclass('assistant.ai_call_ledger_' || to_char(z.at AT TIME ZONE 'UTC', 'YYYY_MM')) IS NOT NULL`,
    [PREFIX, AI_PRICES[0], AI_PRICES[1]],
  );
  await q(
    `INSERT INTO assistant.ai_budget_counter AS c (day, actor_ref, calls, parse_calls, narrate_calls, summary_calls, cost_micros)
     SELECT day, actor_ref, calls, parse, narrate, summary, cost FROM (${AI_COUNTS}) x
     ON CONFLICT (day, actor_ref) DO UPDATE SET calls = c.calls + excluded.calls, parse_calls = c.parse_calls + excluded.parse_calls, narrate_calls = c.narrate_calls + excluded.narrate_calls,
       summary_calls = c.summary_calls + excluded.summary_calls, cost_micros = c.cost_micros + excluded.cost_micros, updated_at = now()`,
    [`${PREFIX}%`],
  );
}

/**
 * Doğa uyarıları (0086, A-25): her tür, önem ve durum en az bir kez; süresi geçen ve kaldırılan dahil. Metin ve kaynak örnektir, gerçek bir
 * duyuruyu taklit etmez.
 */
async function natureAlerts(q: Q): Promise<void> {
  // [sıra, tür, önem, başlık, açıklama, kaç gün önce başladı, kaç gün sürer, durum, ilçeler]
  const rows: readonly (readonly [number, string, string, string, string | null, number, number, string, readonly string[]])[] = [
    [1, 'forest_ban', 'critical', '[TEST] Ormana giriş yasağı', 'Örnek kayıt: ateş yakmak ve ormanda konaklamak yasak.', 5, 60, 'active', [S.districtKartepe, S.districtIzmit]],
    [2, 'fire_risk', 'warning', '[TEST] Yangın riski yüksek', null, 1, 10, 'active', [S.districtDemirkoy]],
    [3, 'protected_area', 'info', '[TEST] Koruma alanında rehbersiz yürüyüş yok', 'Örnek kayıt: longoz ormanında yalnız işaretli yol.', 90, 180, 'active', [S.districtDemirkoy]],
    [4, 'road_closed', 'warning', '[TEST] Yayla yolu kapalı', null, 20, 12, 'active', [S.districtKartepe]],
    [5, 'road_closed', 'info', '[TEST] Göl çevresinde yol çalışması', null, 3, 14, 'cancelled', [S.districtSapanca]],
  ];
  for (const [n, kind, severity, title, detail, ago, days, status, districts] of rows) {
    await q(
      `INSERT INTO catalog.nature_alert (id, kind, severity, title, detail, starts_on, ends_on, source, source_url, status)
       VALUES ($1, $2, $3, $4, $5, current_date - $6::integer, current_date - $6::integer + $7::integer, 'Örnek duyuru (gerçek değil)', 'https://example.test/duyuru', $8)`,
      [id(0x860000 + n), kind, severity, title, detail, ago, days, status],
    );
    await q('INSERT INTO catalog.nature_alert_district (alert_id, district_id) SELECT $1, unnest($2::uuid[])', [id(0x860000 + n), [...districts]]);
  }
  await q(
    `INSERT INTO catalog.nature_alert (id, kind, severity, title, starts_on, ends_on, source, source_url, origin, external_id, event_point, radius_km, magnitude, occurred_at)
     VALUES ($1, 'earthquake', 'info', '[TEST] 4,6 büyüklüğünde deprem', current_date - 1, current_date + 2, 'EMSC-CSEM SeismicPortal (CC BY 4.0)', 'https://www.seismicportal.eu', 'emsc',
             'synthetic-1', ext.ST_SetSRID(ext.ST_MakePoint(30.4, 40.8), 4326)::ext.geography, 50, 4.6, now() - interval '1 day')`,
    [id(0x86000f)],
  );
}

/** İş geçmişi (son 24 saat ve hafta), saklama adımları, sonuçlanmış komutlar. */
async function jobs(q: Q): Promise<void> {
  // [kuyruk, kaç dakikada bir, kaç satır, olağan süre (ms)]. Dakikalık işler seyreltilmiştir: liste okunur kalsın.
  const regular: readonly (readonly [string, number, number, number])[] = [
    ['email-sweep', 45, 30, 40], ['poll-close', 45, 30, 35], ['poll-reminder', 60, 24, 60], ['ai-ledger-sweep', 60, 24, 25],
    ['license-expiry', 60, 24, 180], ['trip-lifecycle', 60, 24, 220], ['account-purge', 60, 24, 45], ['data-retention', 60, 24, 1400],
    ['iys-sync', 60, 24, 320], ['media-sweep', 60, 24, 35], ['weather-prewarm', 180, 8, 21000], ['travel-matrix-prewarm', 1440, 7, 48000],
    ['partition-maintenance', 1440, 7, 240], ['radar-retention', 1440, 7, 130], ['notification-digest', 1440, 7, 900],
    ['trip-weather-alert', 1440, 7, 260], ['trip-booking-reminder', 1440, 7, 90], ['nature-earthquakes', 30, 48, 640], ['trip-nature-alert', 120, 12, 80], ['trip-purge', 1440, 7, 70], ['analytics-retention', 1440, 7, 110], ['ai-reference', 1440, 7, 540],
    ['weekly-freshness-digest', 4500, 1, 420], ['candidate-import', 15, 96, 60], ['provider-sync', 15, 96, 1900], ['report-sla-watch', 15, 96, 30],
  ];
  for (const [queue, every, count, ms] of regular) {
    await q(
      `INSERT INTO platform.job_run (id, queue, job_id, trigger, attempt, outcome, started_at, finished_at, duration_ms)
       SELECT uuidv7(-(x.ago)), $1::text, 'synthetic-' || $1::text || '-' || n, 'schedule', 1, 'ok', now() - x.ago, now() - x.ago + x.ms * interval '1 ms', x.ms
         FROM generate_series(1, $3::integer) n
        CROSS JOIN LATERAL (SELECT make_interval(mins => n * $2::integer) AS ago, $4::integer + (n * 37) % greatest($4::integer / 3, 1) AS ms) x`,
      [queue, every, count, ms],
    );
  }
  // Olaydan doğan işler ve sorunlar: her sonuç ve tetik en az bir kez. [kuyruk, iş, kaç dk önce, deneme, sonuç, hata, süre]
  const events: readonly (readonly [string, string, number, number, string, string | null, number, string])[] = [
    ['push-send', 'a', 38, 1, 'retry', 'network', 5200, 'event'], ['push-send', 'a', 36, 2, 'retry', 'network', 5100, 'event'],
    ['push-send', 'a', 33, 3, 'dead', 'network', 5300, 'event'], ['push-send', 'b', 190, 1, 'ok', null, 310, 'event'],
    ['push-send', 'c', 420, 1, 'ok', null, 280, 'event'], ['sms-send', 'a', 75, 1, 'ok', null, 640, 'event'],
    ['sms-send', 'b', 310, 1, 'dead', 'sms_provider_missing', 12, 'event'], ['sms-send', 'c', 290, 1, 'ok', null, 700, 'event'],
    ['notify-fanout', 'a', 55, 1, 'ok', null, 90, 'event'], ['notify-fanout', 'b', 130, 1, 'retry', 'ECONNRESET', 45, 'event'],
    ['notify-fanout', 'b', 129, 2, 'ok', null, 88, 'event'], ['notify-fanout', 'c', 600, 1, 'ok', null, 95, 'event'],
    ['trip-place-listing', 'a', 700, 1, 'ok', null, 60, 'event'], ['travel-time-invalidate', 'a', 1100, 1, 'ok', null, 30, 'event'],
    ['weather-prewarm', 'el', 250, 1, 'retry', 'job_timeout', 120000, 'manual'], ['weather-prewarm', 'el', 247, 2, 'ok', null, 23500, 'manual'],
    ['media-process', 'a', 300, 1, 'ok', null, 1250, 'event'], ['media-process', 'b', 360, 1, 'ok', null, 410, 'event'],
    ['provider-request', 'a', 95, 1, 'ok', null, 820, 'event'], ['provider-request', 'b', 200, 1, 'ok', null, 1140, 'event'],
    ['report-alert', 'a', 120, 1, 'ok', null, 45, 'event'], ['report-alert', 'b', 300, 1, 'ok', null, 52, 'event'],
  ];
  for (const [queue, job, ago, attempt, outcome, error, ms, trigger] of events) {
    await q(
      `INSERT INTO platform.job_run (id, queue, job_id, trigger, attempt, outcome, error_code, started_at, finished_at, duration_ms)
       VALUES (uuidv7(-$8::interval), $1::text, 'synthetic-' || $1::text || '-' || $2::text, $3, $4, $5, $6, now() - $8::interval, now() - $8::interval + $7::integer * interval '1 ms', $7)`,
      [queue, job, trigger, attempt, outcome, error, ms, `${ago} minutes`],
    );
  }
  // Saklama: 28 adımın bir haftası; bir adım hata verip sonra düzelmiş, biri hâlâ hatalı.
  await q(
    `INSERT INTO platform.retention_run (id, step, started_at, finished_at, affected, result)
     SELECT ($1::text || lpad(to_hex(65536 + s.n * 16 + d), 12, '0'))::uuid, s.step, t.at, t.at + interval '40 ms',
            CASE WHEN x.bad THEN 0 ELSE (s.n * 13 + d * 7) % 90 END, CASE WHEN x.bad THEN 'error' ELSE 'ok' END
       FROM unnest(platform.retention_steps()) WITH ORDINALITY AS s(step, n)
      CROSS JOIN generate_series(0, 6) d
      CROSS JOIN LATERAL (SELECT now() - make_interval(days => d, mins => 25) AS at) t
      CROSS JOIN LATERAL (SELECT (s.step = 'ledger_export' AND d = 0) OR (s.step = 'travel_time_cache' AND d IN (2, 3)) AS bad) x`,
    [PREFIX],
  );
  // Komutlar silinmez ve değişmez: bir kez yazılır, zamanı ilk yüklemenin zamanıdır.
  await q(
    `INSERT INTO platform.job_command (id, queue, kind, job_run_id, job_id, reason, status, requested_by_admin_id, created_at, claimed_at, finished_at, result_code, affected)
     VALUES ($1, 'weather-prewarm', 'pause', NULL, NULL, '[TEST] Hava servisi bakımda, çağrılar durdurulsun.', 'done', $5, now() - interval '6 hours', now() - interval '6 hours', now() - interval '6 hours', 'paused', NULL),
            ($2, 'weather-prewarm', 'resume', NULL, NULL, '[TEST] Bakım bitti, kuyruk yeniden açılsın.', 'done', $5, now() - interval '5 hours', now() - interval '5 hours', now() - interval '5 hours', 'resumed', NULL),
            ($3, 'email-send', 'retry_job', $6::text::uuid, $6::text, '[TEST] Sunucu döndü, ileti yeniden denensin.', 'failed', $5, now() - interval '3 hours', now() - interval '3 hours', now() - interval '3 hours', 'job_not_found', NULL),
            ($4, 'iys-sync', 'run_now', NULL, NULL, '[TEST] Gün sonu aktarımı beklemeden çalışsın.', 'expired', $5, now() - interval '1 day', NULL, now() - interval '23 hours 50 minutes', 'not_claimed', NULL)
     ON CONFLICT (id) DO NOTHING`,
    [id(0x101), id(0x102), id(0x103), id(0x104), S.adminApprover, id(0x204)],
  );
}

/** Bildirim kuyruğu (ADM-06, A-06): her neden, durum, sonuç ve süre durumu en az bir kez. */
async function reports(q: Q): Promise<void> {
  type Closed = readonly ['resolved' | 'rejected', 'content_removed' | 'data_corrected' | 'no_action' | 'duplicate', string | null, number];
  // [sıra, tesis, kaynak, neden, öncelik, bildiren, alındı (saat önce), üstlenen, metin, yazı no, uyarılar, kapanış [durum, sonuç, not, saat önce]]
  const rows: readonly (readonly [number, string, string, string, string, number | null, number, string | null, string | null, string | null, readonly string[], Closed | null])[] = [
    [1, S.placeGlamping, 'official_notice', 'official', 'p0', null, 26, S.adminApprover, '[TEST] Tesisin belgesi iptal edildi; ilanın yayından kaldırılması isteniyor.', '[TEST] KEP-2026/1187', ['received', 'warning', 'alarm', 'breached'], null],
    [2, S.placeBungalow, 'official_notice', 'official', 'p0', null, 21, null, '[TEST] Tesis adı ve belge numarası hakkında bilgi isteniyor.', '[TEST] E-2026/40412', ['received', 'warning', 'alarm'], null],
    [3, S.placeCamp, 'official_notice', 'official', 'p0', null, 2, null, null, '[TEST] E-2026/40533', ['received'], null],
    [4, S.placeBungalow, 'user', 'license', 'p1', 1, 30, S.adminApprover, '[TEST] Tabelada başka bir belge numarası yazıyor.', null, ['received'], null],
    [5, S.placeGlamping, 'guest', 'license', 'p1', 2, 5, null, '[TEST] Belge numarasını sorguladım, kayıt bulunamadı.', null, ['received'], null],
    [6, S.placeBungalow, 'user', 'price', 'p2', 1, 23, null, '[TEST] Hafta sonu fiyatı sitede yazandan yüksek söylendi.', null, [], null],
    [7, S.placeCamp, 'guest', 'closed', 'p2', 3, 14, null, '[TEST] Kapıda kışın kapalı olduğu yazıyordu.', null, [], null],
    [8, S.placeAtv, 'user', 'contact', 'p2', 4, 4, null, '[TEST] Telefon numarası başkasına ait.', null, [], null],
    [9, S.placeCamp, 'user', 'photo', 'p2', 5, 1, null, null, null, [], null],
    [10, SAMPLE_IDS.placeSuspended, 'official_notice', 'official', 'p0', null, 500, S.adminApprover, '[TEST] İlanın kaldırılması isteniyor.', '[TEST] KEP-2026/0911', ['received'], ['resolved', 'content_removed', '[TEST] İlan 40 dakika içinde kaldırıldı, yazı cevaplandı.', 499]],
    [11, S.placeBungalow, 'user', 'contact', 'p2', 6, 80, S.adminApprover, '[TEST] WhatsApp numarası çalışmıyor.', null, [], ['resolved', 'data_corrected', null, 70]],
    [12, S.placeAtv, 'guest', 'price', 'p2', 7, 120, S.adminApprover, '[TEST] Fiyat çok yüksek.', null, [], ['rejected', 'no_action', '[TEST] Tesis arandı, sitedeki fiyat doğru.', 90]],
    [13, S.placeBungalow, 'user', 'contact', 'p2', 8, 79, S.adminApprover, '[TEST] Numara kapalı.', null, [], ['rejected', 'duplicate', null, 69]],
    [14, S.placeCamp, 'user', 'other', 'p2', 1, 200, S.adminApprover, '[TEST] Yol tarifi eski girişe götürüyor.', null, [], ['resolved', 'data_corrected', null, 190]],
  ];
  const at = (hours: number): string => `${String(hours)} hours`;
  for (const [n, place, source, reason, priority, reporter, got, assignee, text, ref, alerts, closed] of rows) {
    const report = id(0x500000 + n);
    await q(
      `INSERT INTO catalog.report (id, place_id, source, reason, description, reporter_rate_key, priority, received_at, sla_due_at, official_ref, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, CASE WHEN $6::integer IS NOT NULL THEN sha256(convert_to('synthetic-reporter-' || $6::integer, 'UTF8')) END, $7,
               now() - $8::interval, now() - $8::interval + interval '24 hours', $9, now() - $8::interval, now() - $8::interval)`,
      [report, place, source, reason, text, reporter, priority, at(got), ref],
    );
    if (assignee !== null) await q(`UPDATE catalog.report SET status = 'in_progress', assigned_admin_id = $2, version = 2 WHERE id = $1`, [report, assignee]);
    if (closed !== null) {
      const [status, resolution, note, ago] = closed;
      await q(
        `UPDATE catalog.report SET status = $2, resolution = $3, resolution_note = $4, resolved_by_admin_id = $5, resolved_at = now() - $6::interval, updated_at = now() - $6::interval, version = 3 WHERE id = $1`,
        [report, status, resolution, note, S.adminApprover, at(ago)],
      );
    }
    const after: Record<string, number> = { received: 0, warning: 12, alarm: 20, breached: 24 };
    for (const kind of alerts) {
      await q(`INSERT INTO catalog.report_alert (report_id, kind, created_at, claimed_at) VALUES ($1, $2, now() - $3::interval, now() - $3::interval)`, [report, kind, at(got - (after[kind] ?? 0))]);
    }
  }
  // 5 numaralı bildirimin uyarısı hiç gitmemiş: panelde "Gönderilemedi" görünür, çalışan worker 15 dakikada bir yeniden dener.
  await q(
    `UPDATE catalog.report_alert SET mail_ids = ARRAY(SELECT e.id FROM notifications.email_outbox e WHERE e.dedupe_key = 'synthetic-23') WHERE report_id = $1 AND kind = 'received'`,
    [id(0x500005)],
  );
  await q(`INSERT INTO catalog.report_takedown (report_id, place_id, admin_user_id, created_at) VALUES ($1, $2, $3, now() - interval '499 hours')`, [
    id(0x50000a), SAMPLE_IDS.placeSuspended, S.adminApprover,
  ]);
}

/** E-posta, SMS ve İYS satırları: her durum en az bir kez. */
async function deliveries(q: Q): Promise<void> {
  // [sıra, şablon, tür, durum, deneme, hata, kaç dk önce]
  const mails: readonly (readonly [number, string, string, string, number, string | null, number])[] = [
    [1, 'login_code', 'security', 'sent', 1, null, 12], [2, 'trip_notice', 'transactional', 'sent', 1, null, 40],
    [3, 'daily_digest', 'transactional', 'sent', 2, null, 300], [4, 'admin_password_changed', 'security', 'failed', 5, 'smtp_timeout', 95],
    [5, 'login_code', 'security', 'expired', 3, 'too_late', 130], [6, 'waitlist_marketing_confirm', 'transactional', 'sent', 1, null, 220],
    [7, 'daily_digest', 'transactional', 'suppressed', 0, 'unsubscribe', 301], [8, 'trip_notice', 'transactional', 'suppressed', 0, 'scope_lost', 410],
    [9, 'guest_upgrade_code', 'security', 'sent', 1, null, 520], [10, 'account_deletion_scheduled', 'transactional', 'sent', 1, null, 640],
    [11, 'admin_register_verify', 'security', 'sent', 1, null, 760], [12, 'admin_password_reset', 'security', 'failed', 5, 'smtp_rcpt_550', 900],
    [13, 'guest_rejoin_code', 'security', 'sent', 1, null, 1000], [14, 'login_code', 'security', 'sent', 1, null, 1100],
    [15, 'daily_digest', 'transactional', 'sent', 1, null, 1740], [16, 'login_code', 'security', 'sent', 1, null, 2900],
    [17, 'trip_notice', 'transactional', 'sent', 1, null, 4300], [19, 'admin_freshness_digest', 'transactional', 'sent', 1, null, 4500], [18, 'link_identity_code', 'security', 'expired', 1, 'expired', 5200],
    [20, 'admin_report_alert', 'transactional', 'sent', 1, null, 120], [23, 'admin_report_alert', 'transactional', 'suppressed', 0, 'scope_lost', 700],
    [24, 'password_changed', 'security', 'sent', 1, null, 26],
  ];
  for (const [n, template, category, status, attempts, error, ago] of mails) {
    await q(
      `INSERT INTO notifications.email_outbox (id, category, to_address, to_address_hmac, template_code, template_version, status, attempts, last_error_code, created_at, sent_at, closed_at, dedupe_key)
       VALUES (uuidv7(-$8::interval), $1, $2::text, sha256(convert_to($2::text, 'UTF8')), $3, '1', $4::text, $5, $6, now() - $8::interval,
               CASE WHEN $4::text = 'sent' THEN now() - $8::interval + interval '3 seconds' END,
               CASE WHEN $4::text IN ('sent', 'suppressed', 'expired') THEN now() - $8::interval + interval '3 seconds' END, $7)`,
      [category, `uye.${n}${MAIL}`, template, status, attempts, error, `synthetic-${n}`, `${ago} minutes`],
    );
  }
  // Bekleyen ve yeniden denenecek ileti. Worker çalışıyorsa bekleyeni bir dakikada gönderir (yerelde dosyaya; adres .invalid).
  await q(
    `INSERT INTO notifications.email_outbox (id, category, to_address, to_address_hmac, template_code, template_version, payload, status, attempts, last_error_code, next_attempt_at, created_at, dedupe_key)
     VALUES (uuidv7(-interval '4 minutes'), 'transactional', 'uye.21' || $1, sha256('21'), 'account_deletion_scheduled', '1', $2, 'pending', 0, NULL, now(), now() - interval '4 minutes', 'synthetic-21'),
            (uuidv7(-interval '9 minutes'), 'transactional', 'uye.22' || $1, sha256('22'), 'account_deletion_scheduled', '1', $2, 'failed', 2, 'smtp_unreachable', now() + interval '1 day', now() - interval '9 minutes', 'synthetic-22')`,
    [MAIL, JSON.stringify({ effectiveAt: '2027-01-15T09:00:00Z' })],
  );
  // Kalıcı başarısız iletinin ölü işi: panelde "Yeniden dene" görünür (kuyrukta karşılığı yoksa komut bunu söyler).
  await q(
    `INSERT INTO platform.job_run (id, queue, job_id, trigger, attempt, outcome, error_code, started_at, finished_at, duration_ms)
     SELECT uuidv7(-interval '94 minutes'), 'email-send', e.id::text, 'event', 5, 'dead', 'smtp_timeout', now() - interval '94 minutes', now() - interval '94 minutes' + interval '30 seconds', 30000
       FROM notifications.email_outbox e WHERE e.dedupe_key = 'synthetic-4'`,
  );
  // SMS: [sıra, şablon, durum, deneme, hata, kaç dk önce]
  const sms: readonly (readonly [number, string, string, number, string | null, number])[] = [
    [11, 'admin_login_code', 'sent', 1, null, 75], [12, 'admin_provider_test', 'sent', 1, null, 290],
    [13, 'admin_login_code', 'failed', 1, 'provider_missing', 310], [14, 'admin_login_code', 'expired', 2, 'too_late', 800],
    [15, 'admin_login_code', 'sent', 1, null, 1300],
  ];
  for (const [n, template, status, attempts, error, ago] of sms) {
    await q(
      `INSERT INTO notifications.sms_outbox (id, to_number, template_code, not_after, status, attempts, last_error_code, created_at, sent_at, finished_at)
       VALUES (uuidv7(-$6::interval), $1, $2, now() - $6::interval + interval '5 minutes', $3::text, $4, $5, now() - $6::interval,
               CASE WHEN $3::text = 'sent' THEN now() - $6::interval + interval '2 seconds' END, now() - $6::interval + interval '2 seconds')`,
      [`${PHONE}00${n}`, template, status, attempts, error, `${ago} minutes`],
    );
  }
  await q(
    `INSERT INTO identity.app_user (id, email_normalized, email_verified_at, display_name, signup_via)
     SELECT u.id, 'plan.uyesi.' || u.n || $2, now(), '[TEST] Üye ' || u.n, 'admin_seed' FROM unnest($1::uuid[]) WITH ORDINALITY AS u(id, n)
     ON CONFLICT (id) DO NOTHING`,
    [USERS, MAIL],
  );
  // İzin kayıtları silinmez (0061): bir kez yazılır, karar saati ilk yüklemenin saatidir.
  await q(
    `INSERT INTO identity.consent_record (id, subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status, iys_synced_at)
     SELECT v.id, 'user', v.u, 'marketing_email', v.action, 'pazarlama', '1', v.channel, v.status, CASE WHEN v.status = 'synced' THEN now() END
       FROM (VALUES ($1::uuid, $4::uuid, 'granted', 'web', 'synced'), ($2::uuid, $5::uuid, 'granted', 'mobile', 'failed'),
                    ($3::uuid, $4::uuid, 'withdrawn', 'web', 'pending'), ($6::uuid, $7::uuid, 'granted', 'web', 'failed'),
                    ($8::uuid, $7::uuid, 'withdrawn', 'web', 'pending')) AS v(id, u, action, channel, status)
     ON CONFLICT (id) DO NOTHING`,
    [id(0x301), id(0x302), id(0x303), USERS[0], USERS[1], id(0x305), USERS[2], id(0x306)],
  );
  // Elle çözüm bekleyen iki karar (0087): birinde geçersiz sayma talebi açık, öbürü kişinin sonraki kararını bekletiyor.
  await q(
    `INSERT INTO identity.iys_case (consent_id, attempts, last_attempt_at, void_requested_by_admin_id, void_requested_at, void_reason)
     VALUES ($1, 5, now() - interval '3 hours', $3, now() - interval '2 hours', '[TEST] Adres kapanmış, İYS kabul etmiyor.'), ($2, 5, now() - interval '5 hours', NULL, NULL, NULL)
     ON CONFLICT (consent_id) DO NOTHING`,
    [id(0x302), id(0x305), S.adminApprover],
  );
  await pushes(q);
}

/** Telefon bildirimleri (0087): her sonuç en az bir kez. Cihaz anahtarı uydurmadır, hiçbir telefona gitmez. */
async function pushes(q: Q): Promise<void> {
  await q(
    `INSERT INTO notifications.device_token (id, user_id, platform, provider, token, token_sha256, app_version, created_at, last_seen_at, revoked_at)
     SELECT v.id, v.u, v.platform, 'expo', v.token, sha256(convert_to(v.token, 'UTF8')), '1.0.0', now() - interval '20 days', now() - interval '1 day', CASE WHEN v.gone THEN now() - interval '1 day' END
       FROM (VALUES ($1::uuid, $3::uuid, 'ios', 'ornek-cihaz-1', false), ($2::uuid, $4::uuid, 'android', 'ornek-cihaz-2', true)) AS v(id, u, platform, token, gone)`,
    [id(0x900001), id(0x900002), USERS[0], USERS[1]],
  );
  // [sıra, kişi, tür, başlık, durum, deneme, hata, kaç dk önce]
  const rows: readonly (readonly [number, 0 | 1, string, string, string, number, string | null, number])[] = [
    [1, 0, 'poll_opened', 'Oylama açıldı', 'sent', 1, null, 35], [2, 0, 'trip_reminder', 'Gezi yaklaşıyor', 'sent', 2, null, 180],
    [3, 0, 'nature_alert', 'Doğa uyarısı', 'failed', 5, 'send_failed', 420], [4, 0, 'poll_closing_soon', 'Oylama bitiyor', 'skipped', 1, null, 900],
    [5, 1, 'booking_deadline', 'Rezervasyonun son günü', 'revoked', 1, null, 1440],
  ];
  for (const [n, who, type, title, status, attempts, error, ago] of rows) {
    await q(
      `INSERT INTO notifications.notification (id, recipient_user_id, type, title, body, dedupe_key, created_at)
       VALUES ($1, $2, $3, $4, '[TEST] Örnek bildirim.', 'synthetic-push-' || $5::text, now() - $6::interval)`,
      [id(0x900100 + n), USERS[who], type, title, n, `${ago} minutes`],
    );
    await q(
      `INSERT INTO notifications.push_delivery (id, notification_id, device_id, status, attempts, error_code, created_at, updated_at)
       VALUES (uuidv7(-$6::interval), $1, $2, $3, $4::integer, $5, now() - $6::interval, now() - $6::interval + make_interval(mins => $4::integer - 1))`,
      [id(0x900100 + n), id(who === 0 ? 0x900001 : 0x900002), status, attempts, error, `${ago} minutes`],
    );
  }
}

/** North Star (PRD §13): son sekiz haftada kararlaşmış, en az üç kişinin geldiği grup planları. */
async function trips(q: Q): Promise<void> {
  const weekly = [2, 3, 3, 5, 4, 6, 7, 4];
  let n = 0;
  for (const [i, count] of weekly.entries()) {
    const weeksAgo = weekly.length - 1 - i;
    for (let k = 0; k < count; k += 1) {
      n += 1;
      const at = (slot: number) => id(0x100000 + n * 16 + slot);
      // Karar anı haftanın içinde: geçmiş haftada pazartesiden sonra k+1 gün; bu hafta haftanın başından şimdiye dek.
      const decided = `date_trunc('week', now() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul'
        - make_interval(weeks => ${String(weeksAgo)}) + ${weeksAgo === 0 ? `(now() - date_trunc('week', now() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul') * ${String((k + 1) / (count + 1))}` : `interval '${String((k % 6) + 1)} days'`}`;
      const [trip, decision, datePoll, planPoll, dateOption, planOption] = [at(0), at(1), at(2), at(3), at(4), at(5)];
      await q(
        `INSERT INTO trips.trip (id, title, status, created_by_user_id, active_member_count, created_at)
         VALUES ($1, '[TEST] Hafta sonu planı ' || $2::text, 'planning', $3, 3, ${decided} - interval '4 days')`,
        [trip, String(n), USERS[0]],
      );
      for (const [m, user] of USERS.entries()) {
        await q(
          `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role, rsvp) VALUES ($1, $2, $3, $4, $5, 'going')`,
          [at(8 + m), trip, user, `[TEST] Üye ${String(m + 1)}`, m === 0 ? 'organizer' : 'member'],
        );
      }
      await q(
        `INSERT INTO trips.poll (id, trip_id, type, status, closed_at, closed_by, created_by_member_id)
         VALUES ($1, $3, 'date', 'closed', now(), 'decision', $4), ($2, $3, 'plan', 'closed', now(), 'decision', $4)`,
        [datePoll, planPoll, trip, at(8)],
      );
      await q(
        `INSERT INTO trips.poll_option (id, poll_id, trip_id, poll_type, start_date, end_date, added_by_member_id)
         VALUES ($1, $2, $3, 'date', current_date + 24, current_date + 25, $4)`,
        [dateOption, datePoll, trip, at(8)],
      );
      await q(
        `INSERT INTO trips.poll_option (id, poll_id, trip_id, poll_type, place_id, plan_snapshot, snapshot_taken_at, added_by_member_id)
         VALUES ($1, $2, $3, 'plan', $4, '{}', now(), $5)`,
        [planOption, planPoll, trip, S.placeBungalow, at(8)],
      );
      await q(
        `INSERT INTO trips.trip_decision (id, trip_id, decision_no, date_option_id, plan_option_id, start_date, end_date, place_id, plan_snapshot, decided_by_member_id, differs_from_winner)
         VALUES ($1, $2, 1, $3, $4, current_date + 24, current_date + 25, $5, '{}', $6, false)`,
        [decision, trip, dateOption, planOption, S.placeBungalow, at(8)],
      );
      // Durum makinesi karar anını kendisi yazar (0023); örnek haftaya yayılsın diye saat ayrıca geriye alınır.
      await q(`UPDATE trips.trip SET status = 'decided', current_decision_id = $2 WHERE id = $1`, [trip, decision]);
      // İki haftadan eski plan biter ve arşivlenir: kişi başına etkin plan sınırı (0014) örnek için de geçerlidir.
      if (weeksAgo > 1) for (const to of ['completed', 'archived']) await q('UPDATE trips.trip SET status = $2 WHERE id = $1', [trip, to]);
      await q(`UPDATE trips.trip SET decided_at = ${decided} WHERE id = $1`, [trip]);
    }
  }
}

/** Günlük olay sayaçları (90 gün) ve rızalı olay satırları (28 gün). */
async function analytics(q: Q): Promise<void> {
  // [olay, boyut, günlük taban]. Boyutsuz olay tek satırdır; boyutlu olayın toplamı satırlarının toplamıdır (0045).
  const events: readonly (readonly [string, string, number])[] = [
    ['radar_search_submitted', '', 42], ['plan_viewed', '', 27], ['trip_created', '', 6], ['invite_link_created', '', 5], ['invite_opened', '', 14],
    ['trip_joined', 'as=guest', 7], ['trip_joined', 'as=user', 3], ['rsvp_set', 'rsvp=going', 8], ['rsvp_set', 'rsvp=maybe', 3],
    ['rsvp_set', 'rsvp=not_going', 2], ['vote_cast', 'poll=date', 11], ['vote_cast', 'poll=plan', 9], ['trip_decided', '', 2],
    ['itinerary_item_added', '', 4], ['expense_added', 'category=food', 3], ['expense_added', 'category=fuel', 2],
    ['expense_added', 'category=accommodation', 1], ['transfer_marked_sent', '', 2], ['transfer_confirmed', '', 1],
    ['guest_upgraded', 'outcome=linked', 1], ['cost_estimate_viewed', 'basis=live', 6], ['cost_estimate_viewed', 'basis=decision', 2],
    ['outbound_clicked', 'surface=place', 9], ['outbound_clicked', 'surface=trip', 3], ['report_submitted', 'reason=price', 1], ['ai_parse_used', '', 5],
  ];
  for (const [i, [name, dimension, base]] of events.entries()) {
    await q(
      `INSERT INTO platform.analytics_counter (day, event_name, dimension, count)
       SELECT x.day, $1, $2, x.n
         FROM generate_series(0, 89) d
        CROSS JOIN LATERAL (SELECT ((now() AT TIME ZONE 'Europe/Istanbul')::date - d) AS day) t
        CROSS JOIN LATERAL (SELECT t.day, greatest(0, round($3::numeric * (1.25 - d * 0.007)
            * CASE extract(isodow FROM t.day)::integer WHEN 4 THEN 1.3 WHEN 5 THEN 1.6 WHEN 6 THEN 1.1 ELSE 0.8 END
            * (0.8 + ((d * 31 + $4::integer * 17) % 41) / 100.0)))::bigint AS n) x
        WHERE x.n > 0
       ON CONFLICT (day, event_name, dimension) DO NOTHING`,
      [name, dimension, base, i],
    );
  }
  await q(
    `INSERT INTO platform.analytics_event (occurred_at, event_name, dimension, actor_ref)
     SELECT now() - make_interval(hours => n * 5), e.name, e.dimension, sha256(convert_to('synthetic-' || (1 + (n * e.k) % 9), 'UTF8'))
       FROM generate_series(1, 120) n
      CROSS JOIN (VALUES ('radar_search_submitted', '', 1), ('plan_viewed', '', 2), ('vote_cast', 'poll=date', 4), ('trip_joined', 'as=user', 5)) AS e(name, dimension, k)
      WHERE n % e.k = 0`,
  );
}

/** Talep haritası: 30 günün aramaları; hafta sonuna doğru artar, yaklaşık altıda biri boş döner. */
async function searches(q: Q): Promise<void> {
  // Konum hücresi yalnız biçim kuralı için: Kadıköy merkezi (gerçek bir kişinin konumu değildir).
  const cell = BigInt(`0x${latLngToCell(40.99, 29.03, 8)}`).toString();
  await q(
    `INSERT INTO radar.radar_search (actor_kind, trip_id, source, origin_cell_id, origin_district_id, time_window, stay_type, stay_nights, max_drive_minutes,
       adults, accommodation_types, vibe_tags, region_ids, ranking_version, weather_status, forecast_issued_at, routing_status, in_coverage,
       coverage_region_ids, candidate_count, result_count, data_as_of, request_id, created_at, expires_at, group_summary)
     SELECT CASE WHEN x.is_group THEN 'guest' ELSE 'anonymous' END, CASE WHEN x.is_group THEN $5::uuid END, CASE WHEN x.is_group THEN 'group' WHEN x.s % 7 = 0 THEN 'ai_parse' ELSE 'form' END,
            CASE WHEN x.is_group THEN NULL ELSE $1::bigint END, CASE WHEN x.is_group THEN NULL ELSE ($2::uuid[])[1 + (x.s % 11) * (x.s % 5) % cardinality($2::uuid[])] END,
            tstzrange(date_trunc('hour', x.at) + interval '3 days', date_trunc('hour', x.at) + interval '5 days'), 'overnight', 1 + x.s % 2,
            CASE WHEN x.is_group THEN NULL ELSE (ARRAY[90, 120, 120, 150, 180, 240, 60])[1 + x.s % 7] END, 2 + x.s % 4,
            CASE x.s % 5 WHEN 0 THEN '{bungalow}' WHEN 1 THEN '{bungalow,tiny_house}' WHEN 2 THEN '{campsite}' WHEN 3 THEN '{glamping,hotel}' ELSE '{}' END::text[],
            CASE x.s % 6 WHEN 0 THEN '[{"tag":"lakeside"},{"tag":"quiet"}]' WHEN 1 THEN '[{"tag":"forest"}]' WHEN 2 THEN '[{"tag":"seaside"},{"tag":"campfire"}]'
                         WHEN 3 THEN '[{"tag":"fireplace"}]' WHEN 4 THEN '[{"tag":"hiking"},{"tag":"forest"}]' ELSE '[]' END::jsonb,
            CASE WHEN NOT x.covered THEN '{}' WHEN x.s % 3 = 0 THEN ARRAY[$4::uuid] ELSE ARRAY[$3::uuid] END::uuid[],
            1, 'available', x.at - interval '2 hours', 'approximate', x.covered,
            CASE WHEN NOT x.covered THEN '{}' WHEN x.s % 3 = 0 THEN ARRAY[$4::uuid] ELSE ARRAY[$3::uuid] END::uuid[],
            CASE WHEN x.filled THEN 6 + x.s % 9 ELSE 0 END, CASE WHEN x.filled THEN 1 + x.s % 6 ELSE 0 END, x.at, 'synthetic-' || x.d || '-' || x.n, x.at, x.at + interval '30 days',
            CASE WHEN x.is_group THEN '{}'::jsonb END
       FROM (SELECT y.*, y.s % 9 <> 0 AS covered, y.s % 9 <> 0 AND y.s % 13 <> 0 AS filled, y.s % 10 = 3 AS is_group
               FROM (SELECT d, n, d * 13 + n * 5 AS s, now() - make_interval(days => d, mins => n * 53 % 600) AS at
                       FROM generate_series(0, 28) d
                      CROSS JOIN LATERAL generate_series(1, 6 + (d * 7) % 5 + CASE WHEN extract(isodow FROM now() - make_interval(days => d)) IN (4, 5) THEN 6 ELSE 0 END) n) y) x`,
    [cell, ORIGINS, S.regionSapancaKartepe, S.regionIgneada, id(0x100010)],
  );
}

/** Tesis soruları (AI-06): 29 günün konu sayaçları; soru metni ve kişi yoktur. İnternet, ödeme ve ulaşım hep yanıtsız kalır (kayıtta alanı yok). */
async function placeQuestions(q: Q): Promise<void> {
  await q(
    `INSERT INTO catalog.place_question_count (day, place_id, topic, asked, unanswered)
     SELECT (now() AT TIME ZONE 'Europe/Istanbul')::date - d, p.id, t.topic, x.asked, least(x.asked, CASE WHEN t.known THEN CASE WHEN (d + p.n) % 6 = 0 THEN 1 ELSE 0 END ELSE x.asked END)
       FROM generate_series(0, 28) d
      CROSS JOIN (SELECT v.id, row_number() OVER (ORDER BY v.id) AS n FROM catalog.v_published_place v WHERE v.name LIKE '[TEST]%') p
      CROSS JOIN (VALUES ('pets', true, 5), ('price', true, 4), ('parking', true, 3), ('breakfast', false, 3), ('wifi', false, 4), ('opening', true, 2), ('payment', false, 2), ('transport', false, 2),
                         ('cancellation', false, 1)) AS t(topic, known, k)
      CROSS JOIN LATERAL (SELECT ((d * 5 + p.n * 3 + t.k * 7) % (t.k + 3))::integer AS asked) x
      WHERE x.asked > 0`,
  );
}

/** Kayıtlı arama (RAD-11): örnek hesapların sakladığı üç sorgu; panel yalnız sayısını görür. */
async function savedSearches(q: Q): Promise<void> {
  const cell = BigInt(`0x${latLngToCell(40.99, 29.03, 8)}`).toString();
  await q(
    `INSERT INTO radar.saved_search (user_id, name, origin_cell_id, time_window, query, created_at)
     SELECT ($1::uuid[])[1 + (n - 1) % cardinality($1::uuid[])], (ARRAY['Göl kenarı', 'Kamp ateşi', 'Köpekle hafta sonu'])[n], $2::bigint,
            tstzrange(date_trunc('hour', now()) + make_interval(days => 4 - n * 5), date_trunc('hour', now()) + make_interval(days => 6 - n * 5), '[)'),
            jsonb_build_object('maxDriveMinutes', 120 + n * 15, 'party', jsonb_build_object('adults', 1 + n, 'children', 0),
              'budget', NULL, 'stay', NULL, 'vibe', NULL, 'regionIds', '[]'::jsonb, 'limit', 8), now() - make_interval(days => n * 4)
       FROM generate_series(1, 3) n`,
    [SUPPORT_USERS, cell],
  );
}

/** Affiliate partnerler, bağlantılar, alan adı istekleri ve tıklamalar: her durumdan en az bir satır (ADM-05). */
async function outbound(q: Q): Promise<void> {
  const disclosure = (name: string): string => `Partner: ${name} · Bu bağlantıdan komisyon alabiliriz`;
  const [tours, rental] = PARTNERS;
  await q(
    `INSERT INTO outbound.affiliate_partner (id, code, name, disclosure_text, status, terms_reviewed_at, tracking_query) VALUES
       ($1, 'test_tur_platformu', '[TEST] Tur Platformu', $3, 'active', now() - interval '12 days', 'pid=P00000000&mcid=00000'),
       ($2, 'test_kiralama', '[TEST] Karavan Kiralama', $4, 'paused', NULL, NULL)`,
    [tours, rental, disclosure('[TEST] Tur Platformu'), disclosure('[TEST] Karavan Kiralama')],
  );
  await q(`INSERT INTO outbound.partner_domain (partner_id, domain) VALUES ($1, 'tur-platformu.test'), ($2, 'karavan-kiralama.test')`, [tours, rental]);
  await q(
    `INSERT INTO outbound.allowed_domain (domain, purpose, added_by_admin_id, approved_by_admin_id, created_at, revoked_at) VALUES
       ('tur-platformu.test', 'affiliate', $1, $2, now() - interval '12 days', NULL),
       ('eski-rezervasyon.test', 'direct', $1, $2, now() - interval '200 days', now() - interval '9 days')
     ON CONFLICT (domain) DO NOTHING`,
    [S.adminSubmitter, S.adminVerifier],
  );
  // Durumlar: isteyen ve karar veren farklı kişidir; geri çekeni isteyen kapatır.
  const asks: readonly (readonly [string, 'direct' | 'affiliate', string | null, string, string | null, string, string | null, string | null, number])[] = [
    ['karavan-kiralama.test', 'affiliate', rental ?? null, 'pending', null, S.adminSubmitter, null, null, 1],
    ['yamac-bungalov.test', 'direct', null, 'pending', 'Tesisin kendi rezervasyon sayfası.', S.adminVerifier, null, null, 3],
    ['tur-platformu.test', 'affiliate', tours ?? null, 'approved', null, S.adminSubmitter, S.adminVerifier, 'Programın resmi sitesi.', 12],
    ['kisa-link.test', 'direct', null, 'rejected', 'Tesisin gönderdiği bağlantı.', S.adminSubmitter, S.adminVerifier, 'Adres kısaltıcı; gideceği yer görünmüyor.', 16],
    ['yanlis-yazildi.test', 'direct', null, 'withdrawn', null, S.adminSubmitter, S.adminSubmitter, null, 18],
  ];
  for (const [i, [domain, purpose, partner, status, note, by, decider, decision, days]] of asks.entries()) {
    await q(
      `INSERT INTO outbound.domain_request (id, domain, purpose, partner_id, status, note, requested_by_admin_id, requested_at, decided_by_admin_id, decided_at, decision_note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now() - make_interval(days => $8, hours => 5), $9::uuid, CASE WHEN $9::uuid IS NOT NULL THEN now() - make_interval(days => $8) END, $10)
       ON CONFLICT DO NOTHING`,
      [id(0x300021 + i), domain, purpose, partner, status, note, by, days, decider, decision],
    );
  }
  const links: readonly (readonly [string, string, string | null, string, string, string, 'active' | 'disabled', number])[] = [
    [S.placeBungalow, 'affiliate', tours ?? null, '[TEST] Sapanca Gölü kano turu', 'https://www.tur-platformu.test/tr/kano-turu/d501', 'tur-platformu.test', 'active', 11],
    [S.placeCamp, 'affiliate', tours ?? null, '[TEST] Doğa yürüyüşü turu', 'https://www.tur-platformu.test/tr/doga-yuruyusu/d502', 'tur-platformu.test', 'active', 10],
    [S.placeCamp, 'affiliate', tours ?? null, '[TEST] Kış kampı turu', 'https://www.tur-platformu.test/tr/kis-kampi/d503', 'tur-platformu.test', 'disabled', 8],
    [S.placeCamp, 'direct', null, '[TEST] Eski rezervasyon sayfası', 'https://eski-rezervasyon.test/kamp', 'eski-rezervasyon.test', 'active', 60],
  ];
  for (const [i, [place, kind, partner, label, url, domain, status, days]] of links.entries()) {
    await q(
      `INSERT INTO outbound.outbound_link (id, place_id, kind, partner_id, label, url, allowed_domain, disclosure, status, created_by_admin_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now() - make_interval(days => $11), now() - make_interval(days => $11 / 2))`,
      [OUTBOUND_LINKS[i], place, kind, partner, label, url, domain, partner === null ? null : disclosure('[TEST] Tur Platformu'), status, S.adminSubmitter, days],
    );
  }
  // Tıklama yalnız sayıdır (kişi ve plan yok). Bölümü olmayan aya yazılmaz: bölümleri worker açar.
  for (const [i, [link, count]] of CLICKED.entries()) {
    await q(
      `INSERT INTO outbound.outbound_click (clicked_at, link_id, surface, session_kind)
       SELECT x.at, $1, (ARRAY['place_page', 'plan_detail', 'place_page', 'plan_card'])[1 + x.n % 4], CASE WHEN x.n % 5 = 0 THEN 'user' ELSE 'anonymous' END
         FROM (SELECT n, now() - make_interval(hours => (n * 37 + $3::integer * 11) % 690, mins => n * 7 % 60) AS at FROM generate_series(1, $2::integer) n) x
        WHERE to_regclass('outbound.outbound_click_' || to_char(x.at AT TIME ZONE 'UTC', 'YYYY_MM')) IS NOT NULL`,
      [link, count, i],
    );
  }
}

/** Sağlayıcı ekranı (ADM-18): kapalı ve anahtarsız sağlayıcı, üç ürün, arama sonucu, çağrı kaydı ve satış bildirimi. */
async function providers(q: Q): Promise<void> {
  const [tours] = PARTNERS;
  await q(
    `UPDATE outbound.provider SET partner_id = $1, comparison = 'unknown', ai_use = 'forbidden', rights_note = $2, rights_reviewed_at = now() - interval '6 days', rights_reviewed_by = $3
      WHERE code = 'viator'`,
    [tours, 'Arama sonucu en çok 1 saat saklanır, toplu ürün çekme yok (örnek not).', S.adminApprover],
  );
  await q(
    `INSERT INTO outbound.provider_destination (provider, ref, name, kind, parent_ref, root, refreshed_at)
     SELECT 'viator', x.ref, '[TEST] ' || x.name, x.kind, x.parent, x.parent IS NULL, now() - interval '2 days'
       FROM (VALUES ('990001', 'Türkiye', 'COUNTRY', NULL), ('990002', 'Marmara', 'REGION', '990001'), ('990003', 'İstanbul', 'CITY', '990002'),
                    ('990004', 'Sapanca', 'CITY', '990002'), ('990005', 'Kapadokya', 'REGION', '990001'), ('990006', 'Göreme', 'CITY', '990005')) AS x(ref, name, kind, parent)
     ON CONFLICT DO NOTHING`,
  );
  // [tesis, ad, durum, kaç gün önce bağlandı, fiyat, puan, yorum]; fiyatı olan satırın süresi bir saatte dolar.
  const products: readonly (readonly [string, string, 'active' | 'inactive', number, number | null, number | null, number | null])[] = [
    [S.placeBungalow, '[TEST] Göl çevresi bisiklet turu', 'active', 9, 1450, 4.6, 128],
    [S.placeCamp, '[TEST] Şelale ve köy kahvaltısı turu', 'active', 6, null, null, null],
    [S.placeBungalow, '[TEST] Gün batımı yamaç paraşütü', 'inactive', 20, null, null, null],
  ];
  for (const [i, [link, product, code]] of PRODUCTS.entries()) {
    const [place, label, status, days, price, rating, reviews] = products[i] ?? [];
    await q(
      `INSERT INTO outbound.outbound_link (id, place_id, kind, partner_id, label, url, allowed_domain, disclosure, status, created_by_admin_id, created_at, updated_at)
       VALUES ($1, $2, 'affiliate', $3, $4, 'https://www.tur-platformu.test/tours/' || $5::text || '?mcid=00000&pid=P00000000&medium=api', 'tur-platformu.test',
               'Partner: [TEST] Tur Platformu · Bu bağlantıdan komisyon alabiliriz', 'active', $6, now() - make_interval(days => $7), now() - make_interval(days => $7))`,
      [link, place, tours, label, code, S.adminSubmitter, days],
    );
    await q(
      `INSERT INTO outbound.provider_product (id, provider, product_code, link_id, status, checked_at, from_price, currency, rating, review_count, offer_at, offer_expires_at, created_by_admin_id, created_at)
       VALUES ($1, 'viator', $2, $3, $4, now() - interval '5 hours', $5::numeric, CASE WHEN $5::numeric IS NOT NULL THEN 'TRY' END, $6, $7,
               CASE WHEN $5::numeric IS NOT NULL THEN now() END, CASE WHEN $5::numeric IS NOT NULL THEN now() + interval '60 minutes' END, $8, now() - make_interval(days => $9))`,
      [product, code, link, status, price, rating, reviews, S.adminSubmitter, days],
    );
  }
  await q(
    `INSERT INTO outbound.provider_request (id, provider, kind, environment, place_id, term, destination, status, error_code, total, result, requested_by_admin_id, finished_at, expires_at) VALUES
       ($1, 'viator', 'search', 'production', $3, 'bisiklet', '990001', 'done', NULL, 2, $4::jsonb, $5, now(), now() + interval '60 minutes'),
       ($2, 'viator', 'search', 'production', $3, 'balon', '990005', 'failed', 'rate_limited', NULL, NULL, $5, now(), now() + interval '60 minutes')`,
    [
      id(0x300061), id(0x300062), S.placeBungalow,
      JSON.stringify([
        { code: 'ORNEK501P1', title: '[TEST] Göl çevresi bisiklet turu', summary: 'Örnek tur açıklaması.', url: 'https://www.tur-platformu.test/tours/ORNEK501P1?mcid=00000&pid=P00000000&medium=api', price: 1450, currency: 'TRY', rating: 4.6, reviews: 128, minutes: 180, maxMinutes: 180, freeCancel: true },
        { code: 'ORNEK504P1', title: '[TEST] Orman bisiklet rotası', summary: null, url: 'https://www.tur-platformu.test/tours/ORNEK504P1?mcid=00000&pid=P00000000&medium=api', price: 980, currency: 'TRY', rating: null, reviews: 0, minutes: 120, maxMinutes: 240, freeCancel: false },
      ]),
      S.adminSubmitter,
    ],
  );
  // Son üç günün çağrıları: çoğu başarılı; sınır, zaman aşımı ve reddedilen anahtar da var.
  await q(
    `INSERT INTO outbound.provider_call (provider, operation, environment, started_at, duration_ms, outcome, http_status, items, limit_total, limit_remaining, tracking_id)
     SELECT 'viator', x.operation, 'production', now() - make_interval(mins => n * 97), CASE x.outcome WHEN 'timeout' THEN 15000 ELSE 240 + (n * 53) % 900 END, x.outcome,
            CASE x.outcome WHEN 'ok' THEN 200 WHEN 'rate_limited' THEN 429 WHEN 'auth' THEN 401 WHEN 'unavailable' THEN 503 END,
            CASE WHEN x.outcome = 'ok' THEN CASE x.operation WHEN 'search' THEN (n * 7) % 24 WHEN 'destinations' THEN 3400 WHEN 'bookings' THEN n % 2 ELSE 1 END END,
            150, CASE WHEN x.outcome = 'rate_limited' THEN 0 ELSE 149 - n % 20 END, 'ornek-' || n
       FROM generate_series(1, 42) n
      CROSS JOIN LATERAL (SELECT (ARRAY['search', 'price', 'product', 'bookings'])[1 + n % 4] AS operation,
                                 CASE n WHEN 9 THEN 'timeout' WHEN 17 THEN 'rate_limited' WHEN 28 THEN 'unavailable' WHEN 41 THEN 'auth' ELSE 'ok' END AS outcome) x`,
  );
  await q(
    `INSERT INTO outbound.provider_booking (provider, event_ref, event, product_code, travel_date, place_id, happened_at, received_at)
     SELECT 'viator', 'ornek-' || x.n, x.event, x.code, (now() + make_interval(days => 12 - x.ago))::date, x.place::uuid, now() - make_interval(days => x.ago), now() - make_interval(days => x.ago, mins => -40)
       FROM (VALUES (1, 'confirmation', 'ORNEK501P1', $1, 5), (2, 'confirmation', 'ORNEK502P3', $2, 3), (3, 'customer_cancellation', 'ORNEK502P3', $2, 2),
                    (4, 'confirmation', 'ORNEK501P1', $1, 1), (5, 'amendment', 'ORNEK777P1', NULL, 4)) AS x(n, event, code, place, ago)`,
    [S.placeBungalow, S.placeCamp],
  );
}

/** [ad, tür kodları, güven, enlem, boylam, telefon, site, adres]. */
type SamplePlace = readonly [string, readonly string[], number, number, number, string | null, string | null, string | null];
const LODGING = ['travel_and_transportation', 'accommodation'];
const SAMPLE_PLACES: readonly SamplePlace[] = [
  ['[TEST] Kestane Bungalov Evleri', [...LODGING, 'cabin'], 0.94, 40.6712, 30.2214, '+900000000101', 'https://kestane-bungalov.test/', 'Örnek Mah. Göl Yolu 12, Sapanca'],
  ['[TEST] Çınaraltı Kamp Alanı', [...LODGING, 'campground'], 0.91, 40.6533, 30.1022, '+900000000102', null, 'Örnek Köyü, Kartepe'],
  ['[TEST] Yamaç Tatil Köyü', [...LODGING, 'resort'], 0.88, 40.6604, 30.3011, null, 'https://yamac-tatil.test/', 'Örnek Mah., Sapanca'],
  ['[TEST] Dere Kenarı Pansiyon', [...LODGING, 'bed_and_breakfast'], 0.82, 40.7019, 30.3522, '+900000000104', null, null],
  ['[TEST] Kuzey Dağ Evi', [...LODGING, 'cabin'], 0.77, 40.6125, 30.1511, null, null, 'Örnek Köyü, Kartepe'],
  ['[TEST] Gölgeli Karavan Parkı', [...LODGING, 'rv_park'], 0.73, 40.7108, 30.2402, '+900000000106', 'https://golgeli-karavan.test/tr/', null],
  ['[TEST] Meşe Butik Otel', [...LODGING, 'hotel'], 0.69, 40.6955, 30.2688, '+900000000107', 'https://mese-otel.test/', 'Örnek Cad. 4, Sapanca'],
  ['[TEST] Kapalı Görünen Kamp', [...LODGING, 'campground'], 0.61, 40.6302, 30.0801, null, null, null],
  ['[TEST] Sessiz Vadi Bungalov', [...LODGING, 'cabin'], 0.58, 40.6421, 30.1903, '+900000000109', null, null],
  ['[TEST] Şehir İçi Öğrenci Yurdu', [...LODGING, 'hostel'], 0.72, 40.7402, 30.4011, null, null, 'Örnek Cad. 90'],
  ['[TEST] Tepe Seyir Terası', ['arts_and_entertainment', 'scenic_viewpoint'], 0.83, 40.6488, 30.2077, null, null, null],
  ['[TEST] Orman Atlı Gezi', ['sports_and_recreation', 'horse_riding'], 0.8, 40.6801, 30.1711, '+900000000112', null, 'Örnek Köyü, Kartepe'],
  ['[TEST] Longoz Kamp', [...LODGING, 'campground'], 0.86, 41.8611, 27.9512, '+900000000113', null, 'İğneada'],
  ['[TEST] Kıyı Pansiyon', [...LODGING, 'bed_and_breakfast'], 0.64, 41.8802, 27.9803, null, null, 'İğneada'],
];

/**
 * Aday tesisler (ADM-17, A-22): uydurma kaynak satırları, dört kural ve her durumdan aday. Adayları kural motorunun kendisi
 * üretir (0076). Gerçek kaynak yüklenmiş bir veritabanında kaynağın sürümü değiştirilmez.
 */
async function candidates(q: Q): Promise<void> {
  const release = 'ornek-2026-12';
  const row = (n: number): string => `synthetic-${String(n).padStart(3, '0')}`;
  for (const [i, [name, codes, confidence, lat, lon, phone, website, address]] of SAMPLE_PLACES.entries()) {
    await q(
      `INSERT INTO research.source_place (source, external_id, name, codes, confidence, location, phone, website, address, providers, release)
       VALUES ('overture', $1, $2, $3, $4, ext.ST_SetSRID(ext.ST_MakePoint($5, $6), 4326)::ext.geography, $7, $8, $9, '{ornek}', $10)`,
      [row(i + 1), name, codes, confidence, lon, lat, phone, website, address, release],
    );
  }
  // Katalogda zaten olan tesis: aynı ad, aynı yer. Kural bunu "tekrar" olarak açar.
  await q(
    `INSERT INTO research.source_place (source, external_id, name, codes, confidence, location, providers, release)
     SELECT 'overture', $1, p.name, $2, 0.97, p.location, '{ornek}', $3 FROM catalog.place p WHERE p.id = $4`,
    [row(50), [...LODGING, 'cabin'], release, S.placeBungalow],
  );
  await q(
    `UPDATE research.source SET release = $1, loaded_at = now() - interval '3 days', place_count = (SELECT count(*) FROM research.source_place WHERE source = 'overture')
      WHERE code = 'overture' AND release IS NULL`,
    [release],
  );
  const rules: readonly (readonly [string, string, number | null, string, string[], number, boolean, string[], number, number, boolean])[] = [
    ['[TEST] Sapanca konaklama', S.regionSapancaKartepe, null, 'accommodation', ['cabin', 'campground', 'resort', 'rv_park', 'bed_and_breakfast', 'hotel', 'hostel'], 0.6, false, ['yurt', 'yurdu'], 20, 24, true],
    ['[TEST] İğneada kamp', S.regionIgneada, 25, 'accommodation', ['campground'], 0.5, true, [], 10, 168, true],
    ['[TEST] Sapanca aktivite', S.regionSapancaKartepe, null, 'activity', ['horse_riding'], 0.7, false, [], 10, 168, false],
    ['[TEST] İğneada yeme içme', S.regionIgneada, 25, 'food', ['restaurant'], 0.6, false, [], 10, 24, false],
  ];
  for (const [i, [name, region, radius, category, codes, confidence, contact, banned, max, every, active]] of rules.entries()) {
    const rule = id(0x400001 + i);
    await q(
      `INSERT INTO research.import_rule (id, name, source, region_id, radius_km, category, codes, min_confidence, require_contact, banned_words, max_per_run,
          every_hours, active, next_run_at, created_by_admin_id, updated_by_admin_id, created_at, updated_at)
       VALUES ($1, $2, 'overture', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, CASE WHEN $12 THEN now() + make_interval(hours => $11) END, $13, $13,
          now() - interval '6 days', now() - interval '6 days')`,
      [rule, name, region, radius, category, codes, confidence, contact, banned, max, every, active, S.adminSubmitter],
    );
    // Aktivite kuralı bilerek çalıştırılmaz: "henüz çalışmadı" durumu da görünsün.
    if (i !== 2) await q('SELECT research.execute_rule($1, $2)', [rule, i === 3 ? 'manual' : 'schedule']);
  }
  // Geçmiş: boş geçen ve hata veren çalışma.
  await q(
    `INSERT INTO research.import_run (rule_id, trigger, status, error_code, release, started_at, finished_at) VALUES
       ($1, 'schedule', 'no_source', NULL, NULL, now() - interval '5 days', now() - interval '5 days'),
       ($1, 'schedule', 'failed', '57014', $2, now() - interval '2 days', now() - interval '2 days' + interval '30 seconds'),
       ($1, 'manual', 'nochange', NULL, $2, now() - interval '1 day', now() - interval '1 day' + interval '1 second')`,
    [id(0x400001), release],
  );
  await q(
    `UPDATE research.candidate SET status = 'rejected', decision_reason = 'closed', decided_by_admin_id = $2, decided_at = now() - interval '1 day',
        phone = NULL, website = NULL, address = NULL, version = version + 1 WHERE external_id = $1`,
    [row(8), S.adminSubmitter],
  );
  await q(
    `UPDATE research.candidate SET status = 'converted', place_id = $2, decided_by_admin_id = $3, decided_at = now() - interval '1 day', version = version + 1
      WHERE external_id = $1`,
    [row(2), S.placeDraft, S.adminSubmitter],
  );
}

/**
 * Kapalı beta ve sıralama taslağı (ADM-09, A-11, A-12). Kodların HMAC'i rastgele değildir ama hiçbir kod bu değere karşılık
 * gelmez: örnek kodla hesap açılamaz. Bekleme listesindeki adresler `synthetic.invalid` alan adındadır.
 */
async function beta(q: Q): Promise<void> {
  // [sıra, önek, en çok, kullanılan, gün sonra biter, iptal, not, panelden mi, kaç gün önce]
  const codes: readonly (readonly [number, string, number, number, number, boolean, string, boolean, number])[] = [
    [1, 'K7QM', 25, 9, 40, false, '[TEST] Sapanca pilot grubu', true, 12], [2, 'V3XD', 10, 10, 20, false, '[TEST] İlk deneme ekibi', true, 30],
    [3, 'R9TB', 5, 1, -4, false, '[TEST] Kasım daveti', true, 45], [4, 'H2WN', 50, 0, 60, true, '[TEST] Yanlış kişiyle paylaşıldı', true, 9],
    [5, 'P6ZC', 3, 1, 15, false, '[TEST] Sunucudan üretildi', false, 21], [6, 'D8FJ', 1, 0, 9, false, 'Bekleme listesi', true, 5],
    [7, 'B4SG', 1, 1, 2, false, 'Bekleme listesi', true, 12], [8, 'T5LY', 1, 0, -6, false, 'Bekleme listesi', true, 20],
  ];
  for (const [n, prefix, max, used, days, revoked, note, panel, ago] of codes) {
    await q(
      `INSERT INTO identity.beta_invite (id, code_hmac, code_prefix, label, max_uses, use_count, expires_at, revoked_at, created_by_admin_id, created_at)
       VALUES ($1, sha256(convert_to('synthetic-beta-' || $2, 'UTF8')), $2, $3, $4, $5, now() + make_interval(days => $6),
               CASE WHEN $7 THEN now() - interval '2 days' END, $8, now() - make_interval(days => $9))`,
      [id(0x600000 + n), prefix, note, max, used, days, revoked, panel ? S.adminApprover : null, ago],
    );
  }
  // İzin kaydı silinmez (0061): bir kez yazılır; onaylı kaydın sınırı onun sırasıdır.
  const confirmed = id(0x600101);
  await q(
    `INSERT INTO identity.consent_record (id, subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status, iys_synced_at)
     VALUES ($1, 'waitlist', $2, 'marketing_email', 'granted', 'pazarlama', '1', 'web', 'synced', now()) ON CONFLICT (id) DO NOTHING`,
    [id(0x304), confirmed],
  );
  // [sıra, ad, şehir, kaynak, durum, davet kodu, pazarlama (yok, istek, onay), kaç gün önce]. Sıra yazılma sırasıdır:
  // liste kimliğe göre gider ve gerçek kimlikler zamanla artar.
  const people: readonly (readonly [number, string, string | null, string, string, number | null, 0 | 1 | 2, number])[] = [
    [1, 'ayse.bekleyen', 'İstanbul', 'web', 'waiting', null, 2, 26], [2, 'su.gecikmis', 'Bursa', 'mobile', 'invited', 8, 0, 25],
    [3, 'mehmet.bekleyen', 'Ankara', 'mobile', 'waiting', null, 1, 24], [4, 'ali.cikarildi', 'İzmir', 'web', 'removed', null, 0, 22],
    [5, 'deniz.bekleyen', null, 'web', 'waiting', null, 0, 19], [6, 'ece.davetli', 'İstanbul', 'web', 'invited', 6, 0, 18],
    [7, 'can.uye', 'Kocaeli', 'web', 'invited', 7, 1, 17], [8, 'nil.bekleyen', 'Tekirdağ', 'web', 'waiting', null, 0, 8],
    [9, 'umut.bekleyen', 'Sakarya', 'web', 'waiting', null, 0, 3],
  ];
  for (const [n, name, city, source, status, code, marketing, ago] of people) {
    await q(
      `INSERT INTO identity.waitlist_entry (id, email_normalized, city, source, status, beta_invite_id, created_at, invited_at, invited_by_admin_id, invite_valid_days,
          removed_at, marketing_requested_at, marketing_notice_version, marketing_confirmed_at, marketing_confirmed_seq)
       SELECT $1, $2, $3, $4, $5::text, $6::uuid, now() - make_interval(days => $7), b.created_at, b.created_by_admin_id, CASE WHEN b.id IS NOT NULL THEN 14 END,
              CASE WHEN $5::text = 'removed' THEN now() - interval '1 day' END,
              CASE WHEN $8::integer > 0 THEN now() - make_interval(days => $7) END, CASE WHEN $8::integer > 0 THEN '1' END,
              CASE WHEN $8::integer = 2 THEN now() - make_interval(days => $7) END,
              CASE WHEN $8::integer = 2 THEN (SELECT c.decision_seq FROM identity.consent_record c WHERE c.id = $9) END
         FROM (SELECT 1) x LEFT JOIN identity.beta_invite b ON b.id = $6::uuid`,
      [id(0x600100 + n), `${name}${MAIL}`, city, source, status, code === null ? null : id(0x600000 + code), ago, marketing, id(0x304)],
    );
  }
  await q(
    `INSERT INTO radar.ranking_version (id, version, w_vibe, w_weather, w_budget, w_drive, w_freshness, w_diversity, params, reason, created_by_admin_id, created_at)
     SELECT $1, (SELECT max(version) + 1 FROM radar.ranking_version), 0.25, 0.30, 0.15, 0.15, 0.10, 0.05, a.params, '[TEST] Kış için hava ağırlığı artırıldı', $2, now() - interval '2 days'
       FROM radar.ranking_version a WHERE a.status = 'active' ON CONFLICT (id) DO NOTHING`,
    [id(0x600201), S.adminSubmitter],
  );
}

/**
 * Destek (ADM-08): plana iki cihazdan iki kez katılmış misafir ("Can" ve "Can K."), iki harcama ve destek kanalından silinmesi
 * istenmiş bir hesap. Üye adları bilerek öneksizdir: panelde maskenin nasıl göründüğü (`C***`) ancak böyle anlaşılır.
 */
async function support(q: Q): Promise<void> {
  const people: readonly (readonly [string, string, string, number])[] = [
    ['elif.destek', 'Elif Kaya', 'beta_invite', 64], ['zeynep.destek', 'Zeynep', 'guest_upgrade', 41], ['murat.destek', 'Murat', 'beta_invite', 90],
  ];
  for (const [n, [name, display, via, ago]] of people.entries()) {
    await q(
      `INSERT INTO identity.app_user (id, email_normalized, email_verified_at, display_name, signup_via, last_login_at, created_at)
       VALUES ($1, $2, now() - make_interval(days => $5), $3, $4, now() - make_interval(hours => $5), now() - make_interval(days => $5))`,
      [SUPPORT_USERS[n], `${name}${MAIL}`, display, via, ago],
    );
  }
  await q(
    `INSERT INTO identity.auth_identity (id, user_id, provider, issuer, subject, email_at_link)
     VALUES ($1, $2, 'google', 'https://accounts.google.com', 'synthetic-destek-1', $3)`,
    [id(0x700011), SUPPORT_USERS[0], `elif.destek${MAIL}`],
  );
  const [trip, member] = [id(0x700020), (n: number) => id(0x700020 + n)];
  await q(
    `INSERT INTO trips.trip (id, title, status, created_by_user_id, active_member_count, created_at)
     VALUES ($1, '[TEST] İğneada kampı', 'planning', $2, 5, now() - interval '12 days')`,
    [trip, SUPPORT_USERS[0]],
  );
  // [sıra, hesap, ad, rol, yanıt, kaç gün önce]
  const members: readonly (readonly [number, string | null, string, string, string, number])[] = [
    [1, SUPPORT_USERS[0] ?? null, 'Elif Kaya', 'organizer', 'going', 12], [2, SUPPORT_USERS[1] ?? null, 'Zeynep', 'member', 'going', 11],
    [3, null, 'Can', 'guest', 'going', 10], [4, null, 'Can K.', 'guest', 'pending', 3], [5, null, 'Derya', 'guest', 'maybe', 9],
  ];
  for (const [n, user, name, role, rsvp, ago] of members) {
    await q(
      `INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role, rsvp, joined_at)
       VALUES ($1, $2, $3, $4, $5, $6, now() - make_interval(days => $7))`,
      [member(n), trip, user, name, role, rsvp, ago],
    );
  }
  // Karar: giriş 9 gün sonra; kapora günü iki gün sonradır (tesisin kuralı 7 gün önce; 0085 tetikleyicisi yazar).
  await q(
    `INSERT INTO trips.poll (id, trip_id, type, status, closed_at, closed_by, created_by_member_id)
     VALUES ($1, $3, 'date', 'closed', now(), 'decision', $4), ($2, $3, 'plan', 'closed', now(), 'decision', $4)`,
    [member(11), member(12), trip, member(1)],
  );
  await q(
    `INSERT INTO trips.poll_option (id, poll_id, trip_id, poll_type, start_date, end_date, added_by_member_id)
     VALUES ($1, $2, $3, 'date', current_date + 9, current_date + 10, $4)`,
    [member(13), member(11), trip, member(1)],
  );
  await q(
    `INSERT INTO trips.poll_option (id, poll_id, trip_id, poll_type, place_id, plan_snapshot, snapshot_taken_at, added_by_member_id)
     VALUES ($1, $2, $3, 'plan', $4, '{}', now(), $5)`,
    [member(14), member(12), trip, S.placeBungalow, member(1)],
  );
  await q(
    `INSERT INTO trips.trip_decision (id, trip_id, decision_no, date_option_id, plan_option_id, start_date, end_date, place_id, plan_snapshot, decided_by_member_id, differs_from_winner)
     VALUES ($1, $2, 1, $3, $4, current_date + 9, current_date + 10, $5, '{}', $6, false)`,
    [member(15), trip, member(13), member(14), S.placeBungalow, member(1)],
  );
  await q(`UPDATE trips.trip SET status = 'decided', current_decision_id = $2 WHERE id = $1`, [trip, member(15)]);
  // Kamp yerini iki kişi ödedi (LED-06); ilk sıradaki en çok ödeyendir.
  const expenses: readonly (readonly [number, readonly (readonly [number, number])[], number, string, string])[] = [
    [8, [[1, 90_000], [2, 30_000]], 120_000, 'Kamp yeri', 'accommodation'],
    [9, [[4, 45_000]], 45_000, 'Odun ve kömür', 'other'],
  ];
  for (const [n, payers, amount, what, category] of expenses) {
    const payer = payers[0]?.[0] ?? 1;
    await q(
      `INSERT INTO ledger.expense (id, trip_id, payer_member_id, amount_kurus, description, category, spent_on, split_type, created_by_member_id)
       VALUES ($1, $2, $3, $4, $5, $6, current_date - 2, 'equal', $3)`,
      [member(n), trip, member(payer), amount, what, category],
    );
    await q(
      `INSERT INTO ledger.expense_share (expense_id, trip_id, member_id, amount_kurus) SELECT $1, $2, m, $4 FROM unnest($3::uuid[]) m`,
      [member(n), trip, [1, 2, 3].map(member), amount / 3],
    );
    for (const [who, paid] of payers) {
      await q('INSERT INTO ledger.expense_payer (expense_id, trip_id, member_id, amount_kurus) VALUES ($1, $2, $3, $4)', [member(n), trip, member(who), paid]);
    }
    await q(
      `INSERT INTO ledger.expense_revision (expense_id, trip_id, revision_no, change_type, changed_by_member_id, after) VALUES ($1, $2, 1, 'create', $3, '{}')`,
      [member(n), trip, member(payer)],
    );
  }
  // Uygulamasız üye için açık borç bağlantısı (LED-07): özet rastgele, yani bağlantı kullanılamaz.
  await q(
    'INSERT INTO ledger.settlement_link (id, trip_id, member_id, created_by_member_id, token_hash) VALUES ($1, $2, $3, $4, sha256(uuid_send(gen_random_uuid())))',
    [member(10), trip, member(3), member(1)],
  );
  await q(
    `UPDATE identity.app_user SET status = 'pending_deletion', deletion_requested_at = now() - interval '4 days', deletion_effective_at = now() + interval '10 days'
      WHERE id = $1`,
    [SUPPORT_USERS[2]],
  );
  await q(
    `INSERT INTO identity.deletion_request (id, subject_type, subject_id, requested_at, effective_at, channel, requested_by_admin_id, ticket_ref)
     VALUES ($1, 'user', $2, now() - interval '4 days', now() + interval '10 days', 'email', $3, 'DSK-ORNEK-1')`,
    [id(0x700012), SUPPORT_USERS[2], S.adminApprover],
  );
}

/**
 * Güvenlik olayları (ADM-12, A-16): her grup ve karar en az bir kez; tür, önem ve neden sunucunun yazdığıyla
 * aynıdır. Tablo ekle-yalnızdır; son yedi günün örneği varken yenisi
 * yazılmaz. Adresler belgeleme aralığındadır (RFC 5737, RFC 3849), adres özeti rastgele değil uydurma metnin özetidir (LOG-02).
 */
async function security(q: Q): Promise<void> {
  type Event = readonly [type: string, severity: string, decision: string | null, reason: string | null, kind: string | null, actor: string | null, subject: string | null, ip: string, route: string | null, hours: number, details?: object];
  const [elif, zeynep] = SUPPORT_USERS as [string, string];
  const admin = S.adminApprover;
  const events: readonly Event[] = [
    // Aynı hesaba art arda yanlış şifre, sonra hız sınırı.
    ...[1, 2, 3, 4, 5].map((n): Event => ['auth.admin_password.failed', 'low', 'deny', 'wrong_password', 'anonymous', null, 'panel-hesabi', '198.51.100.24', '/admin/v1/auth/password/login', 3 + n / 60]),
    ['ratelimit.exceeded', 'info', 'deny', 'admin-password-account', 'anonymous', null, null, '198.51.100.24', '/admin/v1/auth/password/login', 3],
    ['auth.admin_password.failed', 'low', 'deny', 'unknown_account', 'anonymous', null, 'baska-hesap', '203.0.113.7', '/admin/v1/auth/password/login', 52],
    ['auth.admin_phone.failed', 'medium', 'deny', 'wrong_code', 'admin', admin, null, '203.0.113.41', '/admin/v1/auth/phone/verify', 74],
    ['auth.otp.failed', 'low', 'deny', 'wrong', 'anonymous', null, 'uye-1', '203.0.113.90', '/v1/auth/otp/verify', 6.02],
    ['auth.otp.failed', 'low', 'deny', 'wrong', 'anonymous', null, 'uye-1', '203.0.113.90', '/v1/auth/otp/verify', 6],
    ['auth.otp.locked', 'medium', 'deny', 'wrong', 'anonymous', null, 'uye-1', '203.0.113.90', '/v1/auth/otp/verify', 5.98],
    ['auth.password.failed', 'low', 'deny', 'wrong_password', 'anonymous', null, 'uye-2', '203.0.113.15', '/v1/auth/password/login', 27],
    ['account.password.changed', 'medium', 'allow', null, 'user', elif, null, '203.0.113.15', '/v1/me/password', 26],
    ['auth.oidc.failed', 'medium', 'deny', 'id_token_nonce', 'anonymous', null, null, '2001:db8:4f1:9::21', '/v1/auth/oidc/{provider}/callback', 101, { provider: 'google' }],
    ['auth.login.succeeded', 'info', 'allow', 'email_code', 'user', elif, null, '203.0.113.15', '/v1/auth/otp/verify', 8],
    ['auth.login.succeeded', 'info', 'allow', 'oidc_login', 'user', zeynep, null, '203.0.113.66', '/v1/auth/oidc/{provider}/callback', 30],
    ['auth.refresh.reuse_detected', 'high', 'deny', 'reuse_detected', 'user', zeynep, null, '198.51.100.201', '/v1/auth/refresh', 14],
    ['guest.merged', 'info', 'allow', null, 'user', elif, null, '203.0.113.15', '/v1/me/guest-memberships/claim', 60],
    ['authz.admin.denied', 'low', 'deny', 'role', 'admin', admin, null, '203.0.113.41', '/admin/v1/ai/budget', 27],
    ['invite.join.denied', 'medium', 'deny', 'unavailable', 'anonymous', null, null, '203.0.113.120', '/v1/invites/{token}/join', 80],
    ['auth.csrf.rejected', 'low', 'deny', 'origin', 'anonymous', null, null, '198.51.100.77', '/v1/trips', 126],
    ['ratelimit.exceeded', 'info', 'deny', 'radar-anon', 'anonymous', null, null, '198.51.100.150', '/v1/radar/searches', 20],
    ['ratelimit.exceeded', 'info', 'deny', 'radar-anon', 'anonymous', null, null, '198.51.100.150', '/v1/radar/searches', 45],
    ['captcha.verify', 'low', 'deny', 'rejected', 'anonymous', null, null, '198.51.100.150', '/v1/auth/otp/request', 44, { provider: 'turnstile' }],
    ['captcha.verify', 'low', 'error', 'provider_error', 'anonymous', null, null, '203.0.113.118', '/v1/auth/otp/request', 170, { provider: 'turnstile' }],
    ['ledger.payout_info.saved', 'info', 'allow', null, 'user', elif, null, '203.0.113.15', '/v1/me/payout-info', 70],
    ['ledger.payout_info.viewed', 'info', 'allow', null, 'user', zeynep, null, '203.0.113.66', '/v1/trips/{tripId}/members/{memberId}/payout-info', 9, { tripId: id(0x700020), memberId: id(0x700021) }],
    ['ledger.payout_info.viewed', 'low', 'deny', 'not_debtor', 'user', zeynep, null, '203.0.113.66', '/v1/trips/{tripId}/members/{memberId}/payout-info', 33, { tripId: id(0x700020), memberId: id(0x700021) }],
    ['ledger.payout_info.viewed', 'info', 'allow', null, 'user', elif, null, '203.0.113.15', '/v1/trips/{tripId}/members/{memberId}/payout-info', 140, { tripId: id(0x700020), memberId: id(0x700022) }],
    ['support.user.unmasked', 'medium', 'allow', null, 'admin', admin, null, '203.0.113.41', '/admin/v1/support/users/{userId}/unmask', 28, { userId: elif }],
    ['support.user.unmasked', 'medium', 'allow', null, 'admin', admin, null, '203.0.113.41', '/admin/v1/support/users/{userId}/unmask', 118, { userId: zeynep }],
    ['support.user.deletion_requested', 'medium', 'allow', null, 'admin', admin, null, '203.0.113.41', '/admin/v1/support/deletion-requests', 96, { userId: SUPPORT_USERS[2], deletionRequestId: id(0x700012) }],
    ['identity.data_export.requested', 'info', 'allow', null, 'user', elif, null, '203.0.113.15', '/v1/me/export', 150],
    ['admin.login_provider.changed', 'medium', 'allow', 'update', 'admin', admin, null, '203.0.113.41', '/admin/v1/integrations/login-providers/{provider}', 160, { provider: 'google', enabled: false, secretsChanged: true }],
    ['outbound.target_rejected', 'high', 'deny', 'domain', 'anonymous', null, null, '203.0.113.200', '/r/{token}', 200],
    ['invite.created', 'info', 'allow', null, 'user', elif, null, '203.0.113.15', '/v1/trips/{tripId}/invites', 220],
  ];
  const rows = events.map(([type, severity, decision, reason, kind, actor, subject, ip, route, hours, details], n) => ({
    type, severity, decision, reason, kind, actor, subject, ip, route, seconds: Math.round(hours * 3600), details: details ?? null, request: `synthetic-olay-${String(n + 1)}`,
  }));
  await q(
    `INSERT INTO platform.security_event (occurred_at, id, event_type, severity, actor_kind, actor_id, subject_hmac, peer_ip, route, decision, reason_code, request_id, details)
     SELECT x.at, uuidv7(x.at - now()), r.type, r.severity, r.kind, r.actor, sha256(convert_to('synthetic-' || r.subject, 'UTF8')), r.ip, r.route, r.decision, r.reason, r.request, r.details
       FROM jsonb_to_recordset($1::jsonb) AS r(type text, severity text, decision text, reason text, kind text, actor uuid, subject text, ip inet, route text, seconds integer, details jsonb, request text)
      CROSS JOIN LATERAL (SELECT now() - make_interval(secs => r.seconds) AS at) x
      WHERE to_regclass('platform.security_event_' || to_char(x.at AT TIME ZONE 'UTC', 'YYYY_MM')) IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM platform.security_event e WHERE e.request_id LIKE 'synthetic-olay-%' AND e.occurred_at > now() - interval '7 days')`,
    [JSON.stringify(rows)],
  );
}

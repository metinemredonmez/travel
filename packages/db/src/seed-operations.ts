// Yönetim panelinin işletim ekranları için örnek veri (ADM-10: A-14 sistem, A-19 gönderimler, A-20 raporlar). Tesis, belge
// ve medya örnekleri `seed-catalog.ts` içindedir.
// Yalnız `local` ve `ci`: staging'de gerçek worker kendi kayıtlarını yazar, uydurma sayı onların arasına karışmaz.
// `seed-synthetic.ts` ile aynı transaction'da çalışır; testlerin çağırdığı yalın fikstürde yoktur.
//
// - Adresler `synthetic.invalid` alan adında, numaralar atanamayan +90 000 aralığında: kimseye ulaşmaz (LOG-02).
// - Sunucu ve kuyruk durumu (`service_heartbeat`, `queue_state`) bilerek YAZILMAZ: onlar anlık gerçektir, worker 15
//   saniyede bir kendisi yazar. Uydurma "çalışıyor" bilgisi verilmez (EXC-01).
// - Yeniden yükleme kendi satırlarını siler. İki ayrık: komut ve izin kayıtları silinemez (0063, 0061), bir kez yazılır;
//   günlük sayaçlar gerçek sayaçlarla aynı satırdadır, yalnız boş gün doldurulur.
import { latLngToCell } from 'h3-js';
import { seedCatalogSamples, writeSampleMedia } from './seed-catalog.ts';
import { type SeedOptions, type SeedQuery as Q, SYNTHETIC_IDS as S, seedSynthetic } from './seed-synthetic.ts';

/** Bu dosyanın kimlikleri: `01900000-0000-7000-8001-…` (katalog fikstürü `8000`). */
const PREFIX = '01900000-0000-7000-8001-';
const id = (n: number): string => `${PREFIX}${n.toString(16).padStart(12, '0')}`;
const USERS = [id(1), id(2), id(3)];
const MAIL = '@synthetic.invalid';
const PHONE = '+90000000';

/** Dış bağlantı örnekleri (ADM-05, A-13): açık ve durdurulmuş iki partner, dört bağlantı. */
const PARTNERS = [id(0x300001), id(0x300002)];
const OUTBOUND_LINKS = [id(0x300011), id(0x300012), id(0x300013), id(0x300014)];
/** [bağlantı, son 30 günün tıklaması]. */
const CLICKED: readonly (readonly [string, number])[] = [
  [S.linkBungalowWhatsapp, 64], [S.linkBungalowWebsite, 21], [S.linkBungalowInstagram, 9], [S.linkAtvWhatsapp, 33], [S.linkAtvAffiliate, 17],
  [S.linkGlampingWebsite, 12], [S.linkGlampingBooking, 26], [id(0x300011), 38], [id(0x300012), 6],
];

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
  log('panelin işletim örnekleri yüklendi: iş geçmişi, gönderim, ölçüm, arama, karar verilmiş plan, revizyon, belge, medya');
  if (opts.mediaDir !== undefined) log(`örnek görüntüler yazıldı: ${String(await writeSampleMedia(opts.mediaDir))} dosya`);
}

/** Önceki yüklemenin satırları. Plan kararı sentetik tesise bağlıdır: tesis silinmeden ÖNCE çağrılır. */
async function clearOperations(q: Q): Promise<void> {
  await q('DELETE FROM trips.trip WHERE id::text LIKE $1', [`${PREFIX}%`]);
  await q(`DELETE FROM radar.radar_search WHERE request_id LIKE 'synthetic-%'`);
  // E-postanın işi kuyrukta e-posta kimliğiyle durur: önce iş geçmişi, sonra e-posta.
  await q(`DELETE FROM platform.job_run WHERE job_id LIKE 'synthetic-%'
              OR job_id IN (SELECT e.id::text FROM notifications.email_outbox e WHERE e.dedupe_key LIKE 'synthetic-%')`);
  await q(`DELETE FROM notifications.email_outbox WHERE dedupe_key LIKE 'synthetic-%'`);
  await q('DELETE FROM notifications.sms_outbox WHERE to_number LIKE $1', [`${PHONE}%`]);
  await q('DELETE FROM platform.retention_run WHERE id::text LIKE $1', [`${PREFIX}%`]);
  // Yerel denemede örnek partnere eklenen bağlantı da gider; partner başka türlü silinemez.
  await q('DELETE FROM outbound.outbound_click WHERE link_id = ANY($1::uuid[])', [[...OUTBOUND_LINKS, ...CLICKED.map(([link]) => link)]]);
  await q('DELETE FROM outbound.outbound_link WHERE id = ANY($1::uuid[]) OR partner_id = ANY($2::uuid[])', [OUTBOUND_LINKS, PARTNERS]);
  await q('DELETE FROM outbound.domain_request WHERE id::text LIKE $1 OR partner_id = ANY($2::uuid[])', [`${PREFIX}%`, PARTNERS]);
  await q('DELETE FROM outbound.affiliate_partner WHERE id = ANY($1::uuid[])', [PARTNERS]);
  await q(`DELETE FROM platform.analytics_event WHERE actor_ref IN (SELECT sha256(convert_to('synthetic-' || n, 'UTF8')) FROM generate_series(1, 9) n)`);
}

async function seedOperations(q: Q): Promise<void> {
  await seedCatalogSamples(q);
  await jobs(q);
  await deliveries(q);
  await trips(q);
  await analytics(q);
  await searches(q);
  await outbound(q);
}

/** İş geçmişi (son 24 saat ve hafta), saklama adımları, sonuçlanmış komutlar. */
async function jobs(q: Q): Promise<void> {
  // [kuyruk, kaç dakikada bir, kaç satır, olağan süre (ms)]. Dakikalık işler seyreltilmiştir: liste okunur kalsın.
  const regular: readonly (readonly [string, number, number, number])[] = [
    ['email-sweep', 45, 30, 40], ['poll-close', 45, 30, 35], ['poll-reminder', 60, 24, 60], ['ai-ledger-sweep', 60, 24, 25],
    ['license-expiry', 60, 24, 180], ['trip-lifecycle', 60, 24, 220], ['account-purge', 60, 24, 45], ['data-retention', 60, 24, 1400],
    ['iys-sync', 60, 24, 320], ['media-sweep', 60, 24, 35], ['weather-prewarm', 180, 8, 21000], ['travel-matrix-prewarm', 1440, 7, 48000],
    ['partition-maintenance', 1440, 7, 240], ['radar-retention', 1440, 7, 130], ['notification-digest', 1440, 7, 900],
    ['trip-weather-alert', 1440, 7, 260], ['trip-purge', 1440, 7, 70], ['analytics-retention', 1440, 7, 110], ['ai-reference', 1440, 7, 540],
    ['weekly-freshness-digest', 4500, 1, 420],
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
                    ($3::uuid, $4::uuid, 'withdrawn', 'web', 'pending')) AS v(id, u, action, channel, status)
     ON CONFLICT (id) DO NOTHING`,
    [id(0x301), id(0x302), id(0x303), USERS[0], USERS[1]],
  );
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

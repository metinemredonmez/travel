-- migrate:up
-- Saklama işi (41 §15; KVKK md. 7 ve silme yönetmeliği: amaç bitince sil, periyodik imha kaydı; DAT-01, DAT-05).
-- 0012, 0029, 0045 ve 0040 yalnız radar, paylaşım, analitik, plan ve hesap silmeyi getirmişti. Kısa ömürlü kimlik
-- kayıtları (giriş kodu, OIDC girişimi, cihaz bağlama kodu), süresi biten oturumlar, gönderilmiş e-postaların adresi,
-- olay kutusu ve tüketici kayıtları ile aylık bölümlü kayıt tabloları sınırsız birikiyordu.
--
-- 1. `platform.retention_steps()` adım listesinin tek kaynağıdır; worker listeyi buradan alır.
-- 2. `platform.retention_step(adım, grup)` bir adımın bir grubunu (en çok 5.000 satır) siler ya da anonimleştirir ve
--    sayıyı döner. Her çağrı kısa bir transaction'dır; worker adımı grup grup çağırır (41 §15.1: uzun transaction
--    yok, `lock_timeout`). Satırlar `FOR UPDATE SKIP LOCKED` ile seçilir: aynı anda çalışan iki iş aynı satırı
--    beklemez. worker'ın tablolara yetkisi yoktur; migrator sahipli fonksiyon yalnız listedeki koşulla siler.
-- 3. Aylık bölümlü kayıt tablolarında süresi dolan bölüm bütünüyle düşürülür (`partitions` adımı): denetim kaydı ve
--    güvenlik olayı 24 ay, dış tıklama 13 ay, AI çağrı defteri 24 ay. Yalnız izinli dört üst tablo; bölümün üst
--    sınırı ayın başından süre kadar geride olmalı (bölümdeki her satır süreyi doldurmuş).
-- 4. `platform.retention_run` her adımın çalışmasını yazar: başlangıç, bitiş, etkilenen satır, sonuç (periyodik imha
--    kaydı; panelde A-14). Satır yalnız etkilenen kayıt varsa ya da hata olduysa yazılır.
--
-- Süreler 41 §15 tablosundan; "Varsayım" olanlar orada işaretli. Bilerek dışarıda kalanlar: rıza kaydı (3 yıl ispat,
-- **[HUKUK-UZMAN]**), silme talebi ve bu kayıt (en az 3 yıl), medya (yükleme hattı yok), katalog (admin dilimi),
-- birleşme isteği (planla silinir, süresi okumada işlenir), hava önbelleği (ön ısıtma siler), radar, analitik,
-- plan ve hesap (kendi işleri).

CREATE TABLE platform.retention_run (
  id          uuid        NOT NULL DEFAULT uuidv7(),
  step        text        NOT NULL,
  started_at  timestamptz NOT NULL,
  finished_at timestamptz NOT NULL DEFAULT now(),
  affected    integer     NOT NULL,
  result      text        NOT NULL,
  CONSTRAINT retention_run_pk PRIMARY KEY (id),
  CONSTRAINT retention_run_step_ck CHECK (step ~ '^[a-z_]{1,40}$'),
  CONSTRAINT retention_run_affected_ck CHECK (affected >= 0),
  CONSTRAINT retention_run_result_ck CHECK (result IN ('ok', 'error')),
  CONSTRAINT retention_run_time_ck CHECK (finished_at >= started_at)
);
CREATE INDEX retention_run_step_idx ON platform.retention_run (step, finished_at DESC);

-- Silme koşullarının indeksleri (tablolar bugün boş; yayından önce koşar).
CREATE INDEX oidc_attempt_expires_idx ON identity.oidc_attempt (expires_at);
CREATE INDEX device_link_code_expires_idx ON identity.device_link_code (expires_at);
CREATE INDEX ledger_export_expires_idx ON ledger.ledger_export (expires_at);
CREATE INDEX refresh_token_family_expires_idx ON identity.refresh_token_family (absolute_expires_at);
CREATE INDEX refresh_token_family_revoked_idx ON identity.refresh_token_family (revoked_at) WHERE revoked_at IS NOT NULL;
CREATE INDEX data_export_request_created_idx ON identity.data_export_request (created_at);
CREATE INDEX email_outbox_created_idx ON notifications.email_outbox (created_at);
CREATE INDEX outbox_published_idx ON platform.outbox (published_at) WHERE published_at IS NOT NULL;
CREATE INDEX processed_event_processed_idx ON platform.processed_event (processed_at);

CREATE FUNCTION platform.retention_steps() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY[
    'otp_challenge', 'oidc_attempt', 'device_link_code', 'ledger_export', 'session', 'refresh_token_family',
    'data_export_request', 'waitlist_invited', 'notification', 'email_outbox_address', 'email_outbox_row',
    'idempotency_key', 'outbox', 'processed_event', 'travel_time_cache', 'ai_budget_counter',
    'outbound_click_anonymize', 'partitions']::text[]
$$;
REVOKE ALL ON FUNCTION platform.retention_steps() FROM PUBLIC;

-- Süresi dolan aylık bölümleri düşürür; düşürülen bölüm sayısını döner. Yalnız retention_step'ten çağrılır.
CREATE FUNCTION platform.drop_expired_partitions() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET lock_timeout = '5s' AS $$
DECLARE
  r       record;
  v_upper timestamptz;
  v_count integer := 0;
BEGIN
  FOR r IN
    SELECT n.nspname AS part_schema, c.relname AS part_name, p.months, pg_get_expr(c.relpartbound, c.oid) AS bound
      FROM (VALUES ('platform', 'audit_log', 24), ('platform', 'security_event', 24),
                   ('outbound', 'outbound_click', 13), ('assistant', 'ai_call_ledger', 24)) AS p(parent_schema, parent, months)
      JOIN pg_namespace pn ON pn.nspname = p.parent_schema
      JOIN pg_class pc ON pc.relnamespace = pn.oid AND pc.relname = p.parent AND pc.relkind = 'p'
      JOIN pg_inherits i ON i.inhparent = pc.oid
      JOIN pg_class c ON c.oid = i.inhrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     ORDER BY 1, 2
  LOOP
    -- Biçim: FOR VALUES FROM ('…') TO ('…'). DEFAULT ya da MINVALUE/MAXVALUE sınırlı bölüme dokunulmaz.
    v_upper := (regexp_match(r.bound, '^FOR VALUES FROM \(''[^'']+''\) TO \(''([^'']+)''\)$'))[1]::timestamptz;
    IF v_upper IS NOT NULL AND v_upper <= date_trunc('month', now(), 'UTC') - make_interval(months => r.months) THEN
      -- geri-alinamaz: saklama süresi dolan bölüm silinir (41 §15); yalnız izinli dört üst tablo, süre sınırı ay başına göre.
      EXECUTE format('DROP TABLE %I.%I', r.part_schema, r.part_name);
      v_count := v_count + 1;
    END IF;
  END LOOP;
  RETURN v_count;
END
$$;
REVOKE ALL ON FUNCTION platform.drop_expired_partitions() FROM PUBLIC;

CREATE FUNCTION platform.retention_step(p_step text, p_batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET lock_timeout = '5s' AS $$
DECLARE
  n integer;
BEGIN
  IF p_batch IS NULL OR p_batch < 1 OR p_batch > 5000 THEN
    RAISE EXCEPTION 'batch must be between 1 and 5000' USING ERRCODE = '22023';
  END IF;
  CASE p_step
    -- Kısa ömürlü kimlik kayıtları: süresi bittikten 24 saat sonra (41 §15).
    WHEN 'otp_challenge' THEN
      DELETE FROM identity.otp_challenge o
       WHERE o.id IN (SELECT x.id FROM identity.otp_challenge x
                       WHERE x.expires_at < now() - interval '24 hours'
                       ORDER BY x.expires_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    WHEN 'oidc_attempt' THEN
      DELETE FROM identity.oidc_attempt o
       WHERE o.id IN (SELECT x.id FROM identity.oidc_attempt x
                       WHERE x.expires_at < now() - interval '24 hours'
                       ORDER BY x.expires_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    WHEN 'device_link_code' THEN
      DELETE FROM identity.device_link_code d
       WHERE d.id IN (SELECT x.id FROM identity.device_link_code x
                       WHERE x.expires_at < now() - interval '24 hours'
                       ORDER BY x.expires_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    WHEN 'ledger_export' THEN
      DELETE FROM ledger.ledger_export e
       WHERE e.id IN (SELECT x.id FROM ledger.ledger_export x
                       WHERE x.expires_at < now() - interval '24 hours'
                       ORDER BY x.expires_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    -- Oturum: mutlak süre + 30 gün. Mobil oturum ailesi: iptal ya da süre + 30 gün; token zinciri aileyle silinir.
    WHEN 'session' THEN
      DELETE FROM identity.session s
       WHERE s.id IN (SELECT x.id FROM identity.session x
                       WHERE x.absolute_expires_at < now() - interval '30 days'
                       ORDER BY x.absolute_expires_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    WHEN 'refresh_token_family' THEN
      DELETE FROM identity.refresh_token_family f
       WHERE f.id IN (SELECT x.id FROM identity.refresh_token_family x
                       WHERE x.absolute_expires_at < now() - interval '30 days'
                          OR x.revoked_at < now() - interval '30 days'
                       LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    -- Veri dışa aktarma talebi: 30 gün (bağlantı 15 dakika, dosya saklanmaz).
    WHEN 'data_export_request' THEN
      DELETE FROM identity.data_export_request r
       WHERE r.id IN (SELECT x.id FROM identity.data_export_request x
                       WHERE x.created_at < now() - interval '30 days'
                       ORDER BY x.created_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    -- Bekleme listesi: davet + 12 ay (Varsayım). Rıza kaydı takma kimlikle kalır (ispat).
    WHEN 'waitlist_invited' THEN
      DELETE FROM identity.waitlist_entry w
       WHERE w.id IN (SELECT x.id FROM identity.waitlist_entry x
                       WHERE x.status = 'invited' AND x.invited_at < now() - interval '12 months'
                       ORDER BY x.invited_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    -- Uygulama içi bildirim: 90 gün (satırdaki expires_at).
    WHEN 'notification' THEN
      DELETE FROM notifications.notification m
       WHERE m.id IN (SELECT x.id FROM notifications.notification x
                       WHERE x.expires_at < now()
                       ORDER BY x.expires_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    -- E-posta kutusu: sonuçlanan satırın adresi 7 gün sonra silinir (HMAC kalır), satır 30 gün sonra. Yeniden
    -- denenecek (`pending`, `sending`, `failed`) satıra dokunulmaz.
    WHEN 'email_outbox_address' THEN
      UPDATE notifications.email_outbox e SET to_address = NULL
       WHERE e.id IN (SELECT x.id FROM notifications.email_outbox x
                       WHERE x.to_address IS NOT NULL AND x.status IN ('sent', 'suppressed', 'expired')
                         AND x.created_at < now() - interval '7 days'
                       ORDER BY x.created_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    WHEN 'email_outbox_row' THEN
      DELETE FROM notifications.email_outbox e
       WHERE e.id IN (SELECT x.id FROM notifications.email_outbox x
                       WHERE x.status IN ('sent', 'suppressed', 'expired') AND x.created_at < now() - interval '30 days'
                       ORDER BY x.created_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    -- Platform: idempotency anahtarı (24 saat, satırdaki expires_at), olay kutusu (yayın + 7 gün), tüketici kaydı
    -- (30 gün; olay kutusu 7 günde silindiği için o olay yeniden gelemez).
    WHEN 'idempotency_key' THEN
      DELETE FROM platform.idempotency_key k
       WHERE k.ctid = ANY (ARRAY(SELECT x.ctid FROM platform.idempotency_key x
                                  WHERE x.expires_at < now()
                                  ORDER BY x.expires_at LIMIT p_batch FOR UPDATE SKIP LOCKED));
      GET DIAGNOSTICS n = ROW_COUNT;
    WHEN 'outbox' THEN
      DELETE FROM platform.outbox o
       WHERE o.id IN (SELECT x.id FROM platform.outbox x
                       WHERE x.published_at < now() - interval '7 days'
                       ORDER BY x.published_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    WHEN 'processed_event' THEN
      DELETE FROM platform.processed_event p
       WHERE p.ctid = ANY (ARRAY(SELECT x.ctid FROM platform.processed_event x
                                  WHERE x.processed_at < now() - interval '30 days'
                                  ORDER BY x.processed_at LIMIT p_batch FOR UPDATE SKIP LOCKED));
      GET DIAGNOSTICS n = ROW_COUNT;
    -- Önbellek ve sayaç: sürüş süresi (satırdaki 7 günlük expires_at), AI günlük bütçe sayacı (90 gün).
    WHEN 'travel_time_cache' THEN
      DELETE FROM geo.travel_time_cache t
       WHERE t.ctid = ANY (ARRAY(SELECT x.ctid FROM geo.travel_time_cache x
                                  WHERE x.expires_at < now()
                                  ORDER BY x.expires_at LIMIT p_batch FOR UPDATE SKIP LOCKED));
      GET DIAGNOSTICS n = ROW_COUNT;
    WHEN 'ai_budget_counter' THEN
      DELETE FROM assistant.ai_budget_counter c
       WHERE (c.day, c.actor_ref) IN (SELECT x.day, x.actor_ref FROM assistant.ai_budget_counter x
                                       WHERE x.day < (now() AT TIME ZONE 'Europe/Istanbul')::date - 90
                                       ORDER BY x.day LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    -- Dış tıklama: kullanıcı ve plan kimliği 90 gün sonra silinir (sayım kalır); bölüm 13 ayda düşer.
    WHEN 'outbound_click_anonymize' THEN
      UPDATE outbound.outbound_click c SET user_id = NULL, trip_id = NULL
       WHERE (c.clicked_at, c.id) IN (SELECT x.clicked_at, x.id FROM outbound.outbound_click x
                                       WHERE x.clicked_at < now() - interval '90 days'
                                         AND (x.user_id IS NOT NULL OR x.trip_id IS NOT NULL)
                                       ORDER BY x.clicked_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    WHEN 'partitions' THEN
      n := platform.drop_expired_partitions();
    ELSE
      RAISE EXCEPTION 'unknown retention step' USING ERRCODE = '22023';
  END CASE;
  RETURN n;
END
$$;
REVOKE ALL ON FUNCTION platform.retention_step(text, integer) FROM PUBLIC;

-- Adım sonucunu yazar. Adım listeden, başlangıç son bir saatten, sonuç ok/error olmalı.
CREATE FUNCTION platform.record_retention_run(p_step text, p_started_at timestamptz, p_affected integer, p_result text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_step IS NULL OR NOT (p_step = ANY (platform.retention_steps() || ARRAY['radar_search', 'plan_share', 'analytics']))
     OR p_started_at IS NULL OR p_started_at > now() OR p_started_at < now() - interval '1 hour'
     OR p_affected IS NULL OR p_affected < 0 OR p_result IS NULL OR p_result NOT IN ('ok', 'error') THEN
    RAISE EXCEPTION 'invalid retention run' USING ERRCODE = '22023';
  END IF;
  INSERT INTO platform.retention_run (step, started_at, affected, result)
  VALUES (p_step, p_started_at, p_affected, p_result);
END
$$;
REVOKE ALL ON FUNCTION platform.record_retention_run(text, timestamptz, integer, text) FROM PUBLIC;

-- migrate:down
DROP FUNCTION platform.record_retention_run(text, timestamptz, integer, text);
DROP FUNCTION platform.retention_step(text, integer);
DROP FUNCTION platform.drop_expired_partitions();
DROP FUNCTION platform.retention_steps();
DROP INDEX platform.processed_event_processed_idx;
DROP INDEX platform.outbox_published_idx;
DROP INDEX notifications.email_outbox_created_idx;
DROP INDEX identity.data_export_request_created_idx;
DROP INDEX identity.refresh_token_family_revoked_idx;
DROP INDEX identity.refresh_token_family_expires_idx;
DROP INDEX ledger.ledger_export_expires_idx;
DROP INDEX identity.device_link_code_expires_idx;
DROP INDEX identity.oidc_attempt_expires_idx;
DROP TABLE platform.retention_run;

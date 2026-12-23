-- migrate:up
-- Gönderimler ekranı (ADM-10, A-19; 23.12.2026). Kontroller: AZ-01, AZ-05, LOG-02, DAT-01, RES-01.
--
-- Panel (`app_admin`) gönderim tablolarını OKUYAMAZ: adres, numara, ileti içeriği ve şifreli yük veritabanından çıkmaz.
-- Yalnız aşağıdaki migrator sahipli fonksiyonlar açılır; alıcı fonksiyonun içinde maskelenir, konu, metin, kod, çıkma
-- bağlantısı ve sağlayıcı kimliği hiçbir biçimde dönmez.
--
-- 1. `platform.admin_delivery_summary`: e-posta, SMS ve İYS sayıları (push sayısı `platform.job_run`'dan, api-admin'de).
-- 2. `platform.admin_email_deliveries`, `admin_sms_deliveries`, `admin_iys_deliveries`: yeniden eskiye sayfa. Sıra kimlikle
--    (uuidv7: oluşturma sırası), İYS'de karar sırasıyla. Sayfa en çok 101 satır (100 + sonraki var mı). Retin çıkma
--    bağlantısından gelip gelmediği kullanılmış bağlantılardan bulunur; yalnız kullanılmışları tutan küçük indeks eklenir.
-- 3. `reason_code`: satırın kendi hata kodu; yoksa bastırılan iletide neden bastırma listesinden ya da izin yokluğundan.
-- Yazma yok: yeniden deneme 0063 `admin_job_command` ile (yeniden doğrulama, gerekçe ve denetim kaydı orada).

-- Uygulamadaki `maskEmail` ile aynı biçim (redaction.ts): `d***@e***.com`.
CREATE FUNCTION platform.mask_email(p_email text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN p_email IS NULL THEN NULL
    WHEN p_email ~ '^[^@].*@.+\.[^.@]+$'
      THEN left(p_email, 1) || '***@' || left(substring(p_email FROM '@([^@]*)$'), 1) || '***' || substring(p_email FROM '(\.[^.@]*)$')
    ELSE '***'
  END
$$;
REVOKE ALL ON FUNCTION platform.mask_email(text) FROM PUBLIC;

-- `+905551234512` → `+90 *** ** 12`: ülke kodunun en çok ilk iki hanesi ve son iki hane.
CREATE FUNCTION platform.mask_phone(p_phone text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN p_phone ~ '^\+[0-9]{8,15}$' THEN left(p_phone, 3) || ' *** ** ' || right(p_phone, 2) ELSE '***' END
$$;
REVOKE ALL ON FUNCTION platform.mask_phone(text) FROM PUBLIC;

CREATE FUNCTION platform.admin_delivery_summary() RETURNS TABLE (
  email_waiting         integer,
  email_retrying        integer,
  email_failed          integer,
  email_sent_24h        integer,
  email_suppressed_24h  integer,
  email_expired_24h     integer,
  email_oldest_seconds  integer,
  sms_waiting           integer,
  sms_sent_24h          integer,
  sms_failed_24h        integer,
  sms_expired_24h       integer,
  iys_pending           integer,
  iys_failed            integer,
  iys_synced_24h        integer,
  iys_oldest_seconds    integer
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH e AS (
    SELECT count(*) FILTER (WHERE status IN ('pending', 'sending')) AS waiting,
           -- 5: `email-send` kuyruğunun deneme sayısı (queues.ts; birim test karşılaştırır). Bundan sonra kendiliğinden denenmez.
           count(*) FILTER (WHERE status = 'failed' AND attempts < 5) AS retrying,
           count(*) FILTER (WHERE status = 'failed' AND attempts >= 5) AS failed,
           min(created_at) FILTER (WHERE status IN ('pending', 'sending')) AS oldest
      FROM notifications.email_outbox WHERE status IN ('pending', 'sending', 'failed')
  ), c AS (
    SELECT count(*) FILTER (WHERE status = 'sent') AS sent,
           count(*) FILTER (WHERE status = 'suppressed') AS suppressed,
           count(*) FILTER (WHERE status = 'expired') AS expired
      FROM notifications.email_outbox WHERE closed_at > now() - interval '24 hours'
  ), s AS (
    SELECT count(*) FILTER (WHERE status IN ('queued', 'sending')) AS waiting,
           count(*) FILTER (WHERE status = 'sent' AND finished_at > now() - interval '24 hours') AS sent,
           count(*) FILTER (WHERE status = 'failed' AND finished_at > now() - interval '24 hours') AS failed,
           count(*) FILTER (WHERE status = 'expired' AND finished_at > now() - interval '24 hours') AS expired
      FROM notifications.sms_outbox
  ), i AS (
    SELECT count(*) FILTER (WHERE iys_status = 'pending') AS pending,
           count(*) FILTER (WHERE iys_status = 'failed') AS failed,
           min(decided_at) AS oldest
      FROM identity.consent_record WHERE purpose = 'marketing_email' AND iys_status IN ('pending', 'failed')
  ), y AS (
    SELECT count(*) AS synced FROM identity.consent_record
     WHERE purpose = 'marketing_email' AND iys_status = 'synced' AND iys_synced_at > now() - interval '24 hours'
  )
  SELECT e.waiting::integer, e.retrying::integer, e.failed::integer, c.sent::integer, c.suppressed::integer, c.expired::integer,
         greatest(coalesce(floor(extract(epoch FROM now() - e.oldest)), 0), 0)::integer,
         s.waiting::integer, s.sent::integer, s.failed::integer, s.expired::integer,
         i.pending::integer, i.failed::integer, y.synced::integer,
         greatest(coalesce(floor(extract(epoch FROM now() - i.oldest)), 0), 0)::integer
    FROM e, c, s, i, y
$$;
REVOKE ALL ON FUNCTION platform.admin_delivery_summary() FROM PUBLIC;

CREATE FUNCTION platform.admin_email_deliveries(p_status text, p_category text, p_template text, p_before uuid, p_limit integer)
RETURNS TABLE (
  id               uuid,
  category         text,
  template_code    text,
  to_masked        text,
  status           text,
  attempts         integer,
  reason_code      text,
  created_at       timestamptz,
  next_attempt_at  timestamptz,
  not_after        timestamptz,
  sent_at          timestamptz,
  closed_at        timestamptz,
  retry_job_run_id uuid
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 101 THEN
    RAISE EXCEPTION 'limit must be between 1 and 101' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT e.id, e.category, e.template_code, platform.mask_email(e.to_address), e.status, e.attempts::integer,
         CASE
           WHEN e.last_error_code IS NOT NULL THEN e.last_error_code
           WHEN e.status = 'suppressed' THEN coalesce(
             (SELECT s.reason FROM notifications.email_suppression s
               WHERE s.address_hmac = e.to_address_hmac AND (s.scope = 'all' OR e.category = 'marketing')
               ORDER BY s.scope LIMIT 1),
             CASE WHEN e.category = 'marketing' THEN 'no_consent' ELSE 'suppressed' END)
           WHEN e.status = 'expired' THEN 'too_late'
         END,
         e.created_at,
         CASE WHEN e.status = 'failed' AND e.attempts < 5 THEN e.next_attempt_at END,
         e.not_after, e.sent_at, e.closed_at,
         -- Yalnız kendiliğinden denenmeyecek ve hâlâ geçerli ileti yeniden denenebilir; iş kuyrukta 7 gün durur.
         CASE WHEN e.status = 'failed' AND (e.not_after IS NULL OR e.not_after > now()) THEN (
           SELECT r.id FROM platform.job_run r
            WHERE r.queue = 'email-send' AND r.job_id = e.id::text AND r.outcome = 'dead'
              AND r.finished_at > now() - interval '7 days' AND r.finished_at >= e.created_at
              AND NOT EXISTS (SELECT 1 FROM platform.job_run n
                               WHERE n.queue = 'email-send' AND n.job_id = r.job_id AND n.finished_at > r.finished_at)
            ORDER BY r.finished_at DESC LIMIT 1)
         END
    FROM notifications.email_outbox e
   WHERE (p_status IS NULL OR e.status = p_status)
     AND (p_category IS NULL OR e.category = p_category)
     AND (p_template IS NULL OR e.template_code = p_template)
     AND (p_before IS NULL OR e.id < p_before)
   ORDER BY e.id DESC
   LIMIT p_limit;
END
$$;
REVOKE ALL ON FUNCTION platform.admin_email_deliveries(text, text, text, uuid, integer) FROM PUBLIC;

CREATE FUNCTION platform.admin_sms_deliveries(p_status text, p_before uuid, p_limit integer)
RETURNS TABLE (
  id            uuid,
  template_code text,
  to_masked     text,
  status        text,
  attempts      integer,
  reason_code   text,
  created_at    timestamptz,
  not_after     timestamptz,
  sent_at       timestamptz,
  finished_at   timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 101 THEN
    RAISE EXCEPTION 'limit must be between 1 and 101' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT s.id, s.template_code, platform.mask_phone(s.to_number), s.status, s.attempts::integer,
         coalesce(s.last_error_code, CASE WHEN s.status = 'expired' THEN 'too_late' END),
         s.created_at, s.not_after, s.sent_at, s.finished_at
    FROM notifications.sms_outbox s
   WHERE (p_status IS NULL OR s.status = p_status) AND (p_before IS NULL OR s.id < p_before)
   ORDER BY s.id DESC
   LIMIT p_limit;
END
$$;
REVOKE ALL ON FUNCTION platform.admin_sms_deliveries(text, uuid, integer) FROM PUBLIC;

CREATE INDEX marketing_unsubscribe_token_used_idx ON identity.marketing_unsubscribe_token (used_at) WHERE used_at IS NOT NULL;

CREATE FUNCTION platform.admin_iys_deliveries(p_status text, p_before bigint, p_limit integer)
RETURNS TABLE (
  id           uuid,
  decision_seq bigint,
  decision     text,
  source       text,
  channel      text,
  to_masked    text,
  iys_status   text,
  decided_at   timestamptz,
  synced_at    timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 101 THEN
    RAISE EXCEPTION 'limit must be between 1 and 101' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT c.id, c.decision_seq, c.action,
         CASE
           -- Bağlantının ilk kullanıldığı an ile ret satırı aynı transaction'da yazılır (0058, 0059): saatleri eşittir.
           WHEN c.action = 'withdrawn' AND EXISTS (
             SELECT 1 FROM identity.marketing_unsubscribe_token t
              WHERE t.used_at = c.created_at AND t.subject_type = c.subject_type AND t.subject_id = c.subject_id) THEN 'link'
           WHEN c.subject_type = 'waitlist' THEN 'waitlist'
           ELSE 'account'
         END,
         c.channel, platform.mask_email(coalesce(u.email_normalized, w.email_normalized)), c.iys_status, c.decided_at, c.iys_synced_at
    FROM identity.consent_record c
    LEFT JOIN identity.app_user u ON c.subject_type = 'user' AND u.id = c.subject_id
    LEFT JOIN identity.waitlist_entry w ON c.subject_type = 'waitlist' AND w.id = c.subject_id
   WHERE c.purpose = 'marketing_email'
     AND (p_status IS NULL OR c.iys_status = p_status)
     AND (p_before IS NULL OR c.decision_seq < p_before)
   ORDER BY c.decision_seq DESC
   LIMIT p_limit;
END
$$;
REVOKE ALL ON FUNCTION platform.admin_iys_deliveries(text, bigint, integer) FROM PUBLIC;

-- migrate:down
DROP FUNCTION platform.admin_iys_deliveries(text, bigint, integer);
DROP INDEX identity.marketing_unsubscribe_token_used_idx;
DROP FUNCTION platform.admin_sms_deliveries(text, uuid, integer);
DROP FUNCTION platform.admin_email_deliveries(text, text, text, uuid, integer);
DROP FUNCTION platform.admin_delivery_summary();
DROP FUNCTION platform.mask_phone(text);
DROP FUNCTION platform.mask_email(text);

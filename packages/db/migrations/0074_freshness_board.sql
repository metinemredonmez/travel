-- migrate:up
-- Tazelik panosu ve haftalık özet (ADM-04; PRD Ek A.6; A-09; G-36).
--
-- 1. `catalog.v_freshness`: tesis ve alan başına en erken yeniden doğrulama günü. Tek kaynak budur: pano, tesis listesindeki
--    "Güncellik", genel bakıştaki sayı ve haftalık özet aynı satırları okur. Satır veriden hesaplanır; bilgi yenilenince
--    kendiliğinden düşer, elle kapatılacak görev yoktur. Süreler (gün):
--      belge 150 (180'de yayından düşer) · fiyat 45 (90'da gizlenir) · sezon 90 · evcil hayvan 180 · iletişim 180 · fotoğraf 365
--    Yayımlanmış tesiste sitede görünen bilgi, hiç yayımlanmamışta taslak ölçülür. Yayındaki bilgi taslakta yenilenmiş ama
--    onaylanmamışsa satır kalır ve `refreshed_in_draft` ile işaretlenir: ziyaretçi hâlâ eski bilgiyi görür.
-- 2. Fotoğraf gözden geçirmesi (`media.review_due_at`) ilk kez yenilenebilir: yalnız fonksiyonla, denetim kaydıyla.
-- 3. Haftalık özet: worker yalnız bölge ve alan başına sayı ile panoyu görebilen etkin yöneticilerin adresini alır (AZ-05, DAT-01).
-- 4. Genel bakış: gecikenler bu görünümden; 30 günde bitecek belge sayısı yerine yenisi gelmiş belgeyi artık saymaz.
CREATE VIEW catalog.v_freshness WITH (security_barrier = true) AS
SELECT p.id AS place_id, p.region_id, p.category, p.status AS place_status, x.field, x.last_verified_at, x.due_at, x.hard_deadline_at,
       CASE WHEN x.due_at <= now() THEN 'overdue' WHEN x.due_at <= now() + interval '14 days' THEN 'due_soon' ELSE 'fresh' END AS state,
       (CASE WHEN x.due_at <= now() THEN x.overdue_records ELSE x.soon_records END)::integer AS record_count,
       coalesce(v.live AND x.draft_due_at > x.due_at + interval '1 minute' AND x.draft_due_at > now(), false) AS refreshed_in_draft
  FROM catalog.place p
  LEFT JOIN catalog.place_draft d ON d.place_id = p.id
 CROSS JOIN LATERAL (SELECT p.published_at IS NOT NULL OR d.place_id IS NULL AS live) v
 CROSS JOIN LATERAL (
   SELECT r.field, min(r.at) FILTER (WHERE r.shown) AS last_verified_at, min(r.due) FILTER (WHERE r.shown) AS due_at,
          min(r.hard) FILTER (WHERE r.shown) AS hard_deadline_at, min(r.due) FILTER (WHERE NOT r.shown) AS draft_due_at,
          count(*) FILTER (WHERE r.shown AND r.due <= now()) AS overdue_records,
          count(*) FILTER (WHERE r.shown AND r.due <= now() + interval '14 days') AS soon_records
     FROM (
       SELECT 'license' AS field, l.verified_at AS at, l.next_due_at AS due, l.expires_at AS hard, true AS shown
         FROM catalog.license l
        WHERE l.place_id = p.id AND l.superseded_at IS NULL AND l.verification_status IN ('verified', 'expired')
       UNION ALL
       SELECT 'price', o.observed_at, o.observed_at + interval '45 days', o.observed_at + interval '90 days', true
         FROM catalog.price_observation o
         LEFT JOIN catalog.unit u ON u.id = o.unit_id
         LEFT JOIN catalog.experience e ON e.id = o.experience_id
        WHERE o.root_place_id = p.id AND o.superseded_at IS NULL AND o.valid_to >= (now() AT TIME ZONE 'Europe/Istanbul')::date
          AND coalesce(u.status, e.status, 'active') = ANY (CASE WHEN v.live THEN ARRAY['active'] ELSE ARRAY['active', 'draft'] END)
       UNION ALL
       SELECT 'season', s.observed_at, s.observed_at + interval '90 days', NULL, v.live
         FROM catalog.season s
        WHERE s.root_place_id = p.id AND s.superseded_at IS NULL
          AND (s.recurring_yearly OR s.ends_on >= (now() AT TIME ZONE 'Europe/Istanbul')::date)
       UNION ALL
       SELECT 'season', (s ->> 'observedAt')::timestamptz, (s ->> 'observedAt')::timestamptz + interval '90 days', NULL, NOT v.live
         FROM jsonb_array_elements(d.document -> 'seasons') s
        WHERE (s ->> 'recurring')::boolean OR (s ->> 'to')::date >= (now() AT TIME ZONE 'Europe/Istanbul')::date
       UNION ALL
       SELECT 'pet_policy', p.pet_policy_observed_at, p.pet_policy_observed_at + interval '180 days', NULL, v.live
        WHERE p.pet_allowed IS NOT NULL AND p.pet_policy_observed_at IS NOT NULL
       UNION ALL
       SELECT 'pet_policy', o.at, o.at + interval '180 days', NULL, NOT v.live
         FROM (SELECT (d.document -> 'sources' -> '/petPolicy' ->> 'observedAt')::timestamptz AS at) o
        WHERE jsonb_typeof(d.document -> 'petPolicy') = 'object' AND o.at IS NOT NULL
       UNION ALL
       SELECT 'contact', c.verified_at, c.verified_at + interval '180 days', NULL, v.live
         FROM catalog.contact_channel c
        WHERE c.place_id = p.id AND c.status = 'active' AND c.verified_at IS NOT NULL
       UNION ALL
       SELECT 'contact', (c ->> 'verifiedAt')::timestamptz, (c ->> 'verifiedAt')::timestamptz + interval '180 days', NULL, NOT v.live
         FROM jsonb_array_elements(d.document -> 'contactChannels') c
        WHERE c ->> 'verifiedAt' IS NOT NULL
       UNION ALL
       SELECT 'photo', f.due - interval '365 days', f.due, NULL, true
         FROM (SELECT coalesce(m.review_due_at, m.created_at + interval '365 days') AS due
                 FROM media.media m
                WHERE m.place_id = p.id AND m.kind = 'place_photo' AND m.state = 'clean' AND m.deleted_at IS NULL
                  AND CASE WHEN v.live THEN EXISTS (SELECT 1 FROM catalog.place_media pm WHERE pm.place_id = p.id AND pm.media_id = m.id)
                           ELSE d.document -> 'photos' @> jsonb_build_array(jsonb_build_object('mediaId', m.id)) END) f
     ) r
    GROUP BY r.field
 ) x
 WHERE p.status <> 'archived' AND x.due_at IS NOT NULL;

-- Kullanım hakkı ve güncellik gözden geçirildi: tesisin bütün temiz fotoğrafları bir yıl daha geçerli sayılır.
CREATE FUNCTION catalog.admin_review_photos(p_session_id uuid, p_place uuid, p_request_id text, p_peer_ip inet) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_editor', 'ops_verifier']);
  v_status text;
  v_count integer;
BEGIN
  SELECT status INTO v_status FROM catalog.place WHERE id = p_place FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'place not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_status = 'archived' THEN
    RAISE EXCEPTION 'invalid-state:place_archived' USING ERRCODE = '55000';
  END IF;
  UPDATE media.media SET review_due_at = now() + interval '365 days', updated_at = now()
   WHERE place_id = p_place AND kind = 'place_photo' AND state = 'clean' AND deleted_at IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count = 0 THEN
    RAISE EXCEPTION 'invalid-state:no_photos' USING ERRCODE = '55000';
  END IF;
  PERFORM identity.admin_audit(v_actor, 'catalog.photo.review', 'place', p_place, 'success', NULL, NULL,
    jsonb_build_object('photos', v_count), p_request_id, p_peer_ip);
  RETURN v_count;
END
$$;
REVOKE ALL ON FUNCTION catalog.admin_review_photos(uuid, uuid, text, inet) FROM PUBLIC;

-- Haftalık özetin içeriği: bölge ve alan başına sayı; tesis adı ve kişi yok.
CREATE FUNCTION catalog.freshness_digest() RETURNS TABLE (region_name text, field text, overdue integer, due_soon integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT g.name, f.field, (count(*) FILTER (WHERE f.state = 'overdue'))::integer, (count(*) FILTER (WHERE f.state = 'due_soon'))::integer
    FROM catalog.v_freshness f JOIN catalog.region g ON g.id = f.region_id
   WHERE f.state <> 'fresh'
   GROUP BY g.id, g.name, f.field
   ORDER BY g.name, g.id, f.field
$$;
REVOKE ALL ON FUNCTION catalog.freshness_digest() FROM PUBLIC;

-- Özetin alıcıları: panoyu görebilen etkin kişiler. Gönderimden hemen önce yeniden sorulur (BUS-05).
CREATE FUNCTION identity.admin_digest_recipients() RETURNS TABLE (admin_user_id uuid, email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT u.id, u.email FROM identity.admin_user u
   WHERE u.status = 'active'
     AND EXISTS (SELECT 1 FROM identity.admin_role_assignment a
                  WHERE a.admin_user_id = u.id AND a.revoked_at IS NULL AND a.role IN ('ops_editor', 'ops_verifier', 'admin'))
   ORDER BY u.id
$$;
REVOKE ALL ON FUNCTION identity.admin_digest_recipients() FROM PUBLIC;

CREATE OR REPLACE FUNCTION platform.admin_overview() RETURNS TABLE (
  reports_open           integer,
  reports_sla_breached   integer,
  reports_sla_due_24h    integer,
  licenses_expiring_30d  integer,
  freshness_overdue      integer,
  outbox_pending         integer,
  outbox_oldest_seconds  integer,
  email_failed           integer,
  retention_errors_24h   integer,
  retention_last_ok_at   timestamptz,
  ai_cost_today_micros   bigint
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT
    (SELECT count(*) FROM catalog.report r WHERE r.status IN ('open', 'in_progress'))::integer,
    (SELECT count(*) FROM catalog.report r WHERE r.status IN ('open', 'in_progress') AND r.sla_due_at < now())::integer,
    (SELECT count(*) FROM catalog.report r
      WHERE r.status IN ('open', 'in_progress') AND r.sla_due_at >= now() AND r.sla_due_at < now() + interval '24 hours')::integer,
    (SELECT count(*) FROM catalog.license l
      WHERE l.verification_status = 'verified' AND l.superseded_at IS NULL AND l.expires_at < now() + interval '30 days')::integer,
    (SELECT count(*) FROM catalog.v_freshness f WHERE f.state = 'overdue')::integer,
    (SELECT count(*) FROM platform.outbox o WHERE o.published_at IS NULL)::integer,
    (SELECT COALESCE(floor(extract(epoch FROM now() - min(o.created_at))), 0)
       FROM platform.outbox o WHERE o.published_at IS NULL)::integer,
    (SELECT count(*) FROM notifications.email_outbox e WHERE e.status = 'failed')::integer,
    (SELECT count(*) FROM platform.retention_run r WHERE r.result = 'error' AND r.finished_at > now() - interval '24 hours')::integer,
    (SELECT max(r.finished_at) FROM platform.retention_run r WHERE r.result = 'ok'),
    (SELECT COALESCE(sum(c.cost_micros), 0) FROM assistant.ai_budget_counter c
      WHERE c.actor_ref = '00000000-0000-0000-0000-000000000000'
        AND c.day = (now() AT TIME ZONE 'Europe/Istanbul')::date)::bigint
$$;

-- migrate:down
CREATE OR REPLACE FUNCTION platform.admin_overview() RETURNS TABLE (
  reports_open           integer,
  reports_sla_breached   integer,
  reports_sla_due_24h    integer,
  licenses_expiring_30d  integer,
  freshness_overdue      integer,
  outbox_pending         integer,
  outbox_oldest_seconds  integer,
  email_failed           integer,
  retention_errors_24h   integer,
  retention_last_ok_at   timestamptz,
  ai_cost_today_micros   bigint
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT
    (SELECT count(*) FROM catalog.report r WHERE r.status IN ('open', 'in_progress'))::integer,
    (SELECT count(*) FROM catalog.report r WHERE r.status IN ('open', 'in_progress') AND r.sla_due_at < now())::integer,
    (SELECT count(*) FROM catalog.report r
      WHERE r.status IN ('open', 'in_progress') AND r.sla_due_at >= now() AND r.sla_due_at < now() + interval '24 hours')::integer,
    (SELECT count(*) FROM catalog.license l
      WHERE l.verification_status = 'verified' AND l.expires_at < now() + interval '30 days')::integer,
    (SELECT count(*) FROM catalog.freshness_task f WHERE f.status = 'open' AND f.due_at < now())::integer,
    (SELECT count(*) FROM platform.outbox o WHERE o.published_at IS NULL)::integer,
    (SELECT COALESCE(floor(extract(epoch FROM now() - min(o.created_at))), 0)
       FROM platform.outbox o WHERE o.published_at IS NULL)::integer,
    (SELECT count(*) FROM notifications.email_outbox e WHERE e.status = 'failed')::integer,
    (SELECT count(*) FROM platform.retention_run r WHERE r.result = 'error' AND r.finished_at > now() - interval '24 hours')::integer,
    (SELECT max(r.finished_at) FROM platform.retention_run r WHERE r.result = 'ok'),
    (SELECT COALESCE(sum(c.cost_micros), 0) FROM assistant.ai_budget_counter c
      WHERE c.actor_ref = '00000000-0000-0000-0000-000000000000'
        AND c.day = (now() AT TIME ZONE 'Europe/Istanbul')::date)::bigint
$$;

DROP FUNCTION identity.admin_digest_recipients();
DROP FUNCTION catalog.freshness_digest();
DROP FUNCTION catalog.admin_review_photos(uuid, uuid, text, inet);
DROP VIEW catalog.v_freshness;

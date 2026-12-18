-- migrate:up
-- Plan bildirimi teslim kapısı, eski kuyruk satırları ve silinen plan (dış denetim D3-02; BUS-05, AZ-01, API-02).
-- 0049 kapsam sütunlarını boş bırakılabilir ekledi. O sürümden önce kuyruğa girmiş plan iletisinde (`trip_notice`,
-- `daily_digest`) kapsam yoktu ve email-send üyelik sorusunu atlıyordu.
-- 1. Kapsamsız, son durumda olmayan plan iletileri sonlandırılır (`expired`, `scope_missing`). Geriye doğru kapsam
--    çıkarılmaz: satırda alıcının kullanıcı ya da misafir kimliği yok; adresten kimlik tahmini yanlış kişiye yetki verebilir.
--    Bu iletiler gönderilmez; içerikleri uygulama içi bildirim kutusunda durur.
-- 2. CHECK: son durumda olmayan plan iletisinin kapsamı boş olamaz. Kapsamsız yeni plan iletisi yazılamaz; worker da
--    kapsamsız plan iletisini kapalı kabul eder (savunma derinliği).
-- 3. `recipient_active_trips` planın silinme durumunu da okur: silinmiş plandaki üyelik etkin sayılmaz (e-posta ve push).
UPDATE notifications.email_outbox
   SET status = 'expired',
       last_error_code = 'scope_missing',
       secret_payload_ciphertext = NULL,
       secret_wrapped_dek = NULL,
       secret_key_version = NULL
 WHERE template_code IN ('trip_notice', 'daily_digest')
   AND scope_trip_ids IS NULL
   AND status NOT IN ('sent', 'suppressed', 'expired');

ALTER TABLE notifications.email_outbox
  ADD CONSTRAINT email_outbox_plan_scope_ck CHECK (
    template_code NOT IN ('trip_notice', 'daily_digest')
    OR scope_trip_ids IS NOT NULL
    OR status IN ('sent', 'suppressed', 'expired')
  );

CREATE OR REPLACE FUNCTION notifications.recipient_active_trips(p_user uuid, p_member uuid, p_trips uuid[]) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(array_agg(DISTINCT m.trip_id), '{}'::uuid[])
    FROM trips.trip_member m
    JOIN trips.trip t ON t.id = m.trip_id AND t.deleted_at IS NULL
   WHERE m.trip_id = ANY (p_trips)
     AND m.removed_at IS NULL
     AND CASE WHEN p_user IS NOT NULL THEN m.user_id = p_user ELSE m.id = p_member END;
$$;

-- migrate:down
-- Sonlandırılan eski iletiler geri açılmaz (gönderilmeleri D3-02'deki açığı yeniden açar).
CREATE OR REPLACE FUNCTION notifications.recipient_active_trips(p_user uuid, p_member uuid, p_trips uuid[]) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(array_agg(DISTINCT m.trip_id), '{}'::uuid[])
    FROM trips.trip_member m
   WHERE m.trip_id = ANY (p_trips)
     AND m.removed_at IS NULL
     AND CASE WHEN p_user IS NOT NULL THEN m.user_id = p_user ELSE m.id = p_member END;
$$;
ALTER TABLE notifications.email_outbox DROP CONSTRAINT email_outbox_plan_scope_ck;

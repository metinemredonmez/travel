-- migrate:up
-- Bildirim tesliminde güncel üyelik (dış denetim D2-02; BUS-05, AZ-01): dağıtım anında yetkili olan üye, ileti
-- kuyrukta beklerken plandan çıkarılırsa e-posta ve push gönderilmez.
-- - `email_outbox.scope_*`: plan bildirimi e-postasının alıcı kapsamı (kullanıcı ya da misafir üye, plan kimlikleri).
--   Kapsamlı satır gönderimden hemen önce yeniden yetkilendirilir; kapsamsız satır (giriş kodu, hesap iletisi) etkilenmez.
-- - `notifications.recipient_active_trips`: alıcının hâlâ etkin üye olduğu planları verilen listeden süzer. worker plan
--   tablolarına doğrudan erişmez; yalnız bu fonksiyonla sorar (0037 ile aynı ilke).

ALTER TABLE notifications.email_outbox
  ADD COLUMN scope_user_id   uuid,
  ADD COLUMN scope_member_id uuid,
  ADD COLUMN scope_trip_ids  uuid[],
  ADD CONSTRAINT email_outbox_scope_ck CHECK (
    scope_trip_ids IS NULL
    OR (cardinality(scope_trip_ids) BETWEEN 1 AND 100 AND (scope_user_id IS NOT NULL OR scope_member_id IS NOT NULL))
  );

CREATE FUNCTION notifications.recipient_active_trips(p_user uuid, p_member uuid, p_trips uuid[]) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(array_agg(DISTINCT m.trip_id), '{}'::uuid[])
    FROM trips.trip_member m
   WHERE m.trip_id = ANY (p_trips)
     AND m.removed_at IS NULL
     AND CASE WHEN p_user IS NOT NULL THEN m.user_id = p_user ELSE m.id = p_member END;
$$;
REVOKE ALL ON FUNCTION notifications.recipient_active_trips(uuid, uuid, uuid[]) FROM PUBLIC;

-- migrate:down
DROP FUNCTION notifications.recipient_active_trips(uuid, uuid, uuid[]);
ALTER TABLE notifications.email_outbox
  DROP CONSTRAINT email_outbox_scope_ck,
  DROP COLUMN scope_trip_ids,
  DROP COLUMN scope_member_id,
  DROP COLUMN scope_user_id;

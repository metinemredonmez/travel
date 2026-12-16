-- migrate:up
-- E-posta bildirimleri ve günlük özet (NOT-02; PRD §11 bildirim olayları; 41 §12.2, §13.1; MAIL-01, LOG-02, BUS-05).
-- - `notifications.notice_recipient_email`: bildirimin alıcısının doğrulanmış adresi (kayıtlı kullanıcıda etkin hesabın
--   doğrulanmış adresi; misafirde plandan ayrılmamış üyenin doğrulanmış misafir adresi), yoksa NULL. worker kimlik ve
--   plan tablolarına doğrudan erişmez; adresi yalnız e-posta kutusuna yazmak için bu fonksiyondan alır.
-- - worker e-posta kutusuna işlem iletisi ekler (giriş kodu gibi gizli yük yazamaz) ve günlük özet için bildirimleri
--   okur (yalnız gereken sütunlar).

CREATE FUNCTION notifications.notice_recipient_email(p_user uuid, p_member uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN p_user IS NOT NULL THEN
      (SELECT u.email_normalized FROM identity.app_user u
        WHERE u.id = p_user AND u.status = 'active' AND u.email_verified_at IS NOT NULL)
    ELSE
      (SELECT m.guest_email_normalized FROM trips.trip_member m
        WHERE m.id = p_member AND m.role = 'guest' AND m.removed_at IS NULL AND m.guest_email_verified_at IS NOT NULL)
  END;
$$;
REVOKE ALL ON FUNCTION notifications.notice_recipient_email(uuid, uuid) FROM PUBLIC;

-- worker günlük özet için bildirimleri okur (alıcı, tür, plan, metin, zaman).
CREATE POLICY notification_digest_read ON notifications.notification FOR SELECT TO app_worker USING (true);

-- migrate:down
DROP POLICY notification_digest_read ON notifications.notification;
DROP FUNCTION notifications.notice_recipient_email(uuid, uuid);

-- migrate:up
-- Rıza tercihleri ve İYS aktarımı (ACC-06 AC2–AC3; 41 §3.1 `consent_record`; 43-api ACC-06 notu).
-- - Rıza kaydı ekle-yalnız kalır. Tek istisna pazarlama satırının İYS aktarım durumudur (`iys_status`, `iys_synced_at`):
--   worker yalnız bu iki sütunu, yalnız ileri yönde değiştirebilir (`pending`/`failed` → `synced`/`failed`/`not_applicable`).
-- - Pazarlama iletisi gönderilmeden önce alıcının güncel pazarlama rızası denetlenir (onay yoksa ya da geri alındıysa
--   gönderilmez; ret anında uygulanır). worker kimlik tablolarını okuyamaz; kontrol SECURITY DEFINER fonksiyonla.

-- Ekle-yalnız koruması: silme ve satır değişikliği reddedilir; yalnız İYS durumu ileri gider.
CREATE FUNCTION identity.consent_record_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP <> 'UPDATE'
     OR (NEW.id, NEW.subject_type, NEW.subject_id, NEW.purpose, NEW.action, NEW.document_code, NEW.document_version,
         NEW.channel, NEW.created_at)
        IS DISTINCT FROM
        (OLD.id, OLD.subject_type, OLD.subject_id, OLD.purpose, OLD.action, OLD.document_code, OLD.document_version,
         OLD.channel, OLD.created_at) THEN
    RAISE EXCEPTION 'identity.% ekle-yalnızdır; % reddedildi', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.purpose <> 'marketing_email'
     OR OLD.iys_status NOT IN ('pending', 'failed')
     OR NEW.iys_status NOT IN ('synced', 'failed', 'not_applicable')
     OR (NEW.iys_status = 'synced') <> (NEW.iys_synced_at IS NOT NULL)
     OR (OLD.iys_synced_at IS NOT NULL) THEN
    RAISE EXCEPTION 'identity.consent_record: İYS durumu yalnız ileri gider' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION identity.consent_record_guard() FROM PUBLIC;

DROP TRIGGER consent_record_append_only ON identity.consent_record;
CREATE TRIGGER consent_record_append_only
  BEFORE UPDATE OR DELETE ON identity.consent_record
  FOR EACH ROW EXECUTE FUNCTION identity.consent_record_guard();

-- İYS'ye aktarılmayı bekleyen pazarlama satırları (eskiden yeniye). Hesabı silinmiş konunun satırı adres olmadığı için
-- aktarılamaz: `not_applicable` olur (43-api ACC-06 Açık soru). Yalnız hesap rızaları; bekleme listesi ACC-03 diliminde.
CREATE INDEX consent_record_iys_due_idx ON identity.consent_record (created_at, id)
  WHERE purpose = 'marketing_email' AND iys_status IN ('pending', 'failed');

CREATE FUNCTION identity.due_iys_consents(p_limit integer)
RETURNS TABLE (consent_id uuid, email text, granted boolean, consented_at timestamptz, channel text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE identity.consent_record c SET iys_status = 'not_applicable'
   WHERE c.purpose = 'marketing_email' AND c.iys_status IN ('pending', 'failed')
     AND NOT (c.subject_type = 'user' AND EXISTS (
       SELECT 1 FROM identity.app_user u WHERE u.id = c.subject_id AND u.email_normalized IS NOT NULL));
  RETURN QUERY
    SELECT c.id, u.email_normalized, c.action = 'granted', c.created_at, c.channel
      FROM identity.consent_record c
      JOIN identity.app_user u ON u.id = c.subject_id
     WHERE c.purpose = 'marketing_email' AND c.iys_status IN ('pending', 'failed') AND c.subject_type = 'user'
     ORDER BY c.created_at, c.id
     LIMIT least(greatest(coalesce(p_limit, 1), 1), 500);
END
$$;
REVOKE ALL ON FUNCTION identity.due_iys_consents(integer) FROM PUBLIC;

-- Aktarım sonucu: `synced` (zaman damgasıyla) ya da `failed` (sonraki çalışmada yeniden). Yalnız bekleyen pazarlama
-- satırları değişir; dönen sayı değişen satırlardır.
CREATE FUNCTION identity.mark_iys_consents(p_ids uuid[], p_status text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_count integer;
BEGIN
  IF p_status NOT IN ('synced', 'failed') THEN
    RAISE EXCEPTION 'unknown iys status' USING ERRCODE = '22023';
  END IF;
  UPDATE identity.consent_record c
     SET iys_status = p_status, iys_synced_at = CASE WHEN p_status = 'synced' THEN now() END
   WHERE c.id = ANY (p_ids) AND c.purpose = 'marketing_email' AND c.iys_status IN ('pending', 'failed');
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END
$$;
REVOKE ALL ON FUNCTION identity.mark_iys_consents(uuid[], text) FROM PUBLIC;

-- Pazarlama iletisi gönderimden hemen önce (email-send): adres etkin bir hesaba ait ve hesabın güncel pazarlama
-- rızası `granted` ise true. Onay hiç verilmediyse, geri alındıysa ya da hesap yoksa false (ACC-06 AC3).
CREATE FUNCTION identity.marketing_email_allowed(p_email text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce((
    SELECT v.action = 'granted'
      FROM identity.app_user u
      JOIN identity.v_consent_current v
        ON v.subject_type = 'user' AND v.subject_id = u.id AND v.purpose = 'marketing_email'
     WHERE u.email_normalized = p_email AND u.status = 'active'), false)
$$;
REVOKE ALL ON FUNCTION identity.marketing_email_allowed(text) FROM PUBLIC;

-- migrate:down
DROP FUNCTION identity.marketing_email_allowed(text);
DROP FUNCTION identity.mark_iys_consents(uuid[], text);
DROP FUNCTION identity.due_iys_consents(integer);
DROP INDEX identity.consent_record_iys_due_idx;
DROP TRIGGER consent_record_append_only ON identity.consent_record;
CREATE TRIGGER consent_record_append_only
  BEFORE UPDATE OR DELETE ON identity.consent_record
  FOR EACH ROW EXECUTE FUNCTION platform.reject_change();
DROP FUNCTION identity.consent_record_guard();

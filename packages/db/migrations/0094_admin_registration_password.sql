-- 0094 — Panel kaydının onayında şifre (G-112; AUT-04).
--
-- Kayıt bağlantısı bugüne kadar tek başına hesap açıyordu: bağlantıyı ele geçiren ya da adresi yanlış yazılan kişi, başvuranın
-- seçtiği şifreyle rolsüz bir hesap açtırabiliyordu. Onay artık şifreyi de ister ve api-admin onu kayıttaki özetle karşılaştırır.
-- Özet sütunu api-admin'e kapalı kalır: yalnız geçerli bağlantının özetini, bağlantının kendisiyle veren tek fonksiyon eklenir.
-- Alma ve geri alma veriye dokunmaz.

-- migrate:up
CREATE FUNCTION identity.admin_registration_password(p_token_hash bytea) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_token_hash IS NULL OR octet_length(p_token_hash) <> 32 THEN
    RAISE EXCEPTION 'token hash must be 32 bytes' USING ERRCODE = '22023';
  END IF;
  RETURN (SELECT r.password_hash FROM identity.admin_registration r
           WHERE r.token_hash = p_token_hash AND r.status = 'pending' AND r.expires_at > now());
END
$$;
REVOKE ALL ON FUNCTION identity.admin_registration_password(bytea) FROM PUBLIC;

-- migrate:down
DROP FUNCTION identity.admin_registration_password(bytea);

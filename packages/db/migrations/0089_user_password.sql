-- migrate:up
-- Sitede şifreli giriş (G-69; Karar 30) (25.12.2026). E-posta koduyla giriş her hesapta açık kalır; şifre isteğe bağlı ikinci yoldur.
-- Kontroller: PWD-01, PWD-04, AUT-02, AUT-03, AUT-05, SES-04, LOG-01, LOG-02, DAT-01.
--
-- 1. identity.user_password: hesabın Argon2id özeti. Yalnız e-posta koduyla yeni doğrulanmış oturum yazar (AUT-03, AUT-05): kayıt ve
--    "şifremi unuttum" aynı yoldur, ayrı sıfırlama belirteci yoktur. Hesap silinince satır da gider (CASCADE).
-- 2. identity.session.password_only: yalnız şifreyle açılan oturum. Hassas işlem (IBAN, veri dökümü, silme, şifre değiştirme) bu
--    oturumda e-posta kodu ister: çalınan şifre tek başına yetmez.
-- 3. auth.password.enabled bayrağı: panelden kapatılınca şifreli giriş ve şifre belirleme durur, kodla giriş sürer.
-- 4. Panelin destek ekranı şifre yolunu gösterir; veri dökümünde yalnız ne zaman belirlendiği var, özet yok.

-- ---- 1. Şifre özeti ----
CREATE TABLE identity.user_password (
  user_id       uuid        NOT NULL,
  password_hash text        NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  changed_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_password_pk PRIMARY KEY (user_id),
  CONSTRAINT user_password_user_fk FOREIGN KEY (user_id) REFERENCES identity.app_user (id) ON DELETE CASCADE,
  -- Yalnız Argon2id PHC metni (PWD-04); düz metin ya da başka bir özet yazılamaz.
  CONSTRAINT user_password_hash_ck CHECK (
    char_length(password_hash) <= 200
    AND password_hash ~ '^\$argon2id\$v=19\$m=[0-9]{4,8},t=[0-9]{1,3},p=[0-9]{1,3}\$[A-Za-z0-9+/]{22,86}\$[A-Za-z0-9+/]{43,86}$'),
  CONSTRAINT user_password_changed_ck CHECK (changed_at >= created_at)
);

-- ---- 2. Oturumun nasıl açıldığı ----
ALTER TABLE identity.session ADD COLUMN password_only boolean NOT NULL DEFAULT false;
ALTER TABLE identity.session ADD CONSTRAINT session_password_only_ck CHECK (kind = 'user' OR NOT password_only);

-- Hesap ekranı yalnız var/yok bilgisini alır; IBAN ve maskesi ledger modülünün ucundan gelir (LED-04).
CREATE FUNCTION ledger.user_has_payout_info(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM ledger.payout_info p WHERE p.user_id = p_user)
$$;
REVOKE ALL ON FUNCTION ledger.user_has_payout_info(uuid) FROM PUBLIC;

-- ---- 3. Bayrak ----
INSERT INTO platform.feature_flag (key, enabled, description, reason) VALUES
  ('auth.password.enabled', true,
   'Sitede e-posta ve şifreyle giriş (G-69). Kapatılınca şifreli giriş ve şifre belirleme durur; e-posta koduyla giriş sürer.',
   'Başlangıç değeri: açık (Karar 30).');
INSERT INTO platform.config_version (kind, key, version, value, reason, changed_by_admin_id, changed_at)
SELECT 'flag', key, version, to_jsonb(enabled), reason, updated_by_admin_id, updated_at FROM platform.feature_flag
 WHERE key = 'auth.password.enabled';

-- ---- 4. Destek ekranı ve veri dökümü ----
CREATE OR REPLACE FUNCTION identity.support_user(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', u.id,
    'emailMasked', platform.mask_email(u.email_normalized),
    'displayName', u.display_name,
    'status', u.status,
    'authMethods', (SELECT coalesce(jsonb_agg(m.method ORDER BY m.method), '[]') FROM (
        SELECT 'email' AS method WHERE u.email_normalized IS NOT NULL
        UNION SELECT a.provider FROM identity.auth_identity a WHERE a.user_id = u.id
        UNION SELECT 'password' FROM identity.user_password w WHERE w.user_id = u.id) m),
    'hasPayoutInfo', EXISTS (SELECT 1 FROM ledger.payout_info p WHERE p.user_id = u.id),
    'activeTripCount', (SELECT count(*) FROM trips.trip_member m JOIN trips.trip t ON t.id = m.trip_id
        WHERE m.user_id = u.id AND m.removed_at IS NULL AND t.deleted_at IS NULL AND t.status IN ('draft', 'planning', 'decided')),
    'createdAt', u.created_at,
    'lastLoginAt', u.last_login_at,
    'deletionScheduledAt', u.deletion_effective_at)
    FROM identity.app_user u WHERE u.id = p_user
$$;

CREATE OR REPLACE FUNCTION identity.data_export_document(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog SET "TimeZone" = 'UTC' AS $$
  SELECT identity.data_export_document_v2(p_user) || jsonb_build_object(
    'mobileSessions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('client', f.client, 'deviceLabel', f.device_label, 'createdAt', f.created_at,
               'lastRefreshedAt', (SELECT max(t.issued_at) FROM identity.refresh_token t WHERE t.family_id = f.id),
               'revokedAt', f.revoked_at, 'revokeReason', f.revoke_reason)
               ORDER BY f.created_at, f.id)
        FROM identity.refresh_token_family f WHERE f.user_id = p_user), '[]'::jsonb),
    'savedSearches', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('name', s.name, 'originCellId', s.origin_cell_id::text, 'districtId', s.origin_district_id,
               'windowStart', lower(s.time_window), 'windowEnd', upper(s.time_window), 'query', s.query, 'createdAt', s.created_at)
               ORDER BY s.created_at, s.id)
        FROM radar.saved_search s WHERE s.user_id = p_user), '[]'::jsonb),
    'password', (SELECT jsonb_build_object('createdAt', w.created_at, 'changedAt', w.changed_at)
        FROM identity.user_password w WHERE w.user_id = p_user));
$$;

-- migrate:down
CREATE OR REPLACE FUNCTION identity.data_export_document(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog SET "TimeZone" = 'UTC' AS $$
  SELECT identity.data_export_document_v2(p_user) || jsonb_build_object(
    'mobileSessions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('client', f.client, 'deviceLabel', f.device_label, 'createdAt', f.created_at,
               'lastRefreshedAt', (SELECT max(t.issued_at) FROM identity.refresh_token t WHERE t.family_id = f.id),
               'revokedAt', f.revoked_at, 'revokeReason', f.revoke_reason)
               ORDER BY f.created_at, f.id)
        FROM identity.refresh_token_family f WHERE f.user_id = p_user), '[]'::jsonb),
    'savedSearches', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('name', s.name, 'originCellId', s.origin_cell_id::text, 'districtId', s.origin_district_id,
               'windowStart', lower(s.time_window), 'windowEnd', upper(s.time_window), 'query', s.query, 'createdAt', s.created_at)
               ORDER BY s.created_at, s.id)
        FROM radar.saved_search s WHERE s.user_id = p_user), '[]'::jsonb));
$$;
CREATE OR REPLACE FUNCTION identity.support_user(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', u.id,
    'emailMasked', platform.mask_email(u.email_normalized),
    'displayName', u.display_name,
    'status', u.status,
    'authMethods', (SELECT coalesce(jsonb_agg(m.method ORDER BY m.method), '[]') FROM (
        SELECT 'email' AS method WHERE u.email_normalized IS NOT NULL
        UNION SELECT a.provider FROM identity.auth_identity a WHERE a.user_id = u.id) m),
    'hasPayoutInfo', EXISTS (SELECT 1 FROM ledger.payout_info p WHERE p.user_id = u.id),
    'activeTripCount', (SELECT count(*) FROM trips.trip_member m JOIN trips.trip t ON t.id = m.trip_id
        WHERE m.user_id = u.id AND m.removed_at IS NULL AND t.deleted_at IS NULL AND t.status IN ('draft', 'planning', 'decided')),
    'createdAt', u.created_at,
    'lastLoginAt', u.last_login_at,
    'deletionScheduledAt', u.deletion_effective_at)
    FROM identity.app_user u WHERE u.id = p_user
$$;
ALTER TABLE platform.config_version DISABLE TRIGGER config_version_immutable;
DELETE FROM platform.config_version WHERE key = 'auth.password.enabled';
ALTER TABLE platform.config_version ENABLE TRIGGER config_version_immutable;
DELETE FROM platform.feature_flag WHERE key = 'auth.password.enabled';
DROP FUNCTION ledger.user_has_payout_info(uuid);
ALTER TABLE identity.session DROP COLUMN password_only;
DROP TABLE identity.user_password;

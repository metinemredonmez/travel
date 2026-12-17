-- migrate:up
-- Apple ve Google ile giriş (ACC-02 AC1; 41 §3 `identity.auth_identity`; 43-api Akış 2; TOK-01, TOK-02, TOK-03, AUT-03,
-- SES-02, BUS-02).
-- - `identity.auth_identity`: hesabın OIDC kimlikleri. Eşleştirme yalnız `issuer + subject` ile (TOK-03); e-posta
--   eşleştirme anahtarı değildir. Bir hesapta sağlayıcı başına bir kimlik (Varsayım).
-- - `identity.oidc_attempt`: giriş girişimi. `state`, girişim çerezindeki bağlama değeri ve `nonce` yalnız SHA-256
--   özetleriyle saklanır; PKCE doğrulayıcısı hiç saklanmaz (bağlama değeri ve kimlik pepper'ından türetilir; api).
--   Girişim tek kullanımlıktır: callback `started` satırını kilitleyip `exchanged` yapar, kod sağlayıcıda bir kez
--   değiş tokuş edilir. Doğrulanan kimlik yalnız iki bekleme durumunda satırda durur:
--   * `signup_pending`: kimlik yeni, kapalı betada davet kodu eksik; aynı girişim davet koduyla tamamlanabilir
--     (sağlayıcı e-postayı yalnız ilk yetkilendirmede verebilir; girişim yeniden başlatılırsa e-posta gelmeyebilir).
--   * `link_pending`: kimlik yeni ve sağlayıcının doğruladığı e-posta mevcut bir hesabın adresi; otomatik bağlanmaz
--     (ACC-02 AC1). Bağlama `link_identity` amaçlı e-posta koduyla yapılır; kod girişime bağlanır.
--   Tamamlanan, başarısız ya da süresi geçen girişimde kimlik alanları boştur (veri en aza).
-- - `identity.otp_challenge.oidc_attempt_id`: `link_identity` kodu yalnız bir girişime bağlıdır (AUT-03).
-- - Veri dökümü (ACC-07) hesabın OIDC kimliklerini de içerir (sağlayıcı, bağlama ve son kullanım zamanı; `sub` dahil).
CREATE TABLE identity.auth_identity (
  id             uuid        NOT NULL DEFAULT uuidv7(),
  user_id        uuid        NOT NULL,
  provider       text        NOT NULL,
  issuer         text        NOT NULL,
  subject        text        NOT NULL,
  email_at_link  text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_used_at   timestamptz,
  CONSTRAINT auth_identity_pk PRIMARY KEY (id),
  CONSTRAINT auth_identity_user_fk FOREIGN KEY (user_id) REFERENCES identity.app_user (id) ON DELETE CASCADE,
  CONSTRAINT auth_identity_provider_ck CHECK (provider IN ('apple', 'google')),
  CONSTRAINT auth_identity_issuer_ck CHECK (char_length(issuer) BETWEEN 1 AND 255),
  CONSTRAINT auth_identity_subject_ck CHECK (char_length(subject) BETWEEN 1 AND 255),
  CONSTRAINT auth_identity_email_ck CHECK (
    email_at_link IS NULL OR (
      char_length(email_at_link) <= 254
      AND email_at_link IS NFKC NORMALIZED
      AND email_at_link = lower(email_at_link))),
  CONSTRAINT auth_identity_issuer_subject_uq UNIQUE (issuer, subject),
  CONSTRAINT auth_identity_user_provider_uq UNIQUE (user_id, provider)
);

CREATE TABLE identity.oidc_attempt (
  id               uuid        NOT NULL DEFAULT uuidv7(),
  provider         text        NOT NULL,
  client           text        NOT NULL,
  state_hash       bytea       NOT NULL,
  binding_hash     bytea       NOT NULL,
  nonce_hash       bytea       NOT NULL,
  -- Başlatırken tarayıcıdaki misafir üyelik (ACC-04): yeni hesapta davet kodunun yerine geçebilir.
  guest_member_id  uuid,
  status           text        NOT NULL DEFAULT 'started',
  id_issuer        text,
  id_subject       text,
  id_email         text,
  link_user_id     uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,
  finished_at      timestamptz,
  CONSTRAINT oidc_attempt_pk PRIMARY KEY (id),
  CONSTRAINT oidc_attempt_link_user_fk FOREIGN KEY (link_user_id) REFERENCES identity.app_user (id) ON DELETE CASCADE,
  CONSTRAINT oidc_attempt_provider_ck CHECK (provider IN ('apple', 'google')),
  -- Mobil yol (yerel SDK ID token'ı) mobil oturumla (SES-M) açılır.
  CONSTRAINT oidc_attempt_client_ck CHECK (client = 'web'),
  CONSTRAINT oidc_attempt_hash_ck CHECK (
    octet_length(state_hash) = 32 AND octet_length(binding_hash) = 32 AND octet_length(nonce_hash) = 32),
  CONSTRAINT oidc_attempt_status_ck CHECK (
    status IN ('started', 'exchanged', 'signup_pending', 'link_pending', 'completed', 'failed')),
  CONSTRAINT oidc_attempt_identity_ck CHECK (
    (status IN ('signup_pending', 'link_pending'))
      = (id_issuer IS NOT NULL AND id_subject IS NOT NULL)
    AND (id_issuer IS NULL) = (id_subject IS NULL)
    AND (id_email IS NULL OR id_issuer IS NOT NULL)),
  CONSTRAINT oidc_attempt_link_ck CHECK ((status = 'link_pending') = (link_user_id IS NOT NULL)),
  CONSTRAINT oidc_attempt_link_email_ck CHECK (status <> 'link_pending' OR id_email IS NOT NULL),
  CONSTRAINT oidc_attempt_email_ck CHECK (
    id_email IS NULL OR (
      char_length(id_email) <= 254
      AND id_email IS NFKC NORMALIZED
      AND id_email = lower(id_email))),
  CONSTRAINT oidc_attempt_finished_ck CHECK ((status IN ('completed', 'failed')) = (finished_at IS NOT NULL)),
  -- Başlatma 10 dakika; bekleme durumu en çok 10 dakika daha uzatabilir.
  CONSTRAINT oidc_attempt_expiry_ck CHECK (expires_at <= created_at + interval '20 minutes')
);
CREATE INDEX oidc_attempt_expiry_idx ON identity.oidc_attempt (expires_at);
CREATE INDEX oidc_attempt_link_user_idx ON identity.oidc_attempt (link_user_id) WHERE link_user_id IS NOT NULL;

-- Durum geçişleri tek yönlüdür; bekleme durumundan çıkışta kimlik alanları boşaltılır (kısıt bunu zorlar).
CREATE FUNCTION identity.oidc_attempt_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.status IN ('completed', 'failed') THEN
    RAISE EXCEPTION 'oidc attempt is finished' USING ERRCODE = '55000';
  END IF;
  IF NOT (
       (OLD.status = 'started' AND NEW.status IN ('exchanged', 'failed'))
    OR (OLD.status = 'exchanged' AND NEW.status IN ('signup_pending', 'link_pending', 'completed', 'failed'))
    OR (OLD.status = 'signup_pending' AND NEW.status IN ('signup_pending', 'link_pending', 'completed', 'failed'))
    OR (OLD.status = 'link_pending' AND NEW.status IN ('link_pending', 'completed', 'failed'))) THEN
    RAISE EXCEPTION 'invalid oidc attempt transition % -> %', OLD.status, NEW.status USING ERRCODE = '55000';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.provider IS DISTINCT FROM OLD.provider OR NEW.client IS DISTINCT FROM OLD.client
     OR NEW.state_hash IS DISTINCT FROM OLD.state_hash OR NEW.binding_hash IS DISTINCT FROM OLD.binding_hash
     OR NEW.nonce_hash IS DISTINCT FROM OLD.nonce_hash OR NEW.guest_member_id IS DISTINCT FROM OLD.guest_member_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'oidc attempt binding is immutable' USING ERRCODE = '55000';
  END IF;
  -- Bekleme durumunda doğrulanmış kimlik değişmez (yalnız süre ve bitiş). Davet beklerken adres bir hesaba ait
  -- olduysa girişim bağlama beklemesine geçer; kimlik yine aynıdır.
  IF OLD.status IN ('signup_pending', 'link_pending') AND NEW.status IN ('signup_pending', 'link_pending')
     AND (NEW.id_issuer IS DISTINCT FROM OLD.id_issuer OR NEW.id_subject IS DISTINCT FROM OLD.id_subject
          OR NEW.id_email IS DISTINCT FROM OLD.id_email
          OR (OLD.status = 'link_pending' AND NEW.link_user_id IS DISTINCT FROM OLD.link_user_id)) THEN
    RAISE EXCEPTION 'oidc attempt identity is immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER oidc_attempt_guard BEFORE UPDATE ON identity.oidc_attempt
  FOR EACH ROW EXECUTE FUNCTION identity.oidc_attempt_guard();

-- `link_identity` kodu yalnız bir OIDC girişimine bağlıdır; diğer amaçlarda girişim yoktur (AUT-03).
ALTER TABLE identity.otp_challenge
  ADD COLUMN oidc_attempt_id uuid,
  ADD CONSTRAINT otp_challenge_oidc_attempt_fk FOREIGN KEY (oidc_attempt_id)
    REFERENCES identity.oidc_attempt (id) ON DELETE CASCADE,
  ADD CONSTRAINT otp_challenge_oidc_attempt_ck CHECK ((purpose = 'link_identity') = (oidc_attempt_id IS NOT NULL));
CREATE INDEX otp_challenge_oidc_attempt_idx ON identity.otp_challenge (oidc_attempt_id) WHERE oidc_attempt_id IS NOT NULL;

-- Veri dökümü (ACC-07): önceki belge + hesabın OIDC kimlikleri. İndirme fonksiyonu belgeyi adıyla çağırır.
ALTER FUNCTION identity.data_export_document(uuid) RENAME TO data_export_document_v1;
CREATE FUNCTION identity.data_export_document(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog SET "TimeZone" = 'UTC' AS $$
  SELECT identity.data_export_document_v1(p_user) || jsonb_build_object(
    'authIdentities', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('provider', a.provider, 'issuer', a.issuer, 'subject', a.subject,
               'emailAtLink', a.email_at_link, 'linkedAt', a.created_at, 'lastUsedAt', a.last_used_at)
               ORDER BY a.created_at, a.id)
        FROM identity.auth_identity a WHERE a.user_id = p_user), '[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION identity.data_export_document(uuid) FROM PUBLIC;

-- migrate:down
DROP FUNCTION identity.data_export_document(uuid);
ALTER FUNCTION identity.data_export_document_v1(uuid) RENAME TO data_export_document;
DROP INDEX identity.otp_challenge_oidc_attempt_idx;
ALTER TABLE identity.otp_challenge
  DROP CONSTRAINT otp_challenge_oidc_attempt_ck,
  DROP CONSTRAINT otp_challenge_oidc_attempt_fk,
  DROP COLUMN oidc_attempt_id;
DROP TRIGGER oidc_attempt_guard ON identity.oidc_attempt;
DROP FUNCTION identity.oidc_attempt_guard();
DROP TABLE identity.oidc_attempt;
DROP TABLE identity.auth_identity;

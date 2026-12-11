-- Kimlik çekirdeği (41-data-model §3 identity, §10.2, §16; 43-api §3).
-- Bu dilim: web'de e-posta koduyla giriş, kapalı beta davet kodu, rıza kaydı.
-- Sonraki dilimler: auth_identity (OIDC), refresh_token* (mobil), misafir akışları, admin_* (yalnız api-admin).
--
-- Oturum tablosu yalnız kullanıcı ve misafir oturumu taşır; admin oturumu burada OLAMAZ
-- (session_kind_ck). Admin oturumu ayrı tabloda, ayrı süreçte ve ayrı DB rolüyle tutulur (40 §8.7).

-- migrate:up
CREATE SCHEMA identity AUTHORIZATION migrator;

CREATE TABLE identity.app_user (
  id                    uuid        NOT NULL DEFAULT uuidv7(),
  email_normalized      text,
  email_verified_at     timestamptz,
  display_name          text,
  status                text        NOT NULL DEFAULT 'active',
  ai_actor_ref          uuid        NOT NULL DEFAULT uuidv4(),
  signup_via            text        NOT NULL,
  locale                text        NOT NULL DEFAULT 'tr-TR',
  deletion_requested_at timestamptz,
  deletion_effective_at timestamptz,
  last_login_at         timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  version               integer     NOT NULL DEFAULT 1,
  CONSTRAINT app_user_pk PRIMARY KEY (id),
  CONSTRAINT app_user_ai_actor_ref_uq UNIQUE (ai_actor_ref),
  -- PRS-01: tek normalizasyon kuralı (NFKC + küçük harf); farklı yazımlar tek hesaba gider.
  CONSTRAINT app_user_email_ck CHECK (
    email_normalized IS NULL OR (
      char_length(email_normalized) <= 254
      AND email_normalized IS NFKC NORMALIZED
      AND email_normalized = lower(email_normalized))),
  CONSTRAINT app_user_display_name_ck CHECK (display_name IS NULL OR char_length(display_name) BETWEEN 2 AND 40),
  CONSTRAINT app_user_status_ck CHECK (status IN ('active', 'pending_deletion', 'suspended')),
  CONSTRAINT app_user_signup_via_ck CHECK (signup_via IN ('beta_invite', 'guest_upgrade', 'admin_seed')),
  CONSTRAINT app_user_locale_ck CHECK (locale IN ('tr-TR', 'en')),
  CONSTRAINT app_user_deletion_ck CHECK (
    (status = 'pending_deletion') = (deletion_requested_at IS NOT NULL AND deletion_effective_at IS NOT NULL)),
  CONSTRAINT app_user_version_ck CHECK (version >= 1)
);
CREATE UNIQUE INDEX app_user_email_uq ON identity.app_user (email_normalized) WHERE email_normalized IS NOT NULL;
CREATE INDEX app_user_deletion_idx ON identity.app_user (deletion_effective_at) WHERE status = 'pending_deletion';

CREATE TABLE identity.session (
  id                  uuid        NOT NULL DEFAULT uuidv7(),
  token_hash          bytea       NOT NULL,
  kind                text        NOT NULL,
  user_id             uuid        REFERENCES identity.app_user (id) ON DELETE CASCADE,
  guest_trip_id       uuid,
  guest_member_id     uuid,
  created_at          timestamptz NOT NULL DEFAULT now(),
  last_seen_at        timestamptz NOT NULL DEFAULT now(),
  idle_expires_at     timestamptz NOT NULL,
  absolute_expires_at timestamptz NOT NULL,
  rotated_from_id     uuid        REFERENCES identity.session (id) ON DELETE SET NULL,
  revoked_at          timestamptz,
  revoke_reason       text,
  user_agent_family   text,
  CONSTRAINT session_pk PRIMARY KEY (id),
  CONSTRAINT session_token_hash_uq UNIQUE (token_hash),
  -- SHA-256(256 bit rastgele token); ham token saklanmaz (SES-01).
  CONSTRAINT session_token_hash_ck CHECK (octet_length(token_hash) = 32),
  CONSTRAINT session_kind_ck CHECK (
    (kind = 'user' AND user_id IS NOT NULL AND guest_member_id IS NULL AND guest_trip_id IS NULL)
    OR (kind = 'guest' AND user_id IS NULL AND guest_member_id IS NOT NULL AND guest_trip_id IS NOT NULL)),
  CONSTRAINT session_expiry_ck CHECK (absolute_expires_at >= idle_expires_at OR kind = 'guest'),
  -- Kayıtlı oturumun mutlak ömrü en çok 30 gün (43-api §3 kimlik bilgisi matrisi).
  CONSTRAINT session_absolute_ck CHECK (kind = 'guest' OR absolute_expires_at <= created_at + interval '30 days'),
  CONSTRAINT session_revoke_ck CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL)),
  CONSTRAINT session_revoke_reason_ck CHECK (
    revoke_reason IN ('logout', 'rotated', 'account_deleted', 'member_removed', 'admin', 'security', 'expired')),
  CONSTRAINT session_uaf_ck CHECK (char_length(user_agent_family) <= 60)
);
CREATE INDEX session_user_active_idx ON identity.session (user_id) WHERE revoked_at IS NULL;
CREATE INDEX session_guest_active_idx ON identity.session (guest_member_id) WHERE revoked_at IS NULL;
CREATE INDEX session_absolute_idx ON identity.session (absolute_expires_at);

CREATE TABLE identity.otp_challenge (
  id               uuid        NOT NULL DEFAULT uuidv7(),
  email_normalized text        NOT NULL,
  purpose          text        NOT NULL,
  code_hmac        bytea       NOT NULL,
  pepper_version   smallint    NOT NULL,
  trip_member_id   uuid,
  attempts         smallint    NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,
  consumed_at      timestamptz,
  request_ip_hmac  bytea,
  CONSTRAINT otp_challenge_pk PRIMARY KEY (id),
  CONSTRAINT otp_challenge_email_ck CHECK (
    char_length(email_normalized) <= 254
    AND email_normalized IS NFKC NORMALIZED
    AND email_normalized = lower(email_normalized)),
  -- AUT-03: kod yalnız kendi amacıyla kullanılır.
  CONSTRAINT otp_challenge_purpose_ck CHECK (
    purpose IN ('login', 'guest_upgrade', 'guest_rejoin', 'guest_merge', 'link_identity')),
  -- HMAC-SHA256(pepper, id ‖ kod): 6 haneli kodun düz özeti kaba kuvvetle çözülebilir (41 §13).
  CONSTRAINT otp_challenge_code_hmac_ck CHECK (octet_length(code_hmac) = 32),
  CONSTRAINT otp_challenge_pepper_ck CHECK (pepper_version >= 1),
  -- Misafir amaçları bir üyeye bağlıdır; giriş ve OIDC bağlama bağlı değildir.
  CONSTRAINT otp_challenge_member_ck CHECK ((purpose IN ('login', 'link_identity')) = (trip_member_id IS NULL)),
  -- ACC-01 AC2: kod başına 5 deneme; 5'e ulaşınca challenge yanar.
  CONSTRAINT otp_challenge_attempts_ck CHECK (attempts BETWEEN 0 AND 5),
  CONSTRAINT otp_challenge_expiry_ck CHECK (expires_at <= created_at + interval '10 minutes'),
  CONSTRAINT otp_challenge_ip_ck CHECK (request_ip_hmac IS NULL OR octet_length(request_ip_hmac) = 32)
);
CREATE INDEX otp_challenge_email_idx ON identity.otp_challenge (email_normalized, purpose, created_at DESC);
CREATE INDEX otp_challenge_expiry_idx ON identity.otp_challenge (expires_at);

CREATE TABLE identity.beta_invite (
  id                  uuid        NOT NULL DEFAULT uuidv7(),
  code_hmac           bytea       NOT NULL,
  label               text,
  max_uses            integer     NOT NULL DEFAULT 1,
  use_count           integer     NOT NULL DEFAULT 0,
  expires_at          timestamptz,
  revoked_at          timestamptz,
  -- Admin paneli gelince FK (identity.admin_user) eklenir. Operatör komutuyla üretilen kodlarda NULL.
  created_by_admin_id uuid,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT beta_invite_pk PRIMARY KEY (id),
  CONSTRAINT beta_invite_code_hmac_uq UNIQUE (code_hmac),
  CONSTRAINT beta_invite_code_hmac_ck CHECK (octet_length(code_hmac) = 32),
  CONSTRAINT beta_invite_label_ck CHECK (char_length(label) <= 80),
  CONSTRAINT beta_invite_max_uses_ck CHECK (max_uses BETWEEN 1 AND 10000),
  -- §10.2: koşullu UPDATE'e ek olarak kısıt da sınırı korur.
  CONSTRAINT beta_invite_use_count_ck CHECK (use_count BETWEEN 0 AND max_uses)
);

CREATE TABLE identity.beta_invite_redemption (
  id             uuid        NOT NULL DEFAULT uuidv7(),
  beta_invite_id uuid        NOT NULL REFERENCES identity.beta_invite (id),
  user_id        uuid        REFERENCES identity.app_user (id) ON DELETE SET NULL,
  redeemed_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT beta_invite_redemption_pk PRIMARY KEY (id),
  -- Bir hesap tek davet kullanır.
  CONSTRAINT beta_invite_redemption_user_uq UNIQUE (user_id)
);
CREATE INDEX beta_invite_redemption_invite_idx ON identity.beta_invite_redemption (beta_invite_id);

CREATE TABLE identity.consent_record (
  id               uuid        NOT NULL DEFAULT uuidv7(),
  subject_type     text        NOT NULL,
  subject_id       uuid        NOT NULL,
  purpose          text        NOT NULL,
  action           text        NOT NULL,
  document_code    text        NOT NULL,
  document_version text        NOT NULL,
  channel          text        NOT NULL,
  iys_status       text,
  iys_synced_at    timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT consent_record_pk PRIMARY KEY (id),
  CONSTRAINT consent_record_subject_type_ck CHECK (subject_type IN ('user', 'guest_member', 'waitlist')),
  CONSTRAINT consent_record_purpose_ck CHECK (
    purpose IN ('privacy_notice', 'marketing_email', 'analytics_cookies', 'ai_processing', 'cross_border_transfer')),
  -- Aydınlatma "shown/acknowledged", açık rıza "granted/withdrawn" (ACC-06).
  CONSTRAINT consent_record_action_ck CHECK (
    (purpose = 'privacy_notice' AND action IN ('shown', 'acknowledged'))
    OR (purpose <> 'privacy_notice' AND action IN ('granted', 'withdrawn'))),
  CONSTRAINT consent_record_document_code_ck CHECK (document_code IN ('aydinlatma', 'cerez', 'pazarlama', 'ai', 'aktarim')),
  CONSTRAINT consent_record_document_version_ck CHECK (char_length(document_version) BETWEEN 1 AND 20),
  CONSTRAINT consent_record_channel_ck CHECK (channel IN ('web', 'mobile')),
  CONSTRAINT consent_record_iys_ck CHECK (
    (iys_status IS NULL OR iys_status IN ('not_applicable', 'pending', 'synced', 'failed'))
    AND (purpose <> 'marketing_email' OR iys_status IS NOT NULL))
);
CREATE INDEX consent_record_subject_idx ON identity.consent_record (subject_type, subject_id, purpose, created_at DESC);

-- Rıza kaydı ekle-yalnızdır (41 §3): uygulama rolleri UPDATE/DELETE almaz; sahip için de tetikleyici reddeder.
CREATE TRIGGER consent_record_append_only
  BEFORE UPDATE OR DELETE ON identity.consent_record
  FOR EACH ROW EXECUTE FUNCTION platform.reject_change();
CREATE TRIGGER consent_record_no_truncate
  BEFORE TRUNCATE ON identity.consent_record
  FOR EACH STATEMENT EXECUTE FUNCTION platform.reject_change();

-- Her konu ve amaç için son kayıt.
CREATE VIEW identity.v_consent_current AS
SELECT DISTINCT ON (subject_type, subject_id, purpose)
  subject_type, subject_id, purpose, action, document_code, document_version, created_at
FROM identity.consent_record
ORDER BY subject_type, subject_id, purpose, created_at DESC, id DESC;

-- migrate:down
DROP VIEW identity.v_consent_current;
DROP TABLE identity.consent_record;
DROP TABLE identity.beta_invite_redemption;
DROP TABLE identity.beta_invite;
DROP TABLE identity.otp_challenge;
DROP TABLE identity.session;
DROP TABLE identity.app_user;
DROP SCHEMA identity;

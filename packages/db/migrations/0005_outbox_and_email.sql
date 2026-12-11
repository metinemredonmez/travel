-- Olay outbox'ı, tüketici idempotency'si ve e-posta kutusu (41-data-model §3.10 notifications, §3.12 platform,
-- §12, §13.1; 40-architecture §12; BUS-05, ARC-05, LOG-02, KEY-01).
--
-- Akış: iş transaction'ı durumu değiştirir ve AYNI transaction'da platform.outbox'a olay yazar. worker
-- sürecindeki röle olayı BullMQ kuyruğuna `jobId = olay ya da iş kimliği` ile taşır (en az bir kez teslim).
-- Tüketici etkisini processed_event ya da hedef tablodaki koşullu geçişle tekilleştirir.
-- E-posta gibi veritabanı dışı yan etkiler notifications.email_outbox'tan gönderilir; giriş kodu orada
-- zarf şifreli durur ve gönderimde ya da süresi geçince aynı transaction'da silinir.

-- migrate:up
CREATE TABLE platform.outbox (
  id               uuid        NOT NULL,
  aggregate_type   text        NOT NULL,
  aggregate_id     uuid        NOT NULL,
  event_type       text        NOT NULL,
  event_version    smallint    NOT NULL DEFAULT 1,
  -- Yalnız kimlik ve durum alanları; kişisel veri yok (LOG-02). Şekli uygulamadaki olay kaydı doğrular.
  payload          jsonb       NOT NULL,
  metadata         jsonb       NOT NULL DEFAULT '{}',
  created_at       timestamptz NOT NULL DEFAULT now(),
  available_at     timestamptz NOT NULL DEFAULT now(),
  published_at     timestamptz,
  publish_attempts smallint    NOT NULL DEFAULT 0,
  last_error       text,
  CONSTRAINT outbox_pk PRIMARY KEY (id),
  CONSTRAINT outbox_aggregate_type_ck CHECK (aggregate_type ~ '^[a-z_]{1,40}$'),
  CONSTRAINT outbox_event_type_ck CHECK (event_type ~ '^[a-z_]+\.[a-z_]+$' AND char_length(event_type) <= 80),
  CONSTRAINT outbox_event_version_ck CHECK (event_version >= 1),
  CONSTRAINT outbox_payload_ck CHECK (jsonb_typeof(payload) = 'object' AND pg_column_size(payload) <= 4096),
  CONSTRAINT outbox_metadata_ck CHECK (jsonb_typeof(metadata) = 'object' AND pg_column_size(metadata) <= 2048),
  CONSTRAINT outbox_attempts_ck CHECK (publish_attempts >= 0),
  CONSTRAINT outbox_last_error_ck CHECK (last_error IS NULL OR char_length(last_error) <= 500),
  CONSTRAINT outbox_published_ck CHECK (published_at IS NULL OR published_at >= created_at)
);
-- Q32: röle sorgusu.
CREATE INDEX outbox_unpublished_idx ON platform.outbox (available_at, id) WHERE published_at IS NULL;

CREATE TABLE platform.processed_event (
  consumer     text        NOT NULL,
  event_id     uuid        NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT processed_event_pk PRIMARY KEY (consumer, event_id),
  CONSTRAINT processed_event_consumer_ck CHECK (consumer ~ '^[a-z_]+\.[a-z_]+$' AND char_length(consumer) <= 80)
);

CREATE SCHEMA notifications AUTHORIZATION migrator;

CREATE TABLE notifications.email_outbox (
  id                        uuid        NOT NULL,
  category                  text        NOT NULL,
  to_address                text,
  to_address_hmac           bytea       NOT NULL,
  template_code             text        NOT NULL,
  template_version          text        NOT NULL,
  locale                    text        NOT NULL DEFAULT 'tr-TR',
  -- Gizli olmayan şablon değişkenleri; giriş kodu burada OLAMAZ.
  payload                   jsonb       NOT NULL DEFAULT '{}',
  secret_payload_ciphertext bytea,
  secret_wrapped_dek        bytea,
  secret_key_version        integer,
  not_after                 timestamptz,
  status                    text        NOT NULL DEFAULT 'pending',
  attempts                  smallint    NOT NULL DEFAULT 0,
  next_attempt_at           timestamptz NOT NULL DEFAULT now(),
  dedupe_key                text,
  provider_message_id       text,
  last_error_code           text,
  created_at                timestamptz NOT NULL DEFAULT now(),
  sent_at                   timestamptz,
  CONSTRAINT email_outbox_pk PRIMARY KEY (id),
  CONSTRAINT email_outbox_dedupe_uq UNIQUE (dedupe_key),
  -- Pazarlama ayrı kategori (İYS; ACC-06 AC3).
  CONSTRAINT email_outbox_category_ck CHECK (category IN ('security', 'transactional', 'marketing')),
  CONSTRAINT email_outbox_to_ck CHECK (to_address IS NULL OR char_length(to_address) BETWEEN 3 AND 254),
  CONSTRAINT email_outbox_to_hmac_ck CHECK (octet_length(to_address_hmac) = 32),
  CONSTRAINT email_outbox_template_ck CHECK (
    template_code ~ '^[a-z_]{1,40}$' AND template_version ~ '^[0-9A-Za-z.-]{1,20}$'),
  CONSTRAINT email_outbox_locale_ck CHECK (locale IN ('tr-TR', 'en')),
  CONSTRAINT email_outbox_payload_ck CHECK (jsonb_typeof(payload) = 'object' AND pg_column_size(payload) <= 4096),
  -- Zarf şifreleme alanları hep birlikte dolu ya da boş (41 §13.1).
  CONSTRAINT email_outbox_secret_ck CHECK (
    (secret_payload_ciphertext IS NULL) = (secret_wrapped_dek IS NULL)
    AND (secret_payload_ciphertext IS NULL) = (secret_key_version IS NULL)),
  -- Gizli yük taşıyan e-postanın son geçerlilik anı olmalı: geç kalan giriş kodu gönderilmez.
  CONSTRAINT email_outbox_secret_not_after_ck CHECK (secret_payload_ciphertext IS NULL OR not_after IS NOT NULL),
  CONSTRAINT email_outbox_status_ck CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'suppressed', 'expired')),
  -- Son durumdaki satırda gizli yük kalmaz.
  CONSTRAINT email_outbox_terminal_secret_ck CHECK (
    status NOT IN ('sent', 'suppressed', 'expired') OR secret_payload_ciphertext IS NULL),
  CONSTRAINT email_outbox_sent_ck CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  CONSTRAINT email_outbox_attempts_ck CHECK (attempts BETWEEN 0 AND 10),
  CONSTRAINT email_outbox_dedupe_ck CHECK (dedupe_key IS NULL OR char_length(dedupe_key) <= 200),
  CONSTRAINT email_outbox_provider_id_ck CHECK (provider_message_id IS NULL OR char_length(provider_message_id) <= 200),
  -- Sağlayıcı yanıt gövdesi saklanmaz; yalnız sabit kod.
  CONSTRAINT email_outbox_error_ck CHECK (last_error_code IS NULL OR last_error_code ~ '^[a-z0-9_.-]{1,64}$')
);
-- Q34: takılan işleri tarayan sorgu.
CREATE INDEX email_outbox_due_idx ON notifications.email_outbox (status, next_attempt_at)
  WHERE status IN ('pending', 'failed', 'sending');

CREATE TABLE notifications.email_suppression (
  address_hmac bytea       NOT NULL,
  scope        text        NOT NULL,
  reason       text        NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT email_suppression_pk PRIMARY KEY (address_hmac, scope),
  CONSTRAINT email_suppression_hmac_ck CHECK (octet_length(address_hmac) = 32),
  CONSTRAINT email_suppression_scope_ck CHECK (scope IN ('all', 'marketing')),
  CONSTRAINT email_suppression_reason_ck CHECK (reason IN ('hard_bounce', 'complaint', 'unsubscribe'))
);

-- migrate:down
DROP TABLE notifications.email_suppression;
DROP TABLE notifications.email_outbox;
DROP SCHEMA notifications;
DROP TABLE platform.processed_event;
DROP TABLE platform.outbox;

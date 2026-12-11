-- platform şeması: idempotency, denetim kaydı, güvenlik olayı (41-data-model §3 platform, §9, §14).
-- Denetim kaydı ve güvenlik olayı aylık bölümlü ve ekle-yalnızdır (VM-11, LOG-01, LOG-03).

-- migrate:up
CREATE SCHEMA platform AUTHORIZATION migrator;

-- Idempotency (41 §9; BUS-02). Yalnız başarıyla commit edilen 2xx sonuçlar saklanır.
CREATE TABLE platform.idempotency_key (
  actor_kind               text        NOT NULL,
  actor_id                 uuid        NOT NULL,
  key                      text        NOT NULL,
  request_fingerprint      bytea       NOT NULL,
  method                   text        NOT NULL,
  route_template           text        NOT NULL,
  response_status          smallint,
  response_body            jsonb,
  response_body_ciphertext bytea,
  response_location        text,
  resource_type            text,
  resource_id              uuid,
  created_at               timestamptz NOT NULL DEFAULT now(),
  expires_at               timestamptz NOT NULL,
  CONSTRAINT idempotency_key_pk PRIMARY KEY (actor_kind, actor_id, key),
  CONSTRAINT idempotency_key_actor_kind_ck CHECK (actor_kind IN ('user', 'guest', 'admin', 'invite')),
  -- 43-api §6: istemci UUIDv4/UUIDv7 üretir; biçim 16–64 karakter [A-Za-z0-9_-].
  CONSTRAINT idempotency_key_key_ck CHECK (key ~ '^[A-Za-z0-9_-]{16,64}$'),
  CONSTRAINT idempotency_key_fingerprint_ck CHECK (octet_length(request_fingerprint) = 32),
  CONSTRAINT idempotency_key_method_ck CHECK (method IN ('POST', 'PUT', 'PATCH', 'DELETE')),
  CONSTRAINT idempotency_key_body_ck CHECK (num_nulls(response_body, response_body_ciphertext) >= 1),
  CONSTRAINT idempotency_key_status_ck CHECK (response_status IS NULL OR response_status BETWEEN 200 AND 299),
  CONSTRAINT idempotency_key_expiry_ck CHECK (expires_at <= created_at + interval '25 hours')
);
CREATE INDEX idempotency_key_expires_idx ON platform.idempotency_key (expires_at);

-- Denetim kaydı (41 §14). Maskeleme uygulamada, yazmadan önce yapılır (LOG-02).
CREATE TABLE platform.audit_log (
  occurred_at       timestamptz NOT NULL DEFAULT now(),
  id                uuid        NOT NULL DEFAULT uuidv7(),
  actor_kind        text        NOT NULL,
  actor_id          uuid,
  actor_roles       text[],
  action            text        NOT NULL,
  object_type       text        NOT NULL,
  object_id         uuid,
  trip_id           uuid,
  outcome           text        NOT NULL,
  reason            text,
  before            jsonb,
  after             jsonb,
  request_id        text,
  correlation_id    text,
  peer_ip           inet,
  declared_ip       inet,
  user_agent_family text,
  CONSTRAINT audit_log_pk PRIMARY KEY (occurred_at, id),
  CONSTRAINT audit_log_actor_kind_ck CHECK (actor_kind IN ('admin', 'user', 'guest', 'system', 'worker')),
  CONSTRAINT audit_log_action_ck CHECK (action ~ '^[a-z_]+\.[a-z_]+\.[a-z_]+$'),
  CONSTRAINT audit_log_outcome_ck CHECK (outcome IN ('success', 'denied', 'failed')),
  CONSTRAINT audit_log_reason_ck CHECK (char_length(reason) <= 500),
  CONSTRAINT audit_log_uaf_ck CHECK (char_length(user_agent_family) <= 60)
) PARTITION BY RANGE (occurred_at);

-- Güvenlik olayı (41 §3, 40 §14.7). Ham e-posta yok; yalnız HMAC.
CREATE TABLE platform.security_event (
  occurred_at    timestamptz NOT NULL DEFAULT now(),
  id             uuid        NOT NULL DEFAULT uuidv7(),
  event_type     text        NOT NULL,
  severity       text        NOT NULL,
  actor_kind     text,
  actor_id       uuid,
  subject_hmac   bytea,
  peer_ip        inet,
  declared_ip    inet,
  route          text,
  decision       text,
  reason_code    text,
  request_id     text,
  correlation_id text,
  details        jsonb,
  CONSTRAINT security_event_pk PRIMARY KEY (occurred_at, id),
  CONSTRAINT security_event_type_ck CHECK (event_type ~ '^[a-z_]+(\.[a-z_]+)+$'),
  CONSTRAINT security_event_severity_ck CHECK (severity IN ('info', 'low', 'medium', 'high', 'critical')),
  CONSTRAINT security_event_decision_ck CHECK (decision IS NULL OR decision IN ('allow', 'deny', 'error'))
) PARTITION BY RANGE (occurred_at);

-- Ekle-yalnız: güncelleme, silme ve TRUNCATE her rol için reddedilir (migrator dahil; 41 §14.3).
-- Saklama süresi bölüm DETACH/DROP ile uygulanır; bu tetikleyicilerden etkilenmez.
CREATE FUNCTION platform.reject_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'platform.% ekle-yalnızdır; % reddedildi', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;

CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON platform.audit_log
  FOR EACH ROW EXECUTE FUNCTION platform.reject_change();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON platform.audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION platform.reject_change();
CREATE TRIGGER security_event_append_only BEFORE UPDATE OR DELETE ON platform.security_event
  FOR EACH ROW EXECUTE FUNCTION platform.reject_change();
CREATE TRIGGER security_event_no_truncate BEFORE TRUNCATE ON platform.security_event
  FOR EACH STATEMENT EXECUTE FUNCTION platform.reject_change();

-- Aylık bölüm bakımı (41 §14.4). DEFAULT bölüm yoktur: eksik bölüm yazmayı durdurur ve alarm üretir.
-- worker bu fonksiyonu günlük çağırır; DDL yetkisi rolün kendisine verilmez (41 §16).
CREATE FUNCTION platform.ensure_monthly_partitions(months_ahead integer DEFAULT 3) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  parent  text;
  lo      timestamptz;
  created integer := 0;
  part    text;
BEGIN
  IF months_ahead IS NULL OR months_ahead < 0 OR months_ahead > 12 THEN
    RAISE EXCEPTION 'months_ahead 0 ile 12 arasında olmalı';
  END IF;
  FOREACH parent IN ARRAY ARRAY['audit_log', 'security_event'] LOOP
    FOR i IN 0..months_ahead LOOP
      lo := date_trunc('month', now(), 'UTC') + make_interval(months => i);
      part := format('%s_%s', parent, to_char(lo AT TIME ZONE 'UTC', 'YYYY_MM'));
      IF to_regclass(format('platform.%I', part)) IS NULL THEN
        EXECUTE format(
          'CREATE TABLE platform.%I PARTITION OF platform.%I FOR VALUES FROM (%L) TO (%L)',
          part, parent, lo, lo + interval '1 month');
        -- Satır tetikleyicileri bölüme kopyalanır, TRUNCATE tetikleyicisi kopyalanmaz.
        EXECUTE format(
          'CREATE TRIGGER %I BEFORE TRUNCATE ON platform.%I FOR EACH STATEMENT EXECUTE FUNCTION platform.reject_change()',
          part || '_no_truncate', part);
        created := created + 1;
      END IF;
    END LOOP;
  END LOOP;
  RETURN created;
END
$$;

SELECT platform.ensure_monthly_partitions(3);

-- migrate:down
DROP FUNCTION platform.ensure_monthly_partitions(integer);
DROP TABLE platform.security_event;
DROP TABLE platform.audit_log;
DROP FUNCTION platform.reject_change();
DROP TABLE platform.idempotency_key;
DROP SCHEMA platform;

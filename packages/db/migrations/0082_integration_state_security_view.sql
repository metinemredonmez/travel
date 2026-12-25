-- Bağlantı durumu ve güvenlik olayları (ADM-12; panel A-16; 40 §11, §14.7; 41 §14.3; EKSIKLER G-09, G-42).
-- Kontroller: API-02, ARC-05, AZ-01, AZ-05, EXC-01, KEY-01, LOG-01, LOG-02; P1: LOG-03.
--
-- 1. Dış bağlantının durumu: her süreç (api, worker, api-admin) kendi çağrılarının sonucunu yarım dakikada bir yazar. Panel dış servise
--    bağlanmaz ve anahtar görmez; burada adres, anahtar, ileti ya da kişi bilgisi yoktur, yalnız sabit kod ve zaman.
-- 2. Güvenlik olayları: panel tabloyu değil bu görünümü okur. IP adresinin son parçası ve adres özeti (HMAC) görünümden çıkmaz; aynı kişiye
--    ait olaylar `subject_key` ile birleştirilir. Tablo ekle-yalnız kalır.

-- migrate:up
-- ---- 1. Bağlantı durumu ----
CREATE TABLE platform.integration_state (
  instance_id     uuid        NOT NULL,
  integration     text        NOT NULL,
  service         text        NOT NULL,
  provider        text        NOT NULL,
  mode            text        NOT NULL,
  breaker         text,
  failures        integer     NOT NULL,
  last_ok_at      timestamptz,
  last_error_at   timestamptz,
  last_error_code text,
  reported_at     timestamptz NOT NULL,
  CONSTRAINT integration_state_pk PRIMARY KEY (instance_id, integration),
  CONSTRAINT integration_state_integration_ck CHECK (integration ~ '^[a-z_]{1,40}$'),
  CONSTRAINT integration_state_service_ck CHECK (service IN ('api', 'worker', 'admin')),
  CONSTRAINT integration_state_provider_ck CHECK (provider ~ '^[a-z0-9_]{1,40}$'),
  -- `panel`: ayarı panelden girilir (SMS, Google, Apple, ürün sağlayıcısı); açık mı, panel satırı söyler.
  CONSTRAINT integration_state_mode_ck CHECK (mode IN ('live', 'test', 'off', 'panel')),
  CONSTRAINT integration_state_breaker_ck CHECK (breaker IN ('closed', 'open', 'half_open')),
  CONSTRAINT integration_state_failures_ck CHECK (failures BETWEEN 0 AND 1000000),
  CONSTRAINT integration_state_error_ck CHECK ((last_error_at IS NULL) = (last_error_code IS NULL)),
  CONSTRAINT integration_state_error_code_ck CHECK (last_error_code ~ '^[a-z0-9_]{1,60}$')
);

-- Tek gövde; servis adı çağıran role göre sarmalayıcılarda sabittir (bir süreç ötekinin adına yazamaz). Kopya kimliği başka servise geçemez.
-- Süreç saati ileride olsa da gelecekteki bir an yazılmaz; olmamış çağrı boş kalır (`least` boş değeri atlar, bu yüzden CASE). 30 gündür yazmayan kopyanın satırı silinir.
CREATE FUNCTION platform.record_integrations_0082(p_service text, p_instance uuid, p_states jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_instance IS NULL OR p_states IS NULL OR jsonb_typeof(p_states) <> 'array' OR jsonb_array_length(p_states) NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'invalid integration state' USING ERRCODE = '22023';
  END IF;
  INSERT INTO platform.integration_state AS s (instance_id, integration, service, provider, mode, breaker, failures, last_ok_at, last_error_at,
                                               last_error_code, reported_at)
  SELECT p_instance, r.integration, p_service, r.provider, r.mode, r.breaker, r.failures,
         CASE WHEN r."lastOkMs" IS NOT NULL THEN least(to_timestamp(r."lastOkMs" / 1000.0), now()) END,
         CASE WHEN r."lastErrorMs" IS NOT NULL THEN least(to_timestamp(r."lastErrorMs" / 1000.0), now()) END, r."lastErrorCode", now()
    FROM jsonb_to_recordset(p_states) AS r(integration text, provider text, mode text, breaker text, failures integer, "lastOkMs" bigint,
                                           "lastErrorMs" bigint, "lastErrorCode" text)
  ON CONFLICT (instance_id, integration) DO UPDATE SET provider = excluded.provider, mode = excluded.mode, breaker = excluded.breaker,
    failures = excluded.failures, last_ok_at = excluded.last_ok_at, last_error_at = excluded.last_error_at,
    last_error_code = excluded.last_error_code, reported_at = excluded.reported_at
    WHERE s.service = excluded.service;
  DELETE FROM platform.integration_state WHERE reported_at < now() - interval '30 days';
END
$$;
REVOKE ALL ON FUNCTION platform.record_integrations_0082(text, uuid, jsonb) FROM PUBLIC;

CREATE FUNCTION platform.record_api_integrations(p_instance uuid, p_states jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT platform.record_integrations_0082('api', p_instance, p_states)
$$;
REVOKE ALL ON FUNCTION platform.record_api_integrations(uuid, jsonb) FROM PUBLIC;

CREATE FUNCTION platform.record_worker_integrations(p_instance uuid, p_states jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT platform.record_integrations_0082('worker', p_instance, p_states)
$$;
REVOKE ALL ON FUNCTION platform.record_worker_integrations(uuid, jsonb) FROM PUBLIC;

CREATE FUNCTION platform.record_admin_integrations(p_instance uuid, p_states jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT platform.record_integrations_0082('admin', p_instance, p_states)
$$;
REVOKE ALL ON FUNCTION platform.record_admin_integrations(uuid, jsonb) FROM PUBLIC;

-- ---- 2. Güvenlik olayları ----
-- IPv4'te son parça, IPv6'da ilk üç gruptan sonrası görünmez (denetim kaydındaki maskeyle aynı). `subject_key` anahtarlı özetin kısaltılmış
-- özetidir: adrese geri dönülemez, yalnız "aynı kişi mi" sorusunu yanıtlar.
CREATE VIEW platform.v_admin_security_event AS
SELECT e.occurred_at, e.id, e.event_type, e.severity, e.actor_kind, e.actor_id,
       left(encode(sha256(e.subject_hmac), 'hex'), 16) AS subject_key,
       CASE family(e.peer_ip) WHEN 4 THEN regexp_replace(host(e.peer_ip), '\.[0-9]+$', '.x')
                              WHEN 6 THEN host(network(set_masklen(e.peer_ip, 48))) || 'x' END AS peer_ip_masked,
       CASE family(e.declared_ip) WHEN 4 THEN regexp_replace(host(e.declared_ip), '\.[0-9]+$', '.x')
                                  WHEN 6 THEN host(network(set_masklen(e.declared_ip, 48))) || 'x' END AS declared_ip_masked,
       e.route, e.decision, e.reason_code, e.request_id, e.details
  FROM platform.security_event e;

-- Tür süzgeci ve Genel bakış'taki "son 24 saatte önemli olay" sayısı bütün bölümü okumasın.
CREATE INDEX security_event_type_idx ON platform.security_event (event_type, occurred_at DESC);
CREATE INDEX security_event_high_idx ON platform.security_event (occurred_at DESC) WHERE severity IN ('high', 'critical');

-- migrate:down
DROP INDEX platform.security_event_high_idx;
DROP INDEX platform.security_event_type_idx;
DROP VIEW platform.v_admin_security_event;
DROP FUNCTION platform.record_admin_integrations(uuid, jsonb);
DROP FUNCTION platform.record_worker_integrations(uuid, jsonb);
DROP FUNCTION platform.record_api_integrations(uuid, jsonb);
DROP FUNCTION platform.record_integrations_0082(text, uuid, jsonb);
DROP TABLE platform.integration_state;

-- Yapay zekâ yönetimi (ADM-11; panel A-15; PRD AI-03 AC3–AC4, ADM-09 AC2–AC3; 42 §10, §13; EKSIKLER G-07, G-08, G-41).
-- Kontroller: AI-03, AZ-05, BUS-01, BUS-02, EXC-01, INP-01, LOG-01, LOG-02, RES-01; P1: SES-03.
--
-- 1. Bütçe sınırları koddan `platform.setting` satırına taşındı (`ai.budget`): sürüm, kişi, gerekçe ve tek adımda geri dönüş 0079
--    altyapısından gelir. Başlangıç değeri koddakiyle aynıdır.
-- 2. Model fiyatı panelden girilir: açık fiyat kapanır, yenisi o andan geçerli olur; satır değişmez ve silinmez (defter bağlı). Sıfır fiyat
--    kabul edilmez: maliyet sıfır çıkar ve bütçe hiçbir çağrıyı durdurmaz. İkinci onaylayıcı istenmez (tek yöneticiyle fiyat hiç
--    girilemezdi); `approved_by_admin_id` boş kalır.
-- 3. Defter, çağrının istem sürümünü de taşır; reddedilen çıktının nedeni `error_code`'a yazılır (uygulama verir). Metin yine saklanmaz.
-- 4. Anlatım devre kesicisi Valkey anahtarından veritabanına taşındı: önbellek boşalınca kendiliğinden kapanmaz (EXC-01) ve panelden
--    gerekçeyle, kayıtla kapatılır. `epoch` her kapatmada artar: kapatmadan önceki retler yeni dönemi açamaz.
-- 5. AI servisinin son durumu: api yarım dakikada bir sorar ve yazar. Panel süreci AI servisine bağlanmaz, imza anahtarını taşımaz (KEY-01).
-- 6. Panel defteri `actor_ref` olmadan, sayacı yalnız toplamlarla görür (API-02).

-- migrate:up
-- ---- 1. Bütçe ----
INSERT INTO platform.setting (key, value, description, reason) VALUES
  ('ai.budget',
   '{"user": {"parse": 30, "narrate": 20, "summary": 20, "costMicros": 100000},
     "guest": {"parse": 10, "narrate": 10, "summary": 10, "costMicros": 30000},
     "anonymousPoolMicros": 3000000, "globalDayMicros": 15000000, "globalMonthMicros": 300000000}',
   'Yapay zekâ bütçesi: kişi başı günlük çağrı ve maliyet, üye olmayanların ortak payı, günlük ve aylık toplam (mikro USD).',
   'Başlangıç değeri: koddaki sınırlar (42 §10, öneri).');
INSERT INTO platform.config_version (kind, key, version, value, reason, changed_by_admin_id, changed_at)
SELECT 'setting', key, version, value, reason, updated_by_admin_id, updated_at FROM platform.setting WHERE key = 'ai.budget';

-- ---- 2. Model fiyatı ----
ALTER TABLE assistant.model_price
  ADD COLUMN reason text,
  ADD CONSTRAINT model_price_reason_ck CHECK (reason IS NULL OR char_length(reason) BETWEEN 10 AND 500);

-- `p_replaces`: ekranda görülen açık fiyat (yoksa NULL); arada değiştiyse yazılmaz (BUS-02).
CREATE FUNCTION assistant.admin_add_price(p_session_id uuid, p_id uuid, p_provider text, p_model_id text, p_model_version text,
  p_input bigint, p_output bigint, p_cache_read bigint, p_cache_write bigint, p_region numeric, p_source_url text, p_verified_at timestamptz,
  p_replaces uuid, p_reason text, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_from_session(p_session_id, true);
  v_open assistant.model_price%ROWTYPE;
BEGIN
  IF least(p_input, p_output, coalesce(p_cache_read, 1), coalesce(p_cache_write, 1)) < 1 OR p_input IS NULL OR p_output IS NULL THEN
    RAISE EXCEPTION 'precondition:amount' USING ERRCODE = '22023';
  END IF;
  IF p_region IS NULL OR p_region NOT BETWEEN 0.5 AND 5 THEN
    RAISE EXCEPTION 'precondition:region' USING ERRCODE = '22023';
  END IF;
  IF p_verified_at IS NULL OR p_verified_at > now() OR p_verified_at < now() - interval '31 days' THEN
    RAISE EXCEPTION 'precondition:verified_at' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('assistant.model_price:' || p_model_id, 0));
  -- Rezervasyon fiyatı yalnız modele göre seçer (`ai_reserve`): bir modelin tek açık fiyatı olur, sağlayıcı değişse de eskisi kapanır.
  SELECT * INTO v_open FROM assistant.model_price WHERE model_id = p_model_id AND valid_to IS NULL ORDER BY valid_from DESC LIMIT 1 FOR UPDATE;
  IF v_open.id IS DISTINCT FROM p_replaces THEN
    RAISE EXCEPTION 'invalid-state:price_changed' USING ERRCODE = '55000';
  END IF;
  -- Aynı modelin iki dönemi üst üste binmez: eskisi bittiği an yenisi başlar.
  UPDATE assistant.model_price SET valid_to = clock_timestamp() WHERE model_id = p_model_id AND valid_to IS NULL;
  INSERT INTO assistant.model_price (id, provider, model_id, model_version, input_micros_per_mtok, output_micros_per_mtok, cache_read_micros_per_mtok,
    cache_write_micros_per_mtok, region_multiplier, source_url, verified_at, valid_from, created_by_admin_id, reason)
  VALUES (p_id, p_provider, p_model_id, p_model_version, p_input, p_output, p_cache_read, p_cache_write, p_region, p_source_url, p_verified_at,
    coalesce((SELECT valid_to FROM assistant.model_price WHERE id = v_open.id), now()), v_actor, p_reason);
  PERFORM identity.admin_audit(v_actor, 'assistant.model_price.create', 'ai_model_price', p_id, 'success', p_reason,
    CASE WHEN v_open.id IS NOT NULL THEN jsonb_build_object('priceId', v_open.id, 'inputMicros', v_open.input_micros_per_mtok,
      'outputMicros', v_open.output_micros_per_mtok) END,
    jsonb_build_object('provider', p_provider, 'model', p_model_id, 'inputMicros', p_input, 'outputMicros', p_output, 'sourceUrl', p_source_url),
    p_request_id, p_peer_ip);
END
$$;
REVOKE ALL ON FUNCTION assistant.admin_add_price(uuid, uuid, text, text, text, bigint, bigint, bigint, bigint, numeric, text, timestamptz, uuid,
  text, text, inet) FROM PUBLIC;

-- ---- 3. Defterde istem sürümü ----
ALTER TABLE assistant.ai_call_ledger
  ADD COLUMN prompt_version text,
  ADD CONSTRAINT ai_call_ledger_prompt_ck CHECK (prompt_version IS NULL OR prompt_version ~ '^[A-Za-z0-9._-]{1,60}$');

-- Kapanış, istem sürümüyle. On parametreli eski imza kalır (süpürme işi ve yayında olan sürüm onu çağırır) ve buna devreder.
CREATE FUNCTION assistant.ai_settle(
  p_id uuid, p_created_at timestamptz, p_status text, p_input integer, p_output integer, p_cache_read integer,
  p_cache_write integer, p_llm_calls integer, p_latency_ms integer, p_error_code text, p_prompt_version text)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  g     constant uuid := '00000000-0000-0000-0000-000000000000';
  pool  constant uuid := '00000000-0000-0000-0000-000000000001';
  l     assistant.ai_call_ledger;
  price assistant.model_price;
  cost  bigint;
  st    text;
BEGIN
  IF p_status NOT IN ('ok', 'error', 'rejected_output', 'timeout', 'unknown', 'released') THEN
    RAISE EXCEPTION 'ai_settle: geçersiz durum';
  END IF;
  -- `p_created_at` istemciden milisaniye hassasiyetle döner: bölüm budaması için dar aralık, eşleşme kimlikle.
  SELECT * INTO l FROM assistant.ai_call_ledger x
   WHERE x.created_at BETWEEN p_created_at - interval '1 second' AND p_created_at + interval '1 second'
     AND x.id = p_id AND x.status = 'reserved' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT * INTO STRICT price FROM assistant.model_price WHERE id = l.model_price_id;
  st := CASE p_status WHEN 'released' THEN 'error' ELSE p_status END;
  cost := CASE
    WHEN p_status = 'released' THEN 0
    WHEN p_status IN ('timeout', 'unknown') OR p_input IS NULL OR p_output IS NULL THEN l.reserved_cost_micros
    ELSE assistant.ai_cost(price, p_input, p_output, p_cache_read, p_cache_write)
  END;
  UPDATE assistant.ai_call_ledger x
     SET status = st, cost_micros = cost, settled_at = now(), input_tokens = p_input, output_tokens = p_output,
         cache_read_tokens = p_cache_read, cache_write_tokens = p_cache_write, llm_calls = p_llm_calls,
         latency_ms = p_latency_ms, error_code = p_error_code, prompt_version = p_prompt_version
   WHERE x.created_at = l.created_at AND x.id = l.id;
  UPDATE assistant.ai_budget_counter c
     SET reserved_micros = greatest(c.reserved_micros - l.reserved_cost_micros, 0),
         cost_micros = c.cost_micros + cost,
         updated_at = now()
   WHERE c.day = assistant.ai_day(l.created_at)
     AND c.actor_ref = ANY (CASE WHEN l.actor_kind = 'anonymous' THEN ARRAY[g, pool] ELSE ARRAY[g, l.actor_ref] END);
  RETURN cost;
END
$$;
REVOKE ALL ON FUNCTION assistant.ai_settle(uuid, timestamptz, text, integer, integer, integer, integer, integer, integer, text, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION assistant.ai_settle(
  p_id uuid, p_created_at timestamptz, p_status text, p_input integer, p_output integer, p_cache_read integer,
  p_cache_write integer, p_llm_calls integer, p_latency_ms integer, p_error_code text)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  RETURN assistant.ai_settle(p_id, p_created_at, p_status, p_input, p_output, p_cache_read, p_cache_write, p_llm_calls, p_latency_ms,
                             p_error_code, NULL::text);
END
$$;

-- ---- 4. Anlatım devre kesicisi ----
CREATE TABLE assistant.narration_breaker (
  id                 boolean     NOT NULL DEFAULT true,
  epoch              integer     NOT NULL DEFAULT 1,
  open               boolean     NOT NULL DEFAULT false,
  opened_at          timestamptz,
  sample_count       integer,
  rejected_count     integer,
  closed_at          timestamptz,
  closed_by_admin_id uuid        REFERENCES identity.admin_user (id),
  close_reason       text,
  CONSTRAINT narration_breaker_pk PRIMARY KEY (id),
  CONSTRAINT narration_breaker_single_ck CHECK (id),
  CONSTRAINT narration_breaker_epoch_ck CHECK (epoch >= 1),
  CONSTRAINT narration_breaker_open_ck CHECK (
    (NOT open OR (opened_at IS NOT NULL AND sample_count IS NOT NULL AND rejected_count IS NOT NULL))
    AND (sample_count IS NULL OR rejected_count BETWEEN 1 AND sample_count)),
  CONSTRAINT narration_breaker_closed_ck CHECK (
    (closed_at IS NULL) = (closed_by_admin_id IS NULL) AND (closed_at IS NULL) = (close_reason IS NULL)
    AND (close_reason IS NULL OR char_length(close_reason) BETWEEN 10 AND 500))
);
INSERT INTO assistant.narration_breaker DEFAULT VALUES;

-- api açar. Kapatılmış dönemin sayacı (eski `epoch`) yeni dönemi açamaz. Döner: bu çağrı mı açtı.
CREATE FUNCTION assistant.open_narration_breaker(p_epoch integer, p_samples integer, p_rejected integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE assistant.narration_breaker SET open = true, opened_at = now(), sample_count = p_samples, rejected_count = p_rejected
   WHERE epoch = p_epoch AND NOT open;
  RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION assistant.open_narration_breaker(integer, integer, integer) FROM PUBLIC;

-- Yönetici kapatır: yeniden doğrulama, gerekçe ve ekranda görülen dönem gerekir.
CREATE FUNCTION assistant.admin_close_breaker(p_session_id uuid, p_epoch integer, p_reason text, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_from_session(p_session_id, true);
  b assistant.narration_breaker%ROWTYPE;
BEGIN
  SELECT * INTO STRICT b FROM assistant.narration_breaker FOR UPDATE;
  IF b.epoch IS DISTINCT FROM p_epoch THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  IF NOT b.open THEN
    RAISE EXCEPTION 'invalid-state:breaker_closed' USING ERRCODE = '55000';
  END IF;
  UPDATE assistant.narration_breaker SET open = false, epoch = b.epoch + 1, closed_at = now(), closed_by_admin_id = v_actor, close_reason = p_reason;
  PERFORM identity.admin_audit(v_actor, 'assistant.narration_breaker.close', 'ai_breaker', NULL, 'success', p_reason,
    jsonb_build_object('epoch', b.epoch, 'openedAt', b.opened_at, 'samples', b.sample_count, 'rejected', b.rejected_count),
    jsonb_build_object('epoch', b.epoch + 1), p_request_id, p_peer_ip);
END
$$;
REVOKE ALL ON FUNCTION assistant.admin_close_breaker(uuid, integer, text, text, inet) FROM PUBLIC;

-- ---- 5. AI servisinin durumu ----
CREATE TABLE assistant.service_state (
  id               boolean     NOT NULL DEFAULT true,
  state            text        NOT NULL,
  error_code       text,
  configured_model text,
  report           jsonb,
  checked_at       timestamptz NOT NULL DEFAULT now(),
  last_ok_at       timestamptz,
  CONSTRAINT service_state_pk PRIMARY KEY (id),
  CONSTRAINT service_state_single_ck CHECK (id),
  CONSTRAINT service_state_state_ck CHECK (state IN ('ready', 'not_ready', 'unreachable', 'not_configured')),
  CONSTRAINT service_state_error_ck CHECK (error_code IS NULL OR error_code ~ '^[a-z0-9_]{1,60}$'),
  CONSTRAINT service_state_model_ck CHECK (configured_model IS NULL OR configured_model ~ '^[A-Za-z0-9._:/-]{1,100}$'),
  CONSTRAINT service_state_report_ck CHECK (report IS NULL OR (jsonb_typeof(report) = 'object' AND octet_length(report::text) <= 8192)),
  CONSTRAINT service_state_ok_ck CHECK ((report IS NULL) = (last_ok_at IS NULL))
);

-- Yanıt gelmediyse son bilinen rapor ve zamanı durur; ekran "son yanıt" zamanıyla gösterir.
CREATE FUNCTION assistant.record_service_state(p_state text, p_error text, p_model text, p_report jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO assistant.service_state AS s (state, error_code, configured_model, report, last_ok_at)
  VALUES (p_state, p_error, p_model, p_report, CASE WHEN p_report IS NOT NULL THEN now() END)
  ON CONFLICT (id) DO UPDATE SET state = excluded.state, error_code = excluded.error_code, configured_model = excluded.configured_model,
    report = coalesce(excluded.report, s.report), last_ok_at = coalesce(excluded.last_ok_at, s.last_ok_at), checked_at = now()
$$;
REVOKE ALL ON FUNCTION assistant.record_service_state(text, text, text, jsonb) FROM PUBLIC;

-- ---- 6. Panelin okuduğu görünümler ----
CREATE VIEW assistant.v_admin_ai_call AS
SELECT l.created_at, l.id, l.actor_kind, l.purpose, l.status, l.error_code AS code, p.provider, p.model_id, l.prompt_version, l.input_tokens,
       l.output_tokens, l.cache_read_tokens, l.cache_write_tokens, l.llm_calls, l.latency_ms, l.reserved_cost_micros, l.cost_micros, l.settled_at
  FROM assistant.ai_call_ledger l JOIN assistant.model_price p ON p.id = l.model_price_id;

-- Genel ve üye olmayanların ortak satırı; kişilerin satırı görünmez.
CREATE VIEW assistant.v_admin_ai_spend AS
SELECT c.day,
       coalesce(sum(c.cost_micros) FILTER (WHERE c.actor_ref = '00000000-0000-0000-0000-000000000000'), 0)::bigint AS cost_micros,
       coalesce(sum(c.reserved_micros) FILTER (WHERE c.actor_ref = '00000000-0000-0000-0000-000000000000'), 0)::bigint AS reserved_micros,
       coalesce(sum(c.cost_micros) FILTER (WHERE c.actor_ref = '00000000-0000-0000-0000-000000000001'), 0)::bigint AS pool_cost_micros,
       coalesce(sum(c.reserved_micros) FILTER (WHERE c.actor_ref = '00000000-0000-0000-0000-000000000001'), 0)::bigint AS pool_reserved_micros
  FROM assistant.ai_budget_counter c
 WHERE c.actor_ref IN ('00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000000001')
 GROUP BY c.day;

-- migrate:down
DROP VIEW assistant.v_admin_ai_spend;
DROP VIEW assistant.v_admin_ai_call;
DROP FUNCTION assistant.record_service_state(text, text, text, jsonb);
DROP TABLE assistant.service_state;
DROP FUNCTION assistant.admin_close_breaker(uuid, integer, text, text, inet);
DROP FUNCTION assistant.open_narration_breaker(integer, integer, integer);
DROP TABLE assistant.narration_breaker;
CREATE OR REPLACE FUNCTION assistant.ai_settle(
  p_id uuid, p_created_at timestamptz, p_status text, p_input integer, p_output integer, p_cache_read integer,
  p_cache_write integer, p_llm_calls integer, p_latency_ms integer, p_error_code text)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  g     constant uuid := '00000000-0000-0000-0000-000000000000';
  pool  constant uuid := '00000000-0000-0000-0000-000000000001';
  l     assistant.ai_call_ledger;
  price assistant.model_price;
  cost  bigint;
  st    text;
BEGIN
  IF p_status NOT IN ('ok', 'error', 'rejected_output', 'timeout', 'unknown', 'released') THEN
    RAISE EXCEPTION 'ai_settle: geçersiz durum';
  END IF;
  -- `p_created_at` istemciden milisaniye hassasiyetle döner: bölüm budaması için dar aralık, eşleşme kimlikle.
  SELECT * INTO l FROM assistant.ai_call_ledger x
   WHERE x.created_at BETWEEN p_created_at - interval '1 second' AND p_created_at + interval '1 second'
     AND x.id = p_id AND x.status = 'reserved' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT * INTO STRICT price FROM assistant.model_price WHERE id = l.model_price_id;
  st := CASE p_status WHEN 'released' THEN 'error' ELSE p_status END;
  cost := CASE
    WHEN p_status = 'released' THEN 0
    WHEN p_status IN ('timeout', 'unknown') OR p_input IS NULL OR p_output IS NULL THEN l.reserved_cost_micros
    ELSE assistant.ai_cost(price, p_input, p_output, p_cache_read, p_cache_write)
  END;
  UPDATE assistant.ai_call_ledger x
     SET status = st, cost_micros = cost, settled_at = now(), input_tokens = p_input, output_tokens = p_output,
         cache_read_tokens = p_cache_read, cache_write_tokens = p_cache_write, llm_calls = p_llm_calls,
         latency_ms = p_latency_ms, error_code = p_error_code
   WHERE x.created_at = l.created_at AND x.id = l.id;
  UPDATE assistant.ai_budget_counter c
     SET reserved_micros = greatest(c.reserved_micros - l.reserved_cost_micros, 0),
         cost_micros = c.cost_micros + cost,
         updated_at = now()
   WHERE c.day = assistant.ai_day(l.created_at)
     AND c.actor_ref = ANY (CASE WHEN l.actor_kind = 'anonymous' THEN ARRAY[g, pool] ELSE ARRAY[g, l.actor_ref] END);
  RETURN cost;
END
$$;
DROP FUNCTION assistant.ai_settle(uuid, timestamptz, text, integer, integer, integer, integer, integer, integer, text, text);
ALTER TABLE assistant.ai_call_ledger DROP COLUMN prompt_version;
DROP FUNCTION assistant.admin_add_price(uuid, uuid, text, text, text, bigint, bigint, bigint, bigint, numeric, text, timestamptz, uuid, text, text, inet);
ALTER TABLE assistant.model_price DROP COLUMN reason;
ALTER TABLE platform.config_version DISABLE TRIGGER config_version_immutable;
DELETE FROM platform.config_version WHERE key = 'ai.budget';
ALTER TABLE platform.config_version ENABLE TRIGGER config_version_immutable;
DELETE FROM platform.setting WHERE key = 'ai.budget';

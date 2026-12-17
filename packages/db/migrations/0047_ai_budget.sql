-- migrate:up
-- AI bütçe defteri (AI-03; 30-prd AI-03 AC3–AC4; 42 §10; 41 §3.9; AI-03, RES-01, BUS-02, EXC-01, LOG-02).
-- - Fiyat tablosu (`model_price`): milyon token başına mikro-USD. Seed'de satır yok; fiyat resmî sayfadan
--   `source_url` ve `verified_at` ile girilir. Geçerli fiyat satırı yoksa çağrı başlamaz.
-- - Defter (`ai_call_ledger`): her ai isteği için bir satır; çağrıdan önce `reserved` (azami maliyet), dönünce
--   gerçek kullanım ve maliyetle kapanır. Süre dolarsa ya da sonuç bilinmezse rezervasyon tutarı maliyet sayılır.
--   Bütçe doluysa satır doğrudan `budget_denied` (maliyet 0) olarak yazılır. Girdi ve çıktı metni saklanmaz.
-- - Sayaç (`ai_budget_counter`): gün (Europe/Istanbul) × aktör. Global satır, anonim havuz ve eval sabit
--   kimliklerle. Kontrol ve rezervasyon tek fonksiyonda, satır kilidiyle atomik (paralel istek sınırı aşamaz).
-- - Uygulama rolleri tablolara doğrudan yazamaz: api yalnız `ai_reserve` ve `ai_settle`, worker yalnız
--   `ai_sweep_reserved` çağırır (SECURITY DEFINER, migrator sahipli).
-- - Hesap silmede defter ve sayaç değişmez: aktör kimliği (`app_user.ai_actor_ref`) kullanıcı satırıyla gider,
--   global sayaç kalır (DVT-19).
-- - 41 §3.9'dan sapmalar: fiyat dönemi çakışması `btree_gist` yerine açık uçlu satır tekliğiyle ve fonksiyonun
--   en yeni geçerli satırı seçmesiyle önlenir (uzantı kurulu değil); uzun bağlam fiyat sütunları yok (istek girdileri
--   eşik altında); sayaçta amaç başına çağrı sütunları var (42 §10 tablosundaki amaç başına günlük sınır için).
CREATE SCHEMA assistant AUTHORIZATION migrator;

CREATE TABLE assistant.model_price (
  id                           uuid         NOT NULL DEFAULT uuidv7(),
  provider                     text         NOT NULL,
  model_id                     text         NOT NULL,
  model_version                text,
  currency                     text         NOT NULL DEFAULT 'USD',
  input_micros_per_mtok        bigint       NOT NULL,
  output_micros_per_mtok       bigint       NOT NULL,
  cache_read_micros_per_mtok   bigint,
  cache_write_micros_per_mtok  bigint,
  region_multiplier            numeric(5,3) NOT NULL DEFAULT 1.000,
  source_url                   text         NOT NULL,
  verified_at                  timestamptz  NOT NULL,
  valid_from                   timestamptz  NOT NULL,
  valid_to                     timestamptz,
  created_by_admin_id          uuid         REFERENCES identity.admin_user (id),
  approved_by_admin_id         uuid         REFERENCES identity.admin_user (id),
  created_at                   timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT model_price_pk PRIMARY KEY (id),
  CONSTRAINT model_price_provider_ck CHECK (provider ~ '^[a-z0-9_-]{2,40}$'),
  CONSTRAINT model_price_model_ck CHECK (model_id ~ '^[A-Za-z0-9._:/-]{1,100}$'),
  CONSTRAINT model_price_version_ck CHECK (model_version IS NULL OR char_length(model_version) <= 40),
  CONSTRAINT model_price_currency_ck CHECK (currency = 'USD'),
  CONSTRAINT model_price_amounts_ck CHECK (
    input_micros_per_mtok >= 0 AND output_micros_per_mtok >= 0
    AND coalesce(cache_read_micros_per_mtok, 0) >= 0 AND coalesce(cache_write_micros_per_mtok, 0) >= 0),
  CONSTRAINT model_price_region_ck CHECK (region_multiplier > 0),
  CONSTRAINT model_price_source_ck CHECK (source_url ~ '^https://' AND char_length(source_url) <= 500),
  CONSTRAINT model_price_period_ck CHECK (valid_to IS NULL OR valid_to > valid_from),
  CONSTRAINT model_price_four_eyes_ck CHECK (approved_by_admin_id IS NULL OR approved_by_admin_id <> created_by_admin_id)
);
-- Aynı model için tek açık uçlu dönem; kapalı dönemler değişmez (satır silinmez, defter bağlı).
CREATE UNIQUE INDEX model_price_open_uq ON assistant.model_price (provider, model_id) WHERE valid_to IS NULL;
CREATE INDEX model_price_lookup_idx ON assistant.model_price (model_id, valid_from DESC);

CREATE TABLE assistant.ai_call_ledger (
  created_at            timestamptz NOT NULL DEFAULT now(),
  id                    uuid        NOT NULL,
  actor_ref             uuid        NOT NULL,
  actor_kind            text        NOT NULL,
  purpose               text        NOT NULL,
  model_price_id        uuid        NOT NULL REFERENCES assistant.model_price (id),
  status                text        NOT NULL DEFAULT 'reserved',
  reserved_cost_micros  bigint      NOT NULL,
  input_tokens          integer,
  output_tokens         integer,
  cache_read_tokens     integer,
  cache_write_tokens    integer,
  llm_calls             integer,
  cost_micros           bigint,
  settled_at            timestamptz,
  latency_ms            integer,
  error_code            text,
  CONSTRAINT ai_call_ledger_pk PRIMARY KEY (created_at, id),
  CONSTRAINT ai_call_ledger_actor_kind_ck CHECK (actor_kind IN ('user', 'guest', 'anonymous', 'system', 'eval')),
  CONSTRAINT ai_call_ledger_purpose_ck CHECK (purpose IN ('parse', 'narrate', 'summary')),
  CONSTRAINT ai_call_ledger_status_ck CHECK (
    status IN ('reserved', 'ok', 'error', 'timeout', 'rejected_output', 'budget_denied', 'unknown')),
  CONSTRAINT ai_call_ledger_reserved_ck CHECK (reserved_cost_micros >= 0 AND (status <> 'budget_denied' OR reserved_cost_micros = 0)),
  CONSTRAINT ai_call_ledger_tokens_ck CHECK (
    coalesce(input_tokens, 0) >= 0 AND coalesce(output_tokens, 0) >= 0 AND coalesce(cache_read_tokens, 0) >= 0
    AND coalesce(cache_write_tokens, 0) >= 0 AND coalesce(llm_calls, 0) >= 0),
  CONSTRAINT ai_call_ledger_cost_ck CHECK ((status = 'reserved') = (cost_micros IS NULL) AND coalesce(cost_micros, 0) >= 0),
  CONSTRAINT ai_call_ledger_settled_ck CHECK ((status = 'reserved') = (settled_at IS NULL)),
  CONSTRAINT ai_call_ledger_error_ck CHECK (error_code IS NULL OR error_code ~ '^[a-z0-9_]{1,60}$')
) PARTITION BY RANGE (created_at);
CREATE INDEX ai_call_ledger_actor_idx ON assistant.ai_call_ledger (actor_ref, created_at);
CREATE INDEX ai_call_ledger_open_idx ON assistant.ai_call_ledger (created_at) WHERE status = 'reserved';

CREATE TABLE assistant.ai_budget_counter (
  day              date        NOT NULL,
  actor_ref        uuid        NOT NULL,
  calls            integer     NOT NULL DEFAULT 0,
  parse_calls      integer     NOT NULL DEFAULT 0,
  narrate_calls    integer     NOT NULL DEFAULT 0,
  summary_calls    integer     NOT NULL DEFAULT 0,
  cost_micros      bigint      NOT NULL DEFAULT 0,
  reserved_micros  bigint      NOT NULL DEFAULT 0,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_budget_counter_pk PRIMARY KEY (day, actor_ref),
  CONSTRAINT ai_budget_counter_nonneg_ck CHECK (
    calls >= 0 AND parse_calls >= 0 AND narrate_calls >= 0 AND summary_calls >= 0
    AND cost_micros >= 0 AND reserved_micros >= 0)
);

-- Aylık global harcama (gerçekleşen + açık rezervasyon), günlük global satırların toplamı.
CREATE VIEW assistant.v_budget_month AS
SELECT date_trunc('month', day)::date AS month, sum(cost_micros) AS cost_micros, sum(reserved_micros) AS reserved_micros
FROM assistant.ai_budget_counter
WHERE actor_ref = '00000000-0000-0000-0000-000000000000'
GROUP BY 1;

-- Sabit kimlikler: global …0000, anonim havuz …0001, eval …0002 (41 §3.9).
CREATE FUNCTION assistant.ai_day(p timestamptz) RETURNS date
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT (p AT TIME ZONE 'Europe/Istanbul')::date
$$;

-- Maliyet: bileşen başına yukarı yuvarlama, sonra bölge çarpanı (42 §10 formülü).
CREATE FUNCTION assistant.ai_cost(p_price assistant.model_price, p_in bigint, p_out bigint, p_read bigint, p_write bigint)
RETURNS bigint
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT ceil((
      ceil(coalesce(p_in, 0)::numeric * p_price.input_micros_per_mtok / 1000000)
    + ceil(coalesce(p_out, 0)::numeric * p_price.output_micros_per_mtok / 1000000)
    + ceil(coalesce(p_read, 0)::numeric * coalesce(p_price.cache_read_micros_per_mtok, p_price.input_micros_per_mtok) / 1000000)
    + ceil(coalesce(p_write, 0)::numeric * coalesce(p_price.cache_write_micros_per_mtok, p_price.input_micros_per_mtok) / 1000000)
  ) * p_price.region_multiplier)::bigint
$$;

-- Rezervasyon (42 §10 defter akışı). Sonuç: `reserved` (satır açıldı), `denied` (bütçe dolu; `budget_denied` satırı
-- yazıldı) ya da `price_missing` (geçerli fiyat yok; satır yazılmaz, çağrı başlamaz). Sınırlar çağırandan gelir;
-- NULL sınır o boyutta denetim yok demektir. Kilit sırası sabit (aktör kimliğine göre artan): kilitlenme olmaz.
CREATE FUNCTION assistant.ai_reserve(
  p_id uuid, p_actor_ref uuid, p_actor_kind text, p_purpose text, p_model_id text,
  p_max_calls integer, p_max_input_tokens integer, p_max_output_tokens integer,
  p_actor_calls integer, p_actor_cost bigint, p_pool_cost bigint, p_global_cost bigint, p_month_cost bigint)
RETURNS TABLE (status text, created_at timestamptz, reserved_cost_micros bigint, denied_by text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  g        constant uuid := '00000000-0000-0000-0000-000000000000';
  pool     constant uuid := '00000000-0000-0000-0000-000000000001';
  price    assistant.model_price;
  r        bigint;
  d        date := assistant.ai_day(now());
  refs     uuid[];
  row_     assistant.ai_budget_counter;
  denied   text := NULL;
  month_   bigint;
BEGIN
  IF p_actor_kind NOT IN ('user', 'guest', 'anonymous', 'system', 'eval') OR p_purpose NOT IN ('parse', 'narrate', 'summary')
     OR p_max_calls NOT BETWEEN 1 AND 10 OR p_max_input_tokens NOT BETWEEN 1 AND 200000
     OR p_max_output_tokens NOT BETWEEN 1 AND 8000 OR p_actor_ref IN (g, pool) THEN
    RAISE EXCEPTION 'ai_reserve: geçersiz argüman';
  END IF;
  SELECT * INTO price FROM assistant.model_price mp
   WHERE mp.model_id = p_model_id AND mp.valid_from <= now() AND (mp.valid_to IS NULL OR mp.valid_to > now())
   ORDER BY mp.valid_from DESC LIMIT 1;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'price_missing'::text, NULL::timestamptz, 0::bigint, NULL::text;
    RETURN;
  END IF;
  r := p_max_calls * assistant.ai_cost(price, p_max_input_tokens, p_max_output_tokens, 0, 0);

  -- Anonim aktörün kimliği istek başınadır: kişi başı sınır hız sınırından gelir, maliyet havuz satırında.
  refs := CASE WHEN p_actor_kind = 'anonymous' THEN ARRAY[g, pool] ELSE ARRAY[g, p_actor_ref] END;
  INSERT INTO assistant.ai_budget_counter (day, actor_ref) SELECT d, x FROM unnest(refs) AS x ON CONFLICT DO NOTHING;
  FOR row_ IN SELECT * FROM assistant.ai_budget_counter c WHERE c.day = d AND c.actor_ref = ANY (refs) ORDER BY c.actor_ref FOR UPDATE LOOP
    IF row_.actor_ref = g THEN
      IF p_global_cost IS NOT NULL AND row_.cost_micros + row_.reserved_micros + r > p_global_cost THEN denied := coalesce(denied, 'global'); END IF;
    ELSIF row_.actor_ref = pool THEN
      IF p_pool_cost IS NOT NULL AND row_.cost_micros + row_.reserved_micros + r > p_pool_cost THEN denied := coalesce(denied, 'pool'); END IF;
    ELSE
      IF p_actor_cost IS NOT NULL AND row_.cost_micros + row_.reserved_micros + r > p_actor_cost THEN denied := coalesce(denied, 'actor_cost'); END IF;
      IF p_actor_calls IS NOT NULL AND (CASE p_purpose WHEN 'parse' THEN row_.parse_calls WHEN 'narrate' THEN row_.narrate_calls
                                        ELSE row_.summary_calls END) >= p_actor_calls THEN
        denied := coalesce(denied, 'actor_calls');
      END IF;
    END IF;
  END LOOP;
  IF denied IS NULL AND p_month_cost IS NOT NULL THEN
    SELECT coalesce(sum(c.cost_micros + c.reserved_micros), 0) INTO month_ FROM assistant.ai_budget_counter c
     WHERE c.actor_ref = g AND c.day >= date_trunc('month', d)::date AND c.day <= d;
    IF month_ + r > p_month_cost THEN denied := 'month'; END IF;
  END IF;

  IF denied IS NOT NULL THEN
    INSERT INTO assistant.ai_call_ledger (id, actor_ref, actor_kind, purpose, model_price_id, status, reserved_cost_micros,
                                          cost_micros, settled_at, error_code)
    VALUES (p_id, p_actor_ref, p_actor_kind, p_purpose, price.id, 'budget_denied', 0, 0, now(), 'budget_' || denied)
    RETURNING ai_call_ledger.created_at INTO STRICT created_at;
    RETURN QUERY SELECT 'denied'::text, created_at, 0::bigint, denied;
    RETURN;
  END IF;

  UPDATE assistant.ai_budget_counter c
     SET calls = c.calls + 1,
         parse_calls = c.parse_calls + (p_purpose = 'parse')::int,
         narrate_calls = c.narrate_calls + (p_purpose = 'narrate')::int,
         summary_calls = c.summary_calls + (p_purpose = 'summary')::int,
         reserved_micros = c.reserved_micros + r,
         updated_at = now()
   WHERE c.day = d AND c.actor_ref = ANY (refs);
  INSERT INTO assistant.ai_call_ledger (id, actor_ref, actor_kind, purpose, model_price_id, reserved_cost_micros)
  VALUES (p_id, p_actor_ref, p_actor_kind, p_purpose, price.id, r)
  RETURNING ai_call_ledger.created_at INTO STRICT created_at;
  RETURN QUERY SELECT 'reserved'::text, created_at, r, NULL::text;
END
$$;

-- Kapanış. `p_status`: ok | error | rejected_output | timeout | unknown | released. `released`: istek ai'a hiç
-- ulaşmadı (maliyet 0, durum `error`). `timeout` ve `unknown`'da ve kullanım bilinmiyorsa maliyet rezervasyon
-- tutarıdır (ihtiyatlı). Satır zaten kapandıysa (süpürme) NULL döner, sayaç değişmez. Sonuç: yazılan maliyet.
CREATE FUNCTION assistant.ai_settle(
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

-- Yarım kalan rezervasyonlar (api çöktü ya da kapanış yazılamadı): `p_older_than`'dan eski `reserved` satırlar
-- `unknown` olur, rezervasyon tutarı maliyet sayılır (42 §10). Sonuç: kapatılan satır sayısı.
CREATE FUNCTION assistant.ai_sweep_reserved(p_older_than interval) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  l assistant.ai_call_ledger;
  n integer := 0;
BEGIN
  IF p_older_than < interval '1 minute' THEN
    RAISE EXCEPTION 'ai_sweep_reserved: süre en az 1 dakika';
  END IF;
  FOR l IN SELECT * FROM assistant.ai_call_ledger x
            WHERE x.status = 'reserved' AND x.created_at < now() - p_older_than
            ORDER BY x.created_at LIMIT 1000 LOOP
    IF assistant.ai_settle(l.id, l.created_at, 'unknown', NULL, NULL, NULL, NULL, NULL, NULL, 'swept') IS NOT NULL THEN
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END
$$;

REVOKE ALL ON FUNCTION assistant.ai_day(timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION assistant.ai_cost(assistant.model_price, bigint, bigint, bigint, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION assistant.ai_reserve(uuid, uuid, text, text, text, integer, integer, integer, integer, bigint, bigint, bigint, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION assistant.ai_settle(uuid, timestamptz, text, integer, integer, integer, integer, integer, integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION assistant.ai_sweep_reserved(interval) FROM PUBLIC;

-- Bölüm bakımı defteri de kapsar (41 VM-11, §16.2 izinli tablo listesi).
CREATE OR REPLACE FUNCTION platform.ensure_monthly_partitions(months_ahead integer DEFAULT 3) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  parent  text;
  nsp     text;
  rel     text;
  lo      timestamptz;
  created integer := 0;
  part    text;
BEGIN
  IF months_ahead IS NULL OR months_ahead < 0 OR months_ahead > 12 THEN
    RAISE EXCEPTION 'months_ahead 0 ile 12 arasında olmalı';
  END IF;
  FOREACH parent IN ARRAY ARRAY['platform.audit_log', 'platform.security_event', 'outbound.outbound_click',
                                'assistant.ai_call_ledger'] LOOP
    nsp := split_part(parent, '.', 1);
    rel := split_part(parent, '.', 2);
    FOR i IN 0..months_ahead LOOP
      lo := date_trunc('month', now(), 'UTC') + make_interval(months => i);
      part := format('%s_%s', rel, to_char(lo AT TIME ZONE 'UTC', 'YYYY_MM'));
      IF to_regclass(format('%I.%I', nsp, part)) IS NULL THEN
        EXECUTE format(
          'CREATE TABLE %I.%I PARTITION OF %I.%I FOR VALUES FROM (%L) TO (%L)',
          nsp, part, nsp, rel, lo, lo + interval '1 month');
        IF nsp = 'platform' THEN
          -- Satır tetikleyicileri bölüme kopyalanır, TRUNCATE tetikleyicisi kopyalanmaz.
          EXECUTE format(
            'CREATE TRIGGER %I BEFORE TRUNCATE ON platform.%I FOR EACH STATEMENT EXECUTE FUNCTION platform.reject_change()',
            part || '_no_truncate', part);
        END IF;
        created := created + 1;
      END IF;
    END LOOP;
  END LOOP;
  RETURN created;
END
$$;
REVOKE ALL ON FUNCTION platform.ensure_monthly_partitions(integer) FROM PUBLIC;

SELECT platform.ensure_monthly_partitions(3);

-- migrate:down
CREATE OR REPLACE FUNCTION platform.ensure_monthly_partitions(months_ahead integer DEFAULT 3) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  parent  text;
  nsp     text;
  rel     text;
  lo      timestamptz;
  created integer := 0;
  part    text;
BEGIN
  IF months_ahead IS NULL OR months_ahead < 0 OR months_ahead > 12 THEN
    RAISE EXCEPTION 'months_ahead 0 ile 12 arasında olmalı';
  END IF;
  FOREACH parent IN ARRAY ARRAY['platform.audit_log', 'platform.security_event', 'outbound.outbound_click'] LOOP
    nsp := split_part(parent, '.', 1);
    rel := split_part(parent, '.', 2);
    FOR i IN 0..months_ahead LOOP
      lo := date_trunc('month', now(), 'UTC') + make_interval(months => i);
      part := format('%s_%s', rel, to_char(lo AT TIME ZONE 'UTC', 'YYYY_MM'));
      IF to_regclass(format('%I.%I', nsp, part)) IS NULL THEN
        EXECUTE format(
          'CREATE TABLE %I.%I PARTITION OF %I.%I FOR VALUES FROM (%L) TO (%L)',
          nsp, part, nsp, rel, lo, lo + interval '1 month');
        IF nsp = 'platform' THEN
          EXECUTE format(
            'CREATE TRIGGER %I BEFORE TRUNCATE ON platform.%I FOR EACH STATEMENT EXECUTE FUNCTION platform.reject_change()',
            part || '_no_truncate', part);
        END IF;
        created := created + 1;
      END IF;
    END LOOP;
  END LOOP;
  RETURN created;
END
$$;
REVOKE ALL ON FUNCTION platform.ensure_monthly_partitions(integer) FROM PUBLIC;
DROP SCHEMA assistant CASCADE;

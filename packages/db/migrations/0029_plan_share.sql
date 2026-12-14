-- migrate:up
-- Plan paylaşım linki (PLC-06 AC1; 41 §3.5 `radar.plan_share`; 43-openapi createPlanShare, getSharedPlan).
-- - Paylaşım, aramanın planının salt okunur kopyasıdır. Kayıt paylaşanın kimliğini ve çıkış noktasını tutmaz.
--   Arayana göre hesaplanan alanlar da kopyaya girmez: sıra, puan ve dökümü, nedenler, yol süresi, grup uyumu ve
--   varış/dönüş saati (yol süresinden türer). Bu kural CHECK ile de denetlenir.
-- - Link değeri 256 bit rastgele token'dır; yalnız SHA-256'sı saklanır (41 §13.1). Okuma yalnız token hash'iyle,
--   dar bir SECURITY DEFINER fonksiyondan; api tabloyu okuyamaz.
-- - Ekleme iki bariyerle: kaynak plan aktörün görebildiği bir aramada olmalı (satır politikası, plan okuma
--   politikası üzerinden); arama süresi geçmemiş, tesis ve bölge kaynak planla aynı olmalı (tetikleyici).
-- - Sınır (RES-01): aynı plandan en çok 10 geçerli paylaşım; eşzamanlı eklemede de (kaynak plan satırı kilitlenir).
--   `plan_id` yalnız bu sınır için tutulur, yanıtta yer almaz; arama silinince (30 gün) arayana bağ kalmaz.
-- - Süre 30 gün (43-openapi), oluşturma anıyla birlikte veritabanında kurulur; api bu sütunlara yazamaz.

CREATE TABLE radar.plan_share (
  id          uuid        NOT NULL DEFAULT uuidv7(),
  token_hash  bytea       NOT NULL,
  plan_id     uuid        NOT NULL, -- kaynak plan; FK yok: arama silinince paylaşım kendi süresince kalır
  place_id    uuid        NOT NULL,
  region_id   uuid        NOT NULL,
  plan        jsonb       NOT NULL,
  -- WhatsApp hazır mesajı (PLC-03 AC2): giriş günü, gece, kişi, evcil hayvan. Ad, telefon, e-posta yok.
  check_in    date,
  nights      smallint,
  guests      smallint    NOT NULL,
  pets        boolean     NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL DEFAULT now() + interval '30 days',
  CONSTRAINT plan_share_pk PRIMARY KEY (id),
  CONSTRAINT plan_share_token_hash_uq UNIQUE (token_hash),
  CONSTRAINT plan_share_token_hash_ck CHECK (octet_length(token_hash) = 32),
  -- Kopyada arayana göre hesaplanan alan yok; varış ve dönüş öğesi saatsizdir.
  CONSTRAINT plan_share_plan_ck CHECK (
    jsonb_typeof(plan) = 'object'
    AND plan ?& ARRAY['region', 'timeline', 'weather', 'cost', 'warnings']
    AND NOT (plan ?| ARRAY['id', 'rank', 'score', 'scoreBreakdown', 'reasons', 'travel', 'memberFit', 'outboundLinks',
                          'origin', 'query'])
    AND NOT jsonb_path_exists(plan, '$.timeline[*] ? ((@.kind == "arrival" || @.kind == "departure") && exists(@.time))')
  ),
  CONSTRAINT plan_share_prefill_ck CHECK ((check_in IS NULL) = (nights IS NULL)
                                          AND (nights IS NULL OR nights BETWEEN 1 AND 60)
                                          AND guests BETWEEN 1 AND 50),
  CONSTRAINT plan_share_expiry_ck CHECK (expires_at = created_at + interval '30 days')
);
CREATE INDEX plan_share_plan_ix ON radar.plan_share (plan_id, expires_at);
CREATE INDEX plan_share_expires_ix ON radar.plan_share (expires_at);

CREATE FUNCTION radar.enforce_plan_share() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  src record;
  active integer;
BEGIN
  SELECT p.place_id, p.region_id INTO src
    FROM radar.plan_suggestion p
    JOIN radar.radar_search s ON s.id = p.search_id
   WHERE p.id = NEW.plan_id AND s.expires_at > now()
     FOR NO KEY UPDATE OF p;
  IF NOT FOUND OR src.place_id <> NEW.place_id OR src.region_id <> NEW.region_id THEN
    RAISE EXCEPTION 'plan share must copy a live plan' USING ERRCODE = '23514', CONSTRAINT = 'plan_share_source_ck';
  END IF;
  SELECT count(*) INTO active FROM radar.plan_share WHERE plan_id = NEW.plan_id AND expires_at > now();
  IF active >= 10 THEN
    RAISE EXCEPTION 'plan share limit reached' USING ERRCODE = '23514', CONSTRAINT = 'plan_share_limit_ck';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION radar.enforce_plan_share() FROM PUBLIC;
CREATE TRIGGER plan_share_enforce BEFORE INSERT ON radar.plan_share
  FOR EACH ROW EXECUTE FUNCTION radar.enforce_plan_share();

ALTER TABLE radar.plan_share ENABLE ROW LEVEL SECURITY;
-- Kaynak plan aktörün okuyabildiği bir aramada olmalı (plan okuma politikası arama görünürlüğünü izler).
CREATE POLICY plan_share_create ON radar.plan_share FOR INSERT TO app_api
  WITH CHECK (EXISTS (SELECT 1 FROM radar.plan_suggestion p WHERE p.id = plan_share.plan_id));

-- Kimliksiz okuma: yalnız geçerli paylaşım, yalnız kopyanın alanları.
CREATE FUNCTION radar.shared_plan(p_token_hash bytea)
RETURNS TABLE (plan jsonb, place_id uuid, check_in date, nights smallint, guests smallint, pets boolean,
               created_at timestamptz, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT s.plan, s.place_id, s.check_in, s.nights, s.guests, s.pets, s.created_at, s.expires_at
    FROM radar.plan_share s
   WHERE s.token_hash = p_token_hash AND s.expires_at > now();
$$;
REVOKE ALL ON FUNCTION radar.shared_plan(bytea) FROM PUBLIC;

-- Saklama (41 §15): süresi geçen paylaşımlar gruplar hâlinde silinir; worker yalnız bu fonksiyonu çağırır.
CREATE FUNCTION radar.purge_expired_shares(batch_size integer DEFAULT 1000) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  removed integer;
BEGIN
  IF batch_size IS NULL OR batch_size < 1 OR batch_size > 5000 THEN
    RAISE EXCEPTION 'batch_size must be between 1 and 5000' USING ERRCODE = '22023';
  END IF;
  DELETE FROM radar.plan_share s
   WHERE s.id IN (SELECT x.id FROM radar.plan_share x
                   WHERE x.expires_at < now()
                   ORDER BY x.expires_at
                   LIMIT batch_size
                   FOR UPDATE SKIP LOCKED);
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END
$$;
REVOKE ALL ON FUNCTION radar.purge_expired_shares(integer) FROM PUBLIC;

-- migrate:down
DROP FUNCTION radar.purge_expired_shares(integer);
DROP FUNCTION radar.shared_plan(bytea);
DROP TABLE radar.plan_share;
DROP FUNCTION radar.enforce_plan_share();

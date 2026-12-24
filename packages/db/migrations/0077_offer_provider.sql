-- migrate:up
-- Sağlayıcı katmanı (ADM-18; G-115, G-24; A-23; Karar 37): dış fiyat ve ürün sağlayıcıları tek düzende. İlk sağlayıcı Viator.
-- Kontroller: KEY-01, EXT-01, EXT-02, RES-01, AZ-01, AZ-05, BUS-01, BUS-05, LOG-01, DAT-01, DAT-05.
--
-- 1. Sağlayıcıya yalnız worker çıkar. Panel isteğini `provider_request` satırı olarak yazar, sonucu aynı satırdan okur.
--    `app_api` bu tabloların hiçbirini göremez: radar, plan, katalog ve yapay zekâ sağlayıcı verisine ulaşamaz (İL-11).
-- 2. Anahtar zarf içinde durur (KEK `INTEGRATION_SECRET_KEK`, AAD `outbound.provider|<kod>|<secret_id>`). `app_admin` zarfı da
--    okuyamaz: yalnız yazar, var mı ve son dört karakteri ne onu görür.
-- 3. Sağlayıcının fiyatı ve metni kısa ömürlüdür: `keep_minutes` (Viator en çok 60) dolunca okunmaz, `provider-sync` siler.
--    Kalıcı olan yalnız eşlemedir: ürün kodu, sağlayıcının verdiği adres ve editörün yazdığı ad.
-- 4. Sağlayıcı ürününün bağlantısı sıradan bir affiliate bağlantısıdır (0075 kuralları geçerli). Adresi sağlayıcı verir ve
--    değiştirilemez: takip bilgisi içindedir, ayrıca partner parametresi eklenmez. Satıştan kalkan ürünün bağlantısı sitede gizlenir.
-- 5. Satış bildirimi kişi bilgisi taşımaz: rezervasyon numarası saklanmaz, yalnız olay, ürün, gezi günü ve hangi tesisten geldiği.

CREATE TABLE outbound.provider (
  code               text        NOT NULL,
  name               text        NOT NULL,
  terms_url          text        NOT NULL,
  partner_id         uuid        REFERENCES outbound.affiliate_partner (id) ON DELETE SET NULL,
  enabled            boolean     NOT NULL DEFAULT false,
  environment        text        NOT NULL DEFAULT 'production',
  daily_limit        integer     NOT NULL DEFAULT 500,
  -- Hak kaydı: şartlar okunmadan sağlayıcı açılmaz.
  keep_minutes       integer     NOT NULL DEFAULT 60,
  comparison         text        NOT NULL DEFAULT 'unknown',
  ai_use             text        NOT NULL DEFAULT 'unknown',
  rights_note        text,
  rights_reviewed_at timestamptz,
  rights_reviewed_by uuid        REFERENCES identity.admin_user (id),
  secret_id          uuid,
  secret_ciphertext  bytea,
  secret_wrapped_dek bytea,
  secret_key_version integer,
  secret_hint        text,
  version            integer     NOT NULL DEFAULT 1,
  updated_by         uuid        REFERENCES identity.admin_user (id),
  updated_at         timestamptz,
  -- Worker'ın yazdığı durum.
  blocked_until      timestamptz,
  last_ok_at         timestamptz,
  last_error_at      timestamptz,
  last_error_code    text,
  destinations_at    timestamptz,
  bookings_at        timestamptz,
  CONSTRAINT provider_pk PRIMARY KEY (code),
  CONSTRAINT provider_code_ck CHECK (code IN ('viator')),
  CONSTRAINT provider_environment_ck CHECK (environment IN ('sandbox', 'production')),
  CONSTRAINT provider_limit_ck CHECK (daily_limit BETWEEN 10 AND 5000),
  CONSTRAINT provider_keep_ck CHECK (keep_minutes BETWEEN 5 AND 60),
  CONSTRAINT provider_rights_ck CHECK (comparison IN ('allowed', 'forbidden', 'unknown') AND ai_use IN ('allowed', 'forbidden', 'unknown')),
  CONSTRAINT provider_note_ck CHECK (rights_note IS NULL OR char_length(rights_note) BETWEEN 1 AND 1000),
  CONSTRAINT provider_reviewed_ck CHECK ((rights_reviewed_at IS NULL) = (rights_reviewed_by IS NULL)),
  CONSTRAINT provider_secret_ck CHECK (num_nonnulls(secret_id, secret_ciphertext, secret_wrapped_dek, secret_key_version) IN (0, 4)),
  CONSTRAINT provider_secret_size_ck CHECK (octet_length(secret_ciphertext) <= 1024 AND octet_length(secret_wrapped_dek) <= 256),
  CONSTRAINT provider_hint_ck CHECK (secret_hint IS NULL OR (secret_id IS NOT NULL AND char_length(secret_hint) <= 4)),
  CONSTRAINT provider_enabled_ck CHECK (NOT enabled OR (secret_id IS NOT NULL AND partner_id IS NOT NULL AND rights_reviewed_at IS NOT NULL)),
  CONSTRAINT provider_error_ck CHECK ((last_error_at IS NULL) = (last_error_code IS NULL) AND (last_error_code IS NULL OR last_error_code ~ '^[a-z_]{2,30}$')),
  CONSTRAINT provider_version_ck CHECK (version >= 1)
);
INSERT INTO outbound.provider (code, name, terms_url) VALUES
  ('viator', 'Viator', 'https://partnerresources.viator.com/travel-commerce/technical-guide/');

-- Sağlayıcının yer listesinden yalnız Türkiye (haftalık yenilenir). `root`: bütün ülke.
CREATE TABLE outbound.provider_destination (
  provider     text        NOT NULL REFERENCES outbound.provider (code),
  ref          text        NOT NULL,
  name         text        NOT NULL,
  kind         text        NOT NULL,
  parent_ref   text,
  root         boolean     NOT NULL DEFAULT false,
  refreshed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT provider_destination_pk PRIMARY KEY (provider, ref),
  CONSTRAINT provider_destination_ref_ck CHECK (ref ~ '^[0-9]{1,12}$' AND (parent_ref IS NULL OR parent_ref ~ '^[0-9]{1,12}$')),
  CONSTRAINT provider_destination_text_ck CHECK (char_length(name) BETWEEN 1 AND 120 AND kind ~ '^[A-Z_]{2,30}$')
);

CREATE TABLE outbound.provider_product (
  id                  uuid          NOT NULL DEFAULT uuidv7(),
  provider            text          NOT NULL REFERENCES outbound.provider (code),
  product_code        text          NOT NULL,
  link_id             uuid          NOT NULL REFERENCES outbound.outbound_link (id) ON DELETE CASCADE,
  status              text          NOT NULL DEFAULT 'active',
  checked_at          timestamptz   NOT NULL DEFAULT now(),
  -- Kısa ömürlü sağlayıcı verisi: `offer_expires_at` geçince okunmaz ve silinir.
  from_price          numeric(14,2),
  currency            text,
  rating              numeric(2,1),
  review_count        integer,
  offer_at            timestamptz,
  offer_expires_at    timestamptz,
  created_by_admin_id uuid          NOT NULL REFERENCES identity.admin_user (id),
  created_at          timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT provider_product_pk PRIMARY KEY (id),
  CONSTRAINT provider_product_link_uq UNIQUE (link_id),
  CONSTRAINT provider_product_code_ck CHECK (product_code ~ '^[A-Za-z0-9_-]{1,40}$'),
  CONSTRAINT provider_product_status_ck CHECK (status IN ('active', 'inactive')),
  CONSTRAINT provider_product_price_ck CHECK ((from_price IS NULL) = (currency IS NULL) AND (from_price IS NULL OR (from_price >= 0 AND currency ~ '^[A-Z]{3}$'))),
  CONSTRAINT provider_product_rating_ck CHECK ((rating IS NULL OR rating BETWEEN 0 AND 5) AND (review_count IS NULL OR review_count >= 0)),
  CONSTRAINT provider_product_offer_ck CHECK (
    (offer_at IS NULL) = (offer_expires_at IS NULL) AND (offer_at IS NOT NULL OR num_nonnulls(from_price, rating, review_count) = 0)
    AND (offer_expires_at IS NULL OR (offer_expires_at > offer_at AND offer_expires_at <= offer_at + interval '60 minutes')))
);
CREATE INDEX provider_product_code_idx ON outbound.provider_product (provider, product_code);
CREATE INDEX provider_product_check_idx ON outbound.provider_product (provider, checked_at);
CREATE INDEX provider_product_list_idx ON outbound.provider_product (created_at DESC, id DESC);

-- Panelin isteği ve kısa ömürlü sonucu. İş kuyruğu yalnız kimliği taşır.
CREATE TABLE outbound.provider_request (
  id                    uuid        NOT NULL,
  provider              text        NOT NULL REFERENCES outbound.provider (code),
  kind                  text        NOT NULL,
  environment           text        NOT NULL,
  place_id              uuid        REFERENCES catalog.place (id) ON DELETE CASCADE,
  product_id            uuid        REFERENCES outbound.provider_product (id) ON DELETE CASCADE,
  term                  text,
  destination           text,
  status                text        NOT NULL DEFAULT 'queued',
  error_code            text,
  retry_at              timestamptz,
  total                 integer,
  result                jsonb,
  requested_by_admin_id uuid        NOT NULL REFERENCES identity.admin_user (id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  finished_at           timestamptz,
  expires_at            timestamptz NOT NULL DEFAULT now() + interval '60 minutes',
  CONSTRAINT provider_request_pk PRIMARY KEY (id),
  CONSTRAINT provider_request_kind_ck CHECK (kind IN ('connect', 'search', 'price')),
  CONSTRAINT provider_request_target_ck CHECK (
    (kind = 'search') = (place_id IS NOT NULL) AND (kind = 'search') = (destination IS NOT NULL) AND (kind = 'price') = (product_id IS NOT NULL)
    AND (term IS NULL OR (kind = 'search' AND char_length(term) BETWEEN 2 AND 80))),
  CONSTRAINT provider_request_status_ck CHECK (
    status IN ('queued', 'done', 'failed') AND (status = 'queued') = (finished_at IS NULL) AND (status = 'failed') = (error_code IS NOT NULL)),
  CONSTRAINT provider_request_error_ck CHECK (error_code IS NULL OR error_code ~ '^[a-z_]{2,30}$'),
  CONSTRAINT provider_request_result_ck CHECK (result IS NULL OR (kind = 'search' AND status = 'done' AND jsonb_typeof(result) = 'array' AND pg_column_size(result) <= 131072)),
  CONSTRAINT provider_request_expiry_ck CHECK (expires_at <= coalesce(finished_at, created_at) + interval '60 minutes')
);
CREATE INDEX provider_request_expiry_idx ON outbound.provider_request (expires_at);
CREATE INDEX provider_request_place_idx ON outbound.provider_request (place_id) WHERE place_id IS NOT NULL;
CREATE INDEX provider_request_product_idx ON outbound.provider_request (product_id) WHERE product_id IS NOT NULL;

-- Sağlayıcıya yapılan her çağrı: günlük sınır buradan sayılır. İstek gövdesi, yanıt ve anahtar yazılmaz (LOG-02).
CREATE TABLE outbound.provider_call (
  id              uuid        NOT NULL DEFAULT uuidv7(),
  provider        text        NOT NULL REFERENCES outbound.provider (code),
  operation       text        NOT NULL,
  environment     text        NOT NULL,
  started_at      timestamptz NOT NULL DEFAULT now(),
  duration_ms     integer     NOT NULL,
  outcome         text        NOT NULL,
  http_status     integer,
  items           integer,
  limit_total     integer,
  limit_remaining integer,
  -- Sağlayıcının yanıt kimliği (destek başvurusunda istenir).
  tracking_id     text,
  CONSTRAINT provider_call_pk PRIMARY KEY (id),
  CONSTRAINT provider_call_operation_ck CHECK (operation IN ('destinations', 'search', 'product', 'price', 'bookings')),
  CONSTRAINT provider_call_outcome_ck CHECK (outcome IN ('ok', 'not_found', 'auth', 'rejected', 'rate_limited', 'unavailable', 'http_error', 'timeout', 'network', 'bad_response', 'too_large')),
  CONSTRAINT provider_call_numbers_ck CHECK (duration_ms >= 0 AND (http_status IS NULL OR http_status BETWEEN 100 AND 599) AND (items IS NULL OR items >= 0)
    AND (limit_total IS NULL OR limit_total >= 0) AND (limit_remaining IS NULL OR limit_remaining >= 0)),
  CONSTRAINT provider_call_tracking_ck CHECK (tracking_id IS NULL OR tracking_id ~ '^[A-Za-z0-9:_-]{1,100}$')
);
CREATE INDEX provider_call_list_idx ON outbound.provider_call (started_at DESC, id DESC);
CREATE INDEX provider_call_day_idx ON outbound.provider_call (provider, started_at);

CREATE TABLE outbound.provider_booking (
  provider     text        NOT NULL REFERENCES outbound.provider (code),
  event_ref    text        NOT NULL,
  event        text        NOT NULL,
  product_code text        NOT NULL,
  travel_date  date,
  -- Kampanya kodu tesisin kimliğidir; elle verilmiş başka kampanyada boş kalır.
  place_id     uuid        REFERENCES catalog.place (id) ON DELETE SET NULL,
  happened_at  timestamptz NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT provider_booking_pk PRIMARY KEY (provider, event_ref),
  CONSTRAINT provider_booking_ref_ck CHECK (event_ref ~ '^[A-Za-z0-9_-]{1,80}$'),
  CONSTRAINT provider_booking_event_ck CHECK (event IN ('confirmation', 'rejection', 'amendment', 'cancellation', 'customer_cancellation')),
  CONSTRAINT provider_booking_code_ck CHECK (product_code ~ '^[A-Za-z0-9_-]{1,40}$')
);
CREATE INDEX provider_booking_list_idx ON outbound.provider_booking (happened_at DESC, event_ref DESC);
CREATE INDEX provider_booking_place_idx ON outbound.provider_booking (place_id, product_code);

-- Sağlayıcı ürününün adresi ve partneri sabittir: "tam adresi değiştirmeden kullanın" (Viator, productUrl).
CREATE FUNCTION outbound.provider_link_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF (NEW.url, NEW.kind, NEW.partner_id) IS DISTINCT FROM (OLD.url, OLD.kind, OLD.partner_id)
     AND EXISTS (SELECT 1 FROM outbound.provider_product pp WHERE pp.link_id = OLD.id) THEN
    RAISE EXCEPTION 'invalid-state:link_provider' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION outbound.provider_link_guard() FROM PUBLIC;
CREATE TRIGGER provider_link_guard BEFORE UPDATE ON outbound.outbound_link FOR EACH ROW EXECUTE FUNCTION outbound.provider_link_guard();

-- Yayın görünümü (0075 ile aynı sütunlar): sağlayıcı adresine takip parametresi eklenmez, satıştan kalkan ürün görünmez.
CREATE OR REPLACE VIEW outbound.v_published_link WITH (security_barrier = true) AS
SELECT l.id, p.id AS place_id, l.experience_id, l.contact_channel_id, l.kind, l.label, l.url, l.allowed_domain,
       l.template_kind, l.disclosure, pa.name AS partner_name, p.name AS place_name,
       CASE WHEN pp.id IS NULL THEN pa.tracking_query END AS tracking_query
FROM outbound.outbound_link l
JOIN outbound.allowed_domain d
  ON d.domain = l.allowed_domain AND d.revoked_at IS NULL AND d.approved_by_admin_id IS NOT NULL
 AND (d.purpose = 'both' OR d.purpose = l.kind)
LEFT JOIN catalog.v_published_experience e ON e.id = l.experience_id
JOIN catalog.v_published_place p ON p.id = coalesce(l.place_id, e.place_id)
LEFT JOIN catalog.v_published_contact c ON c.id = l.contact_channel_id
LEFT JOIN outbound.affiliate_partner pa ON pa.id = l.partner_id
LEFT JOIN outbound.provider_product pp ON pp.link_id = l.id
WHERE l.status = 'active'
  AND (pp.id IS NULL OR pp.status = 'active')
  AND (l.experience_id IS NULL OR e.id IS NOT NULL)
  AND (l.partner_id IS NULL OR (pa.status = 'active' AND EXISTS (
    SELECT 1 FROM outbound.partner_domain pd WHERE pd.partner_id = l.partner_id AND pd.domain = l.allowed_domain)))
  AND (l.contact_channel_id IS NULL OR (
    c.id IS NOT NULL AND c.place_id = l.place_id AND l.url = CASE c.type
      WHEN 'whatsapp' THEN 'https://wa.me/' || substr(c.value, 2)
      WHEN 'instagram' THEN 'https://www.instagram.com/' || c.value || '/'
      WHEN 'website' THEN c.value
    END));

CREATE OR REPLACE VIEW outbound.v_admin_link WITH (security_barrier = true) AS
SELECT l.id, coalesce(l.place_id, e.place_id) AS place_id, p.name AS place_name, p.status AS place_status,
       l.experience_id, e.name AS experience_name, l.contact_channel_id, c.type AS channel_type, l.kind, l.partner_id,
       pa.name AS partner_name, CASE WHEN pp.id IS NULL THEN pa.tracking_query END AS tracking_query, l.label, l.url, l.url_host, l.allowed_domain,
       l.template_kind, l.disclosure, l.status, l.version, l.created_at, l.updated_at, l.created_by_admin_id,
       CASE
         WHEN EXISTS (SELECT 1 FROM outbound.v_published_link v WHERE v.id = l.id) THEN 'live'
         WHEN l.status = 'disabled' THEN 'disabled'
         WHEN d.revoked_at IS NOT NULL THEN 'domain_revoked'
         WHEN d.approved_by_admin_id IS NULL OR NOT (d.purpose = 'both' OR d.purpose = l.kind) THEN 'domain_not_approved'
         WHEN pa.id IS NOT NULL AND pa.status <> 'active' THEN 'partner_paused'
         WHEN pa.id IS NOT NULL AND NOT EXISTS (
           SELECT 1 FROM outbound.partner_domain pd WHERE pd.partner_id = l.partner_id AND pd.domain = l.allowed_domain) THEN 'partner_domain'
         WHEN pp.status = 'inactive' THEN 'product_inactive'
         WHEN p.status <> 'published' THEN 'place_hidden'
         ELSE 'source_hidden'
       END AS state,
       (SELECT count(*) FROM outbound.outbound_click k WHERE k.link_id = l.id AND k.clicked_at >= now() - interval '30 days')::integer AS clicks_30d,
       (SELECT count(*) FROM outbound.outbound_click k WHERE k.link_id = l.id)::integer AS clicks_total,
       pp.id AS provider_product_id
  FROM outbound.outbound_link l
  JOIN outbound.allowed_domain d ON d.domain = l.allowed_domain
  LEFT JOIN catalog.experience e ON e.id = l.experience_id
  JOIN catalog.place p ON p.id = coalesce(l.place_id, e.place_id)
  LEFT JOIN catalog.contact_channel c ON c.id = l.contact_channel_id
  LEFT JOIN outbound.affiliate_partner pa ON pa.id = l.partner_id
  LEFT JOIN outbound.provider_product pp ON pp.link_id = l.id;

-- Panelin okuduğu görünümler. Anahtarın zarfı hiçbirinde yok.
CREATE VIEW outbound.v_admin_provider WITH (security_barrier = true) AS
SELECT pr.code, pr.name, pr.terms_url, pr.partner_id, pa.name AS partner_name, pa.status AS partner_status, pr.enabled, pr.environment,
       pr.daily_limit, pr.keep_minutes, pr.comparison, pr.ai_use, pr.rights_note, pr.rights_reviewed_at, pr.rights_reviewed_by,
       pr.secret_id IS NOT NULL AS key_set, pr.secret_hint AS key_hint, pr.version, pr.updated_by, pr.updated_at,
       CASE WHEN pr.blocked_until > now() THEN pr.blocked_until END AS blocked_until, pr.last_ok_at, pr.last_error_at, pr.last_error_code,
       pr.destinations_at, pr.bookings_at,
       (SELECT count(*) FROM outbound.provider_destination x WHERE x.provider = pr.code)::integer AS destinations,
       (SELECT count(*) FROM outbound.provider_product x WHERE x.provider = pr.code AND x.status = 'active')::integer AS products_active,
       (SELECT count(*) FROM outbound.provider_product x WHERE x.provider = pr.code AND x.status = 'inactive')::integer AS products_inactive,
       (SELECT count(*) FROM outbound.provider_call x WHERE x.provider = pr.code AND x.started_at >= now() - interval '24 hours')::integer AS calls_24h,
       (SELECT count(*) FROM outbound.provider_booking x WHERE x.provider = pr.code AND x.event = 'confirmation' AND x.happened_at >= now() - interval '30 days')::integer AS bookings_30d
  FROM outbound.provider pr LEFT JOIN outbound.affiliate_partner pa ON pa.id = pr.partner_id;

CREATE VIEW outbound.v_admin_provider_product WITH (security_barrier = true) AS
SELECT pp.id, pp.provider, pr.name AS provider_name, pp.product_code, pp.link_id, l.version AS link_version, l.status AS link_status, l.place_id, l.place_name, l.experience_name, l.label, l.url,
       l.state AS link_state, l.clicks_30d, pp.status, pp.checked_at, pp.created_at,
       CASE WHEN pp.offer_expires_at > now() THEN pp.from_price END AS from_price, CASE WHEN pp.offer_expires_at > now() THEN pp.currency END AS currency,
       CASE WHEN pp.offer_expires_at > now() THEN pp.rating END AS rating, CASE WHEN pp.offer_expires_at > now() THEN pp.review_count END AS review_count,
       CASE WHEN pp.offer_expires_at > now() THEN pp.offer_at END AS offer_at, CASE WHEN pp.offer_expires_at > now() THEN pp.offer_expires_at END AS offer_expires_at,
       (SELECT count(*) FROM outbound.provider_booking b WHERE b.provider = pp.provider AND b.product_code = pp.product_code AND b.place_id = l.place_id
           AND b.event = 'confirmation')::integer AS bookings
  FROM outbound.provider_product pp
  JOIN outbound.provider pr ON pr.code = pp.provider
  JOIN outbound.v_admin_link l ON l.id = pp.link_id;

CREATE VIEW outbound.v_admin_provider_request WITH (security_barrier = true) AS
SELECT r.id, r.provider, r.kind, r.environment, r.place_id, r.product_id, r.term, r.destination, r.status, r.error_code, r.retry_at, r.total, r.result,
       r.created_at, r.finished_at, r.expires_at
  FROM outbound.provider_request r WHERE r.expires_at > now();

CREATE FUNCTION outbound.provider_state(p_provider text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('provider', pr.code, 'enabled', pr.enabled, 'environment', pr.environment, 'partnerId', pr.partner_id, 'dailyLimit', pr.daily_limit,
           'keepMinutes', pr.keep_minutes, 'comparison', pr.comparison, 'aiUse', pr.ai_use, 'rightsNote', pr.rights_note,
           'rightsReviewedAt', pr.rights_reviewed_at, 'keySet', pr.secret_id IS NOT NULL)
    FROM outbound.provider pr WHERE pr.code = p_provider
$$;
REVOKE ALL ON FUNCTION outbound.provider_state(text) FROM PUBLIC;

-- Ayar (yalnız admin, son 5 dakikada yeniden doğrulama). Belgede olmayan alan değişmez. Anahtar: yeni zarf, `p_remove_key` ya da
-- hiçbiri. Anahtar silinince sağlayıcı kapanır.
CREATE FUNCTION outbound.admin_save_provider(p_session_id uuid, p_provider text, p_version integer, p_doc jsonb, p_secret_id uuid, p_ciphertext bytea,
  p_wrapped_dek bytea, p_key_version integer, p_hint text, p_remove_key boolean, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['admin']);
  pr outbound.provider%ROWTYPE;
  v_before jsonb;
  v_reset boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM identity.admin_session s WHERE s.id = p_session_id AND s.last_reauth_at >= now() - interval '5 minutes') THEN
    RAISE EXCEPTION 'reauth-required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO pr FROM outbound.provider WHERE code = p_provider FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'provider not found' USING ERRCODE = 'P0002';
  END IF;
  IF pr.version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  v_before := outbound.provider_state(p_provider);
  v_reset := p_secret_id IS NOT NULL OR p_remove_key OR coalesce(p_doc ->> 'environment', pr.environment) <> pr.environment;
  IF p_secret_id IS NOT NULL THEN
    pr.secret_id := p_secret_id; pr.secret_ciphertext := p_ciphertext; pr.secret_wrapped_dek := p_wrapped_dek; pr.secret_key_version := p_key_version;
    pr.secret_hint := p_hint;
  ELSIF p_remove_key THEN
    pr.secret_id := NULL; pr.secret_ciphertext := NULL; pr.secret_wrapped_dek := NULL; pr.secret_key_version := NULL; pr.secret_hint := NULL;
  END IF;
  IF p_doc ? 'partnerId' THEN
    pr.partner_id := (p_doc ->> 'partnerId')::uuid;
    IF pr.partner_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM outbound.affiliate_partner WHERE id = pr.partner_id) THEN
      RAISE EXCEPTION 'precondition:provider_partner' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF p_doc ? 'rightsNote' THEN
    pr.rights_note := nullif(p_doc ->> 'rightsNote', '');
  END IF;
  IF (p_doc ->> 'rightsReviewed')::boolean THEN
    pr.rights_reviewed_at := now();
    pr.rights_reviewed_by := v_actor;
  END IF;
  pr.enabled := coalesce((p_doc ->> 'enabled')::boolean, pr.enabled) AND NOT (p_remove_key AND p_secret_id IS NULL);
  IF pr.enabled AND pr.secret_id IS NULL THEN
    RAISE EXCEPTION 'precondition:provider_key' USING ERRCODE = '22023';
  ELSIF pr.enabled AND pr.partner_id IS NULL THEN
    RAISE EXCEPTION 'precondition:provider_partner' USING ERRCODE = '22023';
  ELSIF pr.enabled AND pr.rights_reviewed_at IS NULL THEN
    RAISE EXCEPTION 'precondition:provider_rights' USING ERRCODE = '22023';
  END IF;
  UPDATE outbound.provider SET partner_id = pr.partner_id, enabled = pr.enabled, environment = coalesce(p_doc ->> 'environment', environment),
      daily_limit = coalesce((p_doc ->> 'dailyLimit')::integer, daily_limit), keep_minutes = coalesce((p_doc ->> 'keepMinutes')::integer, keep_minutes),
      comparison = coalesce(p_doc ->> 'comparison', comparison), ai_use = coalesce(p_doc ->> 'aiUse', ai_use), rights_note = pr.rights_note,
      rights_reviewed_at = pr.rights_reviewed_at, rights_reviewed_by = pr.rights_reviewed_by, secret_id = pr.secret_id,
      secret_ciphertext = pr.secret_ciphertext, secret_wrapped_dek = pr.secret_wrapped_dek, secret_key_version = pr.secret_key_version,
      secret_hint = pr.secret_hint, version = version + 1, updated_by = v_actor, updated_at = now(),
      -- Yeni anahtar ya da ortam: eski hatanın beklemesi ve durumu geçersizdir.
      blocked_until = CASE WHEN v_reset THEN NULL ELSE blocked_until END, last_ok_at = CASE WHEN v_reset THEN NULL ELSE last_ok_at END,
      last_error_at = CASE WHEN v_reset THEN NULL ELSE last_error_at END, last_error_code = CASE WHEN v_reset THEN NULL ELSE last_error_code END
   WHERE code = p_provider;
  PERFORM identity.admin_audit(v_actor, 'outbound.provider.update', 'provider', NULL, 'success', NULL, v_before,
    outbound.provider_state(p_provider) || jsonb_build_object('keyChanged', p_secret_id IS NOT NULL OR (p_remove_key AND (v_before ->> 'keySet')::boolean)),
    p_request_id, p_peer_ip);
END
$$;
REVOKE ALL ON FUNCTION outbound.admin_save_provider(uuid, text, integer, jsonb, uuid, bytea, bytea, integer, text, boolean, text, inet) FROM PUBLIC;

-- İstek satırı ve `provider.requested` olayı aynı transaction'da. Süresi dolmamış aynı arama yeniden sorulmaz (kimliği döner).
-- Bekleyen istek sayısı sınırlıdır; günlük çağrı sınırını worker uygular.
CREATE FUNCTION outbound.admin_request_provider(p_session_id uuid, p_id uuid, p_provider text, p_kind text, p_place uuid, p_product uuid, p_term text,
  p_destination text, p_request_id text, p_traceparent text, p_peer_ip inet) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, CASE p_kind WHEN 'connect' THEN ARRAY['admin'] ELSE ARRAY['ops_editor', 'ops_verifier', 'admin'] END);
  pr outbound.provider%ROWTYPE;
  v_id uuid;
BEGIN
  -- Aynı anda gelen iki istek sayımı aşamaz.
  SELECT * INTO pr FROM outbound.provider WHERE code = p_provider FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'provider not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT pr.enabled THEN
    RAISE EXCEPTION 'invalid-state:provider_disabled' USING ERRCODE = '55000';
  END IF;
  IF p_kind = 'search' THEN
    IF NOT EXISTS (SELECT 1 FROM catalog.place WHERE id = p_place AND status <> 'archived') THEN
      RAISE EXCEPTION 'precondition:provider_place' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM outbound.provider_destination WHERE provider = p_provider AND ref = p_destination) THEN
      RAISE EXCEPTION 'precondition:provider_destination' USING ERRCODE = '22023';
    END IF;
    SELECT r.id INTO v_id FROM outbound.provider_request r
     WHERE r.provider = p_provider AND r.kind = 'search' AND r.environment = pr.environment AND r.status IN ('queued', 'done') AND r.place_id = p_place
       AND r.destination = p_destination AND r.term IS NOT DISTINCT FROM p_term AND r.expires_at > now() + interval '5 minutes'
     ORDER BY r.created_at DESC LIMIT 1;
    IF FOUND THEN
      RETURN v_id;
    END IF;
  ELSIF p_kind = 'price' THEN
    IF NOT EXISTS (SELECT 1 FROM outbound.provider_product WHERE id = p_product AND provider = p_provider) THEN
      RAISE EXCEPTION 'precondition:provider_product' USING ERRCODE = '22023';
    END IF;
    -- Bağlanan ürünler gerçek ortamdandır; deneme ortamında aranmaz.
    IF pr.environment <> 'production' THEN
      RAISE EXCEPTION 'invalid-state:provider_sandbox' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF (SELECT count(*) FROM outbound.provider_request r WHERE r.provider = p_provider AND r.status = 'queued' AND r.created_at > now() - interval '10 minutes') >= 20 THEN
    RAISE EXCEPTION 'invalid-state:provider_busy' USING ERRCODE = '55000';
  END IF;
  INSERT INTO outbound.provider_request (id, provider, kind, environment, place_id, product_id, term, destination, requested_by_admin_id)
  VALUES (p_id, p_provider, p_kind, pr.environment, p_place, p_product, p_term, p_destination, v_actor);
  INSERT INTO platform.outbox (id, aggregate_type, aggregate_id, event_type, event_version, payload, metadata)
  VALUES (uuidv7(), 'provider_request', p_id, 'provider.requested', 1, jsonb_build_object('providerRequestId', p_id),
    jsonb_strip_nulls(jsonb_build_object('requestId', p_request_id, 'traceparent', p_traceparent)));
  PERFORM identity.admin_audit(v_actor, 'outbound.provider.request', 'provider_request', p_id, 'success', NULL, NULL,
    jsonb_strip_nulls(jsonb_build_object('provider', p_provider, 'kind', p_kind, 'placeId', p_place, 'productId', p_product, 'term', p_term, 'destination', p_destination)),
    p_request_id, p_peer_ip);
  RETURN p_id;
END
$$;
REVOKE ALL ON FUNCTION outbound.admin_request_provider(uuid, uuid, text, text, uuid, uuid, text, text, text, text, inet) FROM PUBLIC;

-- Arama sonucundaki ürünü tesise bağlar. Adres istemciden değil sağlayıcının yanıtından gelir (EXT-01); bağlantı 0075'in
-- fonksiyonuyla açılır (rol, onaylı alan adı, partner ve denetim kaydı orada).
CREATE FUNCTION outbound.admin_link_product(p_session_id uuid, p_request uuid, p_code text, p_experience uuid, p_label text, p_request_id text, p_peer_ip inet) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_editor', 'ops_verifier']);
  r outbound.provider_request%ROWTYPE;
  pr outbound.provider%ROWTYPE;
  v_item jsonb;
  v_link uuid;
  v_id uuid;
BEGIN
  SELECT * INTO r FROM outbound.provider_request WHERE id = p_request AND kind = 'search' AND status = 'done' AND expires_at > now();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid-state:provider_result_expired' USING ERRCODE = '55000';
  END IF;
  -- Aynı ürünü aynı anda bağlayan iki istek sıraya girer; tekrar denetimi ikincisinde yakalar.
  SELECT * INTO pr FROM outbound.provider WHERE code = r.provider FOR UPDATE;
  IF NOT pr.enabled THEN
    RAISE EXCEPTION 'invalid-state:provider_disabled' USING ERRCODE = '55000';
  END IF;
  IF r.environment <> 'production' THEN
    RAISE EXCEPTION 'invalid-state:provider_sandbox' USING ERRCODE = '55000';
  END IF;
  SELECT x INTO v_item FROM jsonb_array_elements(r.result) x WHERE x ->> 'code' = p_code LIMIT 1;
  IF v_item IS NULL THEN
    RAISE EXCEPTION 'precondition:provider_item' USING ERRCODE = '22023';
  END IF;
  IF p_experience IS NOT NULL AND NOT EXISTS (SELECT 1 FROM catalog.experience e WHERE e.id = p_experience AND e.place_id = r.place_id) THEN
    RAISE EXCEPTION 'precondition:link_experience' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM outbound.provider_product pp JOIN outbound.outbound_link l ON l.id = pp.link_id LEFT JOIN catalog.experience e ON e.id = l.experience_id
              WHERE pp.provider = r.provider AND pp.product_code = p_code AND coalesce(l.place_id, e.place_id) = r.place_id) THEN
    RAISE EXCEPTION 'invalid-state:product_linked' USING ERRCODE = '55000';
  END IF;
  v_link := outbound.admin_create_link(p_session_id, CASE WHEN p_experience IS NULL THEN r.place_id END, p_experience, 'affiliate', pr.partner_id, p_label,
    v_item ->> 'url', p_request_id, p_peer_ip);
  INSERT INTO outbound.provider_product (provider, product_code, link_id, checked_at, from_price, currency, rating, review_count, offer_at, offer_expires_at, created_by_admin_id)
  VALUES (r.provider, p_code, v_link, r.finished_at, (v_item ->> 'price')::numeric, v_item ->> 'currency', (v_item ->> 'rating')::numeric, (v_item ->> 'reviews')::integer,
    r.finished_at, r.expires_at, v_actor)
  RETURNING id INTO v_id;
  PERFORM identity.admin_audit(v_actor, 'outbound.provider.link', 'provider_product', v_id, 'success', NULL, NULL,
    jsonb_build_object('provider', r.provider, 'productCode', p_code, 'linkId', v_link, 'placeId', r.place_id), p_request_id, p_peer_ip);
  RETURN v_id;
END
$$;
REVOKE ALL ON FUNCTION outbound.admin_link_product(uuid, uuid, text, uuid, text, text, inet) FROM PUBLIC;

-- Worker: satış bildirimi. Kampanya kodu tesisin kimliğidir (tiresiz); bilinen bir tesise uymuyorsa boş kalır. Yeni kayıtsa true.
CREATE FUNCTION outbound.record_provider_booking(p_provider text, p_ref text, p_event text, p_code text, p_travel_date date, p_campaign text, p_happened_at timestamptz)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_place uuid;
BEGIN
  IF p_campaign ~ '^[0-9a-f]{32}$' THEN
    SELECT p.id INTO v_place FROM catalog.place p WHERE p.id = p_campaign::uuid;
  END IF;
  INSERT INTO outbound.provider_booking (provider, event_ref, event, product_code, travel_date, place_id, happened_at)
  VALUES (p_provider, p_ref, p_event, p_code, p_travel_date, v_place, p_happened_at)
  ON CONFLICT ON CONSTRAINT provider_booking_pk DO NOTHING;
  RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION outbound.record_provider_booking(text, text, text, text, date, text, timestamptz) FROM PUBLIC;

-- Worker: saklama. Süresi dolan sonuç ve fiyat hemen, çağrı kaydı 30 gün, satış bildirimi 25 ay sonra silinir (DAT-05).
CREATE FUNCTION outbound.sweep_provider_data() RETURNS TABLE (requests integer, offers integer, calls integer, bookings integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  DELETE FROM outbound.provider_request WHERE expires_at <= now();
  GET DIAGNOSTICS requests = ROW_COUNT;
  UPDATE outbound.provider_product SET from_price = NULL, currency = NULL, rating = NULL, review_count = NULL, offer_at = NULL, offer_expires_at = NULL
   WHERE offer_expires_at <= now();
  GET DIAGNOSTICS offers = ROW_COUNT;
  DELETE FROM outbound.provider_call WHERE id IN (SELECT c.id FROM outbound.provider_call c WHERE c.started_at < now() - interval '30 days' LIMIT 5000);
  GET DIAGNOSTICS calls = ROW_COUNT;
  DELETE FROM outbound.provider_booking WHERE happened_at < now() - interval '25 months';
  GET DIAGNOSTICS bookings = ROW_COUNT;
  RETURN NEXT;
END
$$;
REVOKE ALL ON FUNCTION outbound.sweep_provider_data() FROM PUBLIC;

-- migrate:down
-- Sağlayıcı ürünlerinin bağlantıları elle eklenmiş affiliate bağlantısı olarak kalır.
DROP FUNCTION outbound.sweep_provider_data();
DROP FUNCTION outbound.record_provider_booking(text, text, text, text, date, text, timestamptz);
DROP FUNCTION outbound.admin_link_product(uuid, uuid, text, uuid, text, text, inet);
DROP FUNCTION outbound.admin_request_provider(uuid, uuid, text, text, uuid, uuid, text, text, text, text, inet);
DROP FUNCTION outbound.admin_save_provider(uuid, text, integer, jsonb, uuid, bytea, bytea, integer, text, boolean, text, inet);
DROP FUNCTION outbound.provider_state(text);
DROP VIEW outbound.v_admin_provider_request;
DROP VIEW outbound.v_admin_provider_product;
DROP VIEW outbound.v_admin_provider;
-- Sütun eklendiği için panel görünümü yeniden kurulur; app_admin'in okuma yetkisi rollback-grants/0077.sql'de.
DROP VIEW outbound.v_admin_link;
CREATE OR REPLACE VIEW outbound.v_published_link WITH (security_barrier = true) AS
SELECT l.id, p.id AS place_id, l.experience_id, l.contact_channel_id, l.kind, l.label, l.url, l.allowed_domain,
       l.template_kind, l.disclosure, pa.name AS partner_name, p.name AS place_name, pa.tracking_query
FROM outbound.outbound_link l
JOIN outbound.allowed_domain d
  ON d.domain = l.allowed_domain AND d.revoked_at IS NULL AND d.approved_by_admin_id IS NOT NULL
 AND (d.purpose = 'both' OR d.purpose = l.kind)
LEFT JOIN catalog.v_published_experience e ON e.id = l.experience_id
JOIN catalog.v_published_place p ON p.id = coalesce(l.place_id, e.place_id)
LEFT JOIN catalog.v_published_contact c ON c.id = l.contact_channel_id
LEFT JOIN outbound.affiliate_partner pa ON pa.id = l.partner_id
WHERE l.status = 'active'
  AND (l.experience_id IS NULL OR e.id IS NOT NULL)
  AND (l.partner_id IS NULL OR (pa.status = 'active' AND EXISTS (
    SELECT 1 FROM outbound.partner_domain pd WHERE pd.partner_id = l.partner_id AND pd.domain = l.allowed_domain)))
  AND (l.contact_channel_id IS NULL OR (
    c.id IS NOT NULL AND c.place_id = l.place_id AND l.url = CASE c.type
      WHEN 'whatsapp' THEN 'https://wa.me/' || substr(c.value, 2)
      WHEN 'instagram' THEN 'https://www.instagram.com/' || c.value || '/'
      WHEN 'website' THEN c.value
    END));
CREATE VIEW outbound.v_admin_link WITH (security_barrier = true) AS
SELECT l.id, coalesce(l.place_id, e.place_id) AS place_id, p.name AS place_name, p.status AS place_status,
       l.experience_id, e.name AS experience_name, l.contact_channel_id, c.type AS channel_type, l.kind, l.partner_id,
       pa.name AS partner_name, pa.tracking_query, l.label, l.url, l.url_host, l.allowed_domain, l.template_kind, l.disclosure,
       l.status, l.version, l.created_at, l.updated_at, l.created_by_admin_id,
       CASE
         WHEN EXISTS (SELECT 1 FROM outbound.v_published_link v WHERE v.id = l.id) THEN 'live'
         WHEN l.status = 'disabled' THEN 'disabled'
         WHEN d.revoked_at IS NOT NULL THEN 'domain_revoked'
         WHEN d.approved_by_admin_id IS NULL OR NOT (d.purpose = 'both' OR d.purpose = l.kind) THEN 'domain_not_approved'
         WHEN pa.id IS NOT NULL AND pa.status <> 'active' THEN 'partner_paused'
         WHEN pa.id IS NOT NULL AND NOT EXISTS (
           SELECT 1 FROM outbound.partner_domain pd WHERE pd.partner_id = l.partner_id AND pd.domain = l.allowed_domain) THEN 'partner_domain'
         WHEN p.status <> 'published' THEN 'place_hidden'
         ELSE 'source_hidden'
       END AS state,
       (SELECT count(*) FROM outbound.outbound_click k WHERE k.link_id = l.id AND k.clicked_at >= now() - interval '30 days')::integer AS clicks_30d,
       (SELECT count(*) FROM outbound.outbound_click k WHERE k.link_id = l.id)::integer AS clicks_total
  FROM outbound.outbound_link l
  JOIN outbound.allowed_domain d ON d.domain = l.allowed_domain
  LEFT JOIN catalog.experience e ON e.id = l.experience_id
  JOIN catalog.place p ON p.id = coalesce(l.place_id, e.place_id)
  LEFT JOIN catalog.contact_channel c ON c.id = l.contact_channel_id
  LEFT JOIN outbound.affiliate_partner pa ON pa.id = l.partner_id;
DROP TRIGGER provider_link_guard ON outbound.outbound_link;
DROP FUNCTION outbound.provider_link_guard();
DROP TABLE outbound.provider_booking;
DROP TABLE outbound.provider_call;
DROP TABLE outbound.provider_request;
DROP TABLE outbound.provider_product;
DROP TABLE outbound.provider_destination;
DROP TABLE outbound.provider;
DELETE FROM platform.outbox WHERE event_type = 'provider.requested';

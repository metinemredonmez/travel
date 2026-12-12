-- migrate:up
-- Dış bağlantılar ve tıklama ölçümü (PLC-03, OUT-01, OUT-02; 41-data-model §3.8).
-- Açık yönlendirme yok (EXT-01): `/r/{token}` hedefi yalnız bu tablolardaki kayıttan gelir; istekteki hiçbir
-- değer URL olarak kullanılmaz. Hedef, onaylı ve iptal edilmemiş izinli alan adına bağlı olmalıdır.
CREATE SCHEMA outbound AUTHORIZATION migrator;

-- İzinli hedef listesi (EXT-01, ADM-05 AC2). Alan adı küçük harf, şemasız, ASCII; IDN punycode olarak girilir.
-- Onaylayan, ekleyenden farklı olmalıdır; onaysız ya da iptal edilmiş alan adına yönlendirilmez (yayın görünümü).
CREATE TABLE outbound.allowed_domain (
  domain               text        NOT NULL,
  purpose              text        NOT NULL,
  added_by_admin_id    uuid        NOT NULL REFERENCES identity.admin_user (id),
  approved_by_admin_id uuid        REFERENCES identity.admin_user (id),
  created_at           timestamptz NOT NULL DEFAULT now(),
  revoked_at           timestamptz,
  CONSTRAINT allowed_domain_pk PRIMARY KEY (domain),
  CONSTRAINT allowed_domain_format_ck CHECK (
    char_length(domain) <= 253
    AND domain ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,63}|xn--[a-z0-9-]{1,59})$'),
  CONSTRAINT allowed_domain_purpose_ck CHECK (purpose IN ('direct', 'affiliate', 'both')),
  CONSTRAINT allowed_domain_four_eyes_ck CHECK (approved_by_admin_id IS NULL OR approved_by_admin_id <> added_by_admin_id)
);

-- Affiliate partner (OUT-01). Partner API anahtarları burada değil, sır yöneticisinde (KEY-02).
-- Yeni partner `paused` başlar: şartlar okunup etkinleştirilmeden bağlantısı gösterilmez.
CREATE TABLE outbound.affiliate_partner (
  id                uuid        NOT NULL DEFAULT uuidv7(),
  code              text        NOT NULL,
  name              text        NOT NULL,
  disclosure_text   text        NOT NULL,
  status            text        NOT NULL DEFAULT 'paused',
  terms_reviewed_at timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  version           integer     NOT NULL DEFAULT 1,
  CONSTRAINT affiliate_partner_pk PRIMARY KEY (id),
  CONSTRAINT affiliate_partner_code_uq UNIQUE (code),
  CONSTRAINT affiliate_partner_code_ck CHECK (code ~ '^[a-z0-9_]{2,30}$'),
  CONSTRAINT affiliate_partner_name_ck CHECK (char_length(name) BETWEEN 1 AND 60),
  CONSTRAINT affiliate_partner_disclosure_ck CHECK (char_length(disclosure_text) BETWEEN 1 AND 200),
  CONSTRAINT affiliate_partner_status_ck CHECK (status IN ('active', 'paused', 'retired')),
  CONSTRAINT affiliate_partner_version_ck CHECK (version >= 1)
);

-- Dış bağlantı (PLC-03, OUT-02). `direct`: tesisin kendi kanalı ya da sayfası; `affiliate`: partner.
-- Platform içi rezervasyon burada yoktur; affiliate yalnız yönlendirmedir (CLAUDE.md kural 5).
CREATE TABLE outbound.outbound_link (
  id                  uuid        NOT NULL DEFAULT uuidv7(),
  place_id            uuid        REFERENCES catalog.place (id) ON DELETE CASCADE,
  experience_id       uuid        REFERENCES catalog.experience (id) ON DELETE CASCADE,
  contact_channel_id  uuid        REFERENCES catalog.contact_channel (id) ON DELETE CASCADE,
  kind                text        NOT NULL,
  partner_id          uuid        REFERENCES outbound.affiliate_partner (id),
  -- 41'e ek: sözleşmedeki OutboundLinkPublic.label. Kanal bağlantısında etiket kanal türünden gelir.
  label               text,
  url                 text        NOT NULL,
  url_host            text        GENERATED ALWAYS AS (lower(substring(url FROM '^https://([^/:?#]+)'))) STORED,
  allowed_domain      text        NOT NULL REFERENCES outbound.allowed_domain (domain),
  template_kind       text        NOT NULL DEFAULT 'static',
  disclosure          text,
  status              text        NOT NULL DEFAULT 'active',
  created_by_admin_id uuid        NOT NULL REFERENCES identity.admin_user (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  version             integer     NOT NULL DEFAULT 1,
  CONSTRAINT outbound_link_pk PRIMARY KEY (id),
  CONSTRAINT outbound_link_subject_ck CHECK (num_nonnulls(place_id, experience_id) = 1),
  CONSTRAINT outbound_link_kind_ck CHECK (kind IN ('direct', 'affiliate')),
  -- Kanal bağlantısı yalnız tesisin kendi (direct) bağlantısıdır.
  CONSTRAINT outbound_link_channel_ck CHECK (contact_channel_id IS NULL OR (kind = 'direct' AND place_id IS NOT NULL)),
  CONSTRAINT outbound_link_partner_ck CHECK ((kind = 'affiliate') = (partner_id IS NOT NULL)),
  CONSTRAINT outbound_link_disclosure_ck CHECK (
    (kind <> 'affiliate' OR disclosure IS NOT NULL) AND (disclosure IS NULL OR char_length(disclosure) BETWEEN 1 AND 200)),
  CONSTRAINT outbound_link_label_ck CHECK (
    (contact_channel_id IS NOT NULL OR label IS NOT NULL) AND (label IS NULL OR char_length(label) BETWEEN 1 AND 60)),
  -- EXT-01: yalnız https; kullanıcı bilgisi (@), port, ters bölü ve boşluk yok; host ASCII.
  CONSTRAINT outbound_link_url_ck CHECK (
    char_length(url) <= 2048 AND url ~ '^https://[A-Za-z0-9.-]+([/?#][^[:space:]\\]*)?$'),
  CONSTRAINT outbound_link_domain_ck CHECK (url_host = allowed_domain OR url_host LIKE ('%.' || allowed_domain)),
  CONSTRAINT outbound_link_template_ck CHECK (template_kind IN ('static', 'whatsapp_prefill')),
  -- Hazır mesaj yalnız WhatsApp numara bağlantısında; metni /r ucu sabit şablondan kurar (PLC-03 AC2).
  CONSTRAINT outbound_link_whatsapp_ck CHECK (
    template_kind = 'static' OR (kind = 'direct' AND url ~ '^https://wa\.me/[1-9][0-9]{7,14}$')),
  CONSTRAINT outbound_link_status_ck CHECK (status IN ('active', 'disabled')),
  CONSTRAINT outbound_link_version_ck CHECK (version >= 1)
);
CREATE INDEX outbound_link_place_idx ON outbound.outbound_link (place_id) WHERE status = 'active';
CREATE INDEX outbound_link_experience_idx ON outbound.outbound_link (experience_id) WHERE status = 'active';
CREATE INDEX outbound_link_channel_idx ON outbound.outbound_link (contact_channel_id) WHERE contact_channel_id IS NOT NULL;
CREATE INDEX outbound_link_partner_idx ON outbound.outbound_link (partner_id) WHERE partner_id IS NOT NULL;
CREATE INDEX outbound_link_domain_idx ON outbound.outbound_link (allowed_domain);

-- Dış tıklama (OUT-02 AC2). Aylık bölümlü; 13 ay sonra bölüm düşürülür (41 §15). Ekle-yalnız kayıt
-- tablolarından dışarıya FK yoktur (41 §2 kural 5): bağlantı silinse de tıklama sayısı korunur.
-- IP, User-Agent ve yönlendiren URL tutulmaz. `user_id` ve `trip_id` yalnız analitik rızasıyla yazılır.
CREATE TABLE outbound.outbound_click (
  clicked_at   timestamptz NOT NULL DEFAULT now(),
  id           uuid        NOT NULL DEFAULT uuidv7(),
  link_id      uuid        NOT NULL,
  surface      text        NOT NULL,
  session_kind text        NOT NULL,
  user_id      uuid,
  trip_id      uuid,
  CONSTRAINT outbound_click_pk PRIMARY KEY (clicked_at, id),
  CONSTRAINT outbound_click_surface_ck CHECK (surface IN ('plan_card', 'plan_detail', 'place_page', 'trip_decision', 'share_page')),
  CONSTRAINT outbound_click_session_ck CHECK (session_kind IN ('anonymous', 'user', 'guest')),
  CONSTRAINT outbound_click_user_ck CHECK (user_id IS NULL OR session_kind = 'user'),
  CONSTRAINT outbound_click_trip_ck CHECK (trip_id IS NULL OR session_kind IN ('user', 'guest'))
) PARTITION BY RANGE (clicked_at);
CREATE INDEX outbound_click_link_idx ON outbound.outbound_click (link_id, clicked_at);

-- Yayın görünümü (41 §4.1 katman 2'nin dış bağlantı karşılığı). app_api temel tabloları göremez; bağlantı
-- yalnız şunlar birlikte sağlanırsa görünür ve yönlendirilir:
--   bağlantı etkin; alan adı onaylı, iptal edilmemiş ve bağlantı türüne izinli; tesis yayında (deneyimde
--   deneyim de); affiliate'te partner etkin; kanal bağlantısında kanal etkin, aynı tesisin ve URL kanal
--   değerinden türeyen biçimle birebir aynı (WhatsApp numarası, Instagram hesabı, web adresi).
-- URL istemciye verilmez; yalnız api yönlendirmede kullanır ve izinli alan adına karşı yeniden denetler.
CREATE VIEW outbound.v_published_link WITH (security_barrier = true) AS
SELECT l.id, p.id AS place_id, l.experience_id, l.contact_channel_id, l.kind, l.label, l.url, l.allowed_domain,
       l.template_kind, l.disclosure, pa.name AS partner_name, p.name AS place_name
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
  AND (l.partner_id IS NULL OR pa.status = 'active')
  AND (l.contact_channel_id IS NULL OR (
    c.id IS NOT NULL AND c.place_id = l.place_id AND l.url = CASE c.type
      WHEN 'whatsapp' THEN 'https://wa.me/' || substr(c.value, 2)
      WHEN 'instagram' THEN 'https://www.instagram.com/' || c.value || '/'
      WHEN 'website' THEN c.value
    END));

-- Bölüm bakımı outbound_click'i de kapsar (41 §16.2: izinli tablo listesi). DDL yetkisi rollere verilmez;
-- worker bu fonksiyonu günlük çağırır. Ekle-yalnız TRUNCATE tetikleyicisi yalnız platform tablolarına eklenir
-- (outbound_click 90. günde anonimleştirilir; ekle-yalnız değildir).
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
DROP VIEW outbound.v_published_link;
DROP TABLE outbound.outbound_click;
DROP TABLE outbound.outbound_link;
DROP TABLE outbound.affiliate_partner;
DROP TABLE outbound.allowed_domain;
DROP SCHEMA outbound;

CREATE OR REPLACE FUNCTION platform.ensure_monthly_partitions(months_ahead integer DEFAULT 3) RETURNS integer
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

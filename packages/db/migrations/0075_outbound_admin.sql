-- migrate:up
-- Dış bağlantı ve affiliate yönetimi (ADM-05; OUT-01, OUT-02, PLC-03; A-13; G-37). Tablolar 0007'de; burada panelin yazma yolu.
-- Kontroller: EXT-01, AZ-04, AZ-05, BUS-01, BUS-02, LOG-01.
--
-- 1. İzinli alan adı dört gözle: isteyen `outbound.domain_request` satırı açar, başka biri onaylayınca `allowed_domain`
--    satırı oluşur. İptal tek kişiyle (güvenli yön) ama yeniden doğrulamayla: bir alan adı çok bağlantı kapatabilir.
-- 2. Partnerin alan adı listesi (`partner_domain`): affiliate bağlantı yalnız partnerin kendi listesindeki ve onaylı alan
--    adına kaydedilir. Yayın görünümü aynı kuralı yeniden uygular; liste daralınca kalan bağlantılar kapanır.
-- 3. Takip parametresi (`affiliate_partner.tracking_query`, ör. `pid=…&mcid=…`): affiliate kimliği bağlantıya elle yazılmaz,
--    yönlendirmede eklenir. Kimlik değişince bütün bağlantılar yeni kimlikle çıkar. Sır değildir: adreste görünür.
-- 4. Partner, şartları okunduğu gün yazılmadan etkinleşmez (`terms_reviewed_at`).
-- 5. Kanal bağlantıları (WhatsApp, Instagram, web sitesi) iletişim bilgisinden gelir (0072) ve buradan değişmez. Elle eklenen
--    bağlantı `wa.me` ve `instagram.com` adresine açılamaz: numara ve hesap değişikliği onaydan kaçmasın (BUS-01).
-- 6. Panel temel tabloları göremez: yazma migrator sahipli fonksiyonlarla (aktör oturumdan), okuma `v_admin_*`
--    görünümleriyle. Tıklama yalnız sayıdır; kullanıcı ve plan kimliği panele açılmaz.

-- 1. Alan adı isteği.
CREATE TABLE outbound.domain_request (
  id                    uuid        NOT NULL DEFAULT uuidv7(),
  domain                text        NOT NULL,
  purpose               text        NOT NULL,
  partner_id            uuid        REFERENCES outbound.affiliate_partner (id) ON DELETE SET NULL,
  note                  text,
  status                text        NOT NULL DEFAULT 'pending',
  requested_by_admin_id uuid        NOT NULL REFERENCES identity.admin_user (id),
  requested_at          timestamptz NOT NULL DEFAULT now(),
  decided_by_admin_id   uuid        REFERENCES identity.admin_user (id),
  decided_at            timestamptz,
  decision_note         text,
  CONSTRAINT domain_request_pk PRIMARY KEY (id),
  CONSTRAINT domain_request_format_ck CHECK (
    char_length(domain) <= 253
    AND domain ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,63}|xn--[a-z0-9-]{1,59})$'),
  -- `com.tr`, `co.uk` gibi herkesin kayıt açabildiği uzantı izinli listeye giremez: altındaki her site izinli olurdu.
  CONSTRAINT domain_request_suffix_ck CHECK (
    domain !~ '^(com|co|net|org|gov|edu|gen|web|bel|biz|info|name|tv|tel|av|dr|pol|mil|k12|bbs|kep|ac|or|ne|go|gob|nom)\.[a-z]{2}$'),
  CONSTRAINT domain_request_purpose_ck CHECK (purpose IN ('direct', 'affiliate')),
  CONSTRAINT domain_request_partner_ck CHECK (partner_id IS NULL OR purpose = 'affiliate'),
  CONSTRAINT domain_request_note_ck CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 500),
  CONSTRAINT domain_request_status_ck CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
  CONSTRAINT domain_request_decision_ck CHECK (
    (status = 'pending') = (decided_at IS NULL) AND (decided_at IS NULL) = (decided_by_admin_id IS NULL)
    AND (status <> 'rejected' OR decision_note IS NOT NULL)),
  CONSTRAINT domain_request_decision_note_ck CHECK (decision_note IS NULL OR char_length(decision_note) BETWEEN 1 AND 500),
  CONSTRAINT domain_request_four_eyes_ck CHECK (
    status NOT IN ('approved', 'rejected') OR decided_by_admin_id <> requested_by_admin_id)
);
CREATE UNIQUE INDEX domain_request_pending_uq ON outbound.domain_request (domain, purpose) WHERE status = 'pending';
CREATE INDEX domain_request_list_idx ON outbound.domain_request (requested_at DESC, id DESC);
CREATE INDEX domain_request_partner_idx ON outbound.domain_request (partner_id) WHERE partner_id IS NOT NULL;

-- 2. Partnerin alan adları. Onay durumu burada değil `allowed_domain`dedir.
CREATE TABLE outbound.partner_domain (
  partner_id uuid        NOT NULL REFERENCES outbound.affiliate_partner (id) ON DELETE CASCADE,
  domain     text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT partner_domain_pk PRIMARY KEY (partner_id, domain),
  CONSTRAINT partner_domain_format_ck CHECK (
    char_length(domain) <= 253
    AND domain ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,63}|xn--[a-z0-9-]{1,59})$')
);
CREATE INDEX partner_domain_domain_idx ON outbound.partner_domain (domain);
INSERT INTO outbound.partner_domain (partner_id, domain)
SELECT DISTINCT partner_id, allowed_domain FROM outbound.outbound_link WHERE partner_id IS NOT NULL;

-- 3–4. Takip parametresi ve şart okuma günü.
ALTER TABLE outbound.affiliate_partner ADD COLUMN tracking_query text;
ALTER TABLE outbound.affiliate_partner ADD CONSTRAINT affiliate_partner_tracking_ck CHECK (
  tracking_query IS NULL OR (char_length(tracking_query) <= 300
    AND tracking_query ~ '^[A-Za-z0-9_.~-]{1,60}=[A-Za-z0-9_.~%-]{1,120}(&[A-Za-z0-9_.~-]{1,60}=[A-Za-z0-9_.~%-]{1,120}){0,9}$'));
ALTER TABLE outbound.affiliate_partner ADD CONSTRAINT affiliate_partner_terms_ck CHECK (
  status <> 'active' OR terms_reviewed_at IS NOT NULL);
CREATE INDEX outbound_link_list_idx ON outbound.outbound_link (created_at DESC, id DESC);

-- Yayın görünümü: affiliate bağlantının alan adı partnerin listesinde olmalı; takip parametresi eklendi.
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

-- 6. Panelin okuduğu görünümler. `state = 'live'` yayın görünümünün kendisinden gelir; diğerleri bağlantının neden
-- görünmediğini söyler (ilk engel).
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

CREATE VIEW outbound.v_admin_partner WITH (security_barrier = true) AS
SELECT pa.id, pa.code, pa.name, pa.disclosure_text, pa.status, pa.terms_reviewed_at, pa.tracking_query, pa.created_at,
       pa.updated_at, pa.version,
       (SELECT coalesce(jsonb_agg(jsonb_build_object(
                 'domain', pd.domain,
                 'state', CASE
                   WHEN d.approved_by_admin_id IS NOT NULL AND d.revoked_at IS NULL AND d.purpose IN ('affiliate', 'both') THEN 'approved'
                   WHEN EXISTS (SELECT 1 FROM outbound.domain_request r
                                 WHERE r.domain = pd.domain AND r.purpose = 'affiliate' AND r.status = 'pending') THEN 'pending'
                   WHEN d.revoked_at IS NOT NULL THEN 'revoked'
                   ELSE 'not_approved' END,
                 'activeLinkCount', (SELECT count(*) FROM outbound.outbound_link l
                                      WHERE l.partner_id = pa.id AND l.allowed_domain = pd.domain AND l.status = 'active'))
               ORDER BY pd.domain), '[]'::jsonb)
          FROM outbound.partner_domain pd LEFT JOIN outbound.allowed_domain d ON d.domain = pd.domain
         WHERE pd.partner_id = pa.id) AS domains,
       (SELECT count(*) FROM outbound.outbound_link l WHERE l.partner_id = pa.id AND l.status = 'active')::integer AS active_links,
       (SELECT count(*) FROM outbound.outbound_click k JOIN outbound.outbound_link l ON l.id = k.link_id
         WHERE l.partner_id = pa.id AND k.clicked_at >= now() - interval '30 days')::integer AS clicks_30d
  FROM outbound.affiliate_partner pa;

CREATE VIEW outbound.v_admin_domain WITH (security_barrier = true) AS
SELECT d.domain, d.purpose,
       CASE WHEN d.revoked_at IS NOT NULL THEN 'revoked' WHEN d.approved_by_admin_id IS NULL THEN 'not_approved' ELSE 'approved' END AS state,
       d.added_by_admin_id, d.approved_by_admin_id, d.created_at, d.revoked_at,
       (SELECT count(*) FROM outbound.outbound_link l WHERE l.allowed_domain = d.domain AND l.status = 'active')::integer AS active_links,
       (SELECT coalesce(jsonb_agg(jsonb_build_object('id', pa.id, 'name', pa.name) ORDER BY pa.name, pa.id), '[]'::jsonb)
          FROM outbound.partner_domain pd JOIN outbound.affiliate_partner pa ON pa.id = pd.partner_id
         WHERE pd.domain = d.domain) AS partners
  FROM outbound.allowed_domain d;

-- Hedefin bağlı olduğu izinli alan adı (en uzun eşleşme); yoksa NULL ve bağlantı kaydedilmez (EXT-01, ADM-05 AC2).
CREATE FUNCTION outbound.match_domain(p_url text, p_kind text, p_partner uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT d.domain
    FROM outbound.allowed_domain d
   CROSS JOIN (SELECT lower(substring(p_url FROM '^https://([^/:?#]+)')) AS host) h
   WHERE d.approved_by_admin_id IS NOT NULL AND d.revoked_at IS NULL AND (d.purpose = 'both' OR d.purpose = p_kind)
     AND (h.host = d.domain OR h.host LIKE '%.' || d.domain)
     AND (p_partner IS NULL OR EXISTS (
       SELECT 1 FROM outbound.partner_domain pd WHERE pd.partner_id = p_partner AND pd.domain = d.domain))
   ORDER BY char_length(d.domain) DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION outbound.match_domain(text, text, uuid) FROM PUBLIC;

-- Partnere yeni eklenen alan adları için onay isteği. Reddedilmiş ya da iptal edilmiş alan adı, partnerin başka bir alanı
-- düzenlendi diye yeniden istenmez.
CREATE FUNCTION outbound.request_partner_domains(p_actor uuid, p_partner uuid, p_domains text[], p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r record;
BEGIN
  FOR r IN
    INSERT INTO outbound.domain_request (domain, purpose, partner_id, requested_by_admin_id)
    SELECT pd.domain, 'affiliate', p_partner, p_actor
      FROM outbound.partner_domain pd
     WHERE pd.partner_id = p_partner AND pd.domain = ANY (p_domains)
       AND NOT EXISTS (SELECT 1 FROM outbound.allowed_domain d
                        WHERE d.domain = pd.domain AND d.approved_by_admin_id IS NOT NULL AND d.revoked_at IS NULL
                          AND d.purpose IN ('affiliate', 'both'))
     ORDER BY pd.domain
    ON CONFLICT (domain, purpose) WHERE status = 'pending' DO NOTHING
    RETURNING id, domain
  LOOP
    PERFORM identity.admin_audit(p_actor, 'outbound.allowed_domain.request', 'domain_request', r.id, 'success', NULL, NULL,
      jsonb_build_object('domain', r.domain, 'purpose', 'affiliate', 'partnerId', p_partner), p_request_id, p_peer_ip);
  END LOOP;
END
$$;
REVOKE ALL ON FUNCTION outbound.request_partner_domains(uuid, uuid, text[], text, inet) FROM PUBLIC;

CREATE FUNCTION outbound.partner_state(p_partner uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('name', pa.name, 'active', pa.status = 'active', 'disclosure', pa.disclosure_text, 'trackingQuery', pa.tracking_query,
           'termsReviewedAt', pa.terms_reviewed_at, 'version', pa.version,
           'domains', (SELECT coalesce(jsonb_agg(pd.domain ORDER BY pd.domain), '[]'::jsonb)
                         FROM outbound.partner_domain pd WHERE pd.partner_id = pa.id))
    FROM outbound.affiliate_partner pa WHERE pa.id = p_partner
$$;
REVOKE ALL ON FUNCTION outbound.partner_state(uuid) FROM PUBLIC;

-- Partner ekleme ve düzenleme (yalnız admin). Yeni alan adları onay bekler; partner etkin olsa da o bağlantılar açılmaz.
CREATE FUNCTION outbound.admin_create_partner(p_session_id uuid, p_code text, p_name text, p_disclosure text, p_tracking text,
  p_domains text[], p_active boolean, p_terms_reviewed boolean, p_request_id text, p_peer_ip inet) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['admin']);
  v_id uuid;
BEGIN
  IF p_active AND NOT p_terms_reviewed THEN
    RAISE EXCEPTION 'precondition:partner_terms' USING ERRCODE = '22023';
  END IF;
  INSERT INTO outbound.affiliate_partner (code, name, disclosure_text, tracking_query, status, terms_reviewed_at)
  VALUES (p_code, p_name, p_disclosure, p_tracking, CASE WHEN p_active THEN 'active' ELSE 'paused' END,
          CASE WHEN p_terms_reviewed THEN now() END)
  RETURNING id INTO v_id;
  INSERT INTO outbound.partner_domain (partner_id, domain) SELECT DISTINCT v_id, x FROM unnest(p_domains) x;
  PERFORM identity.admin_audit(v_actor, 'outbound.partner.create', 'affiliate_partner', v_id, 'success', NULL, NULL,
    outbound.partner_state(v_id), p_request_id, p_peer_ip);
  PERFORM outbound.request_partner_domains(v_actor, v_id, p_domains, p_request_id, p_peer_ip);
  RETURN v_id;
END
$$;
REVOKE ALL ON FUNCTION outbound.admin_create_partner(uuid, text, text, text, text, text[], boolean, boolean, text, inet) FROM PUBLIC;

-- NULL gönderilen alan değişmez; takip parametresi boş metinle kaldırılır. Kapanan bağlantı sayısını döner.
CREATE FUNCTION outbound.admin_update_partner(p_session_id uuid, p_partner uuid, p_name text, p_disclosure text, p_tracking text,
  p_domains text[], p_active boolean, p_terms_reviewed boolean, p_version integer, p_request_id text, p_peer_ip inet) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['admin']);
  pa outbound.affiliate_partner%ROWTYPE;
  v_before jsonb;
  v_status text;
  v_terms timestamptz;
  v_closed integer := 0;
  v_added text[] := '{}';
BEGIN
  SELECT * INTO pa FROM outbound.affiliate_partner WHERE id = p_partner FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'partner not found' USING ERRCODE = 'P0002';
  END IF;
  IF pa.version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  v_before := outbound.partner_state(p_partner);
  v_terms := CASE WHEN p_terms_reviewed THEN now() ELSE pa.terms_reviewed_at END;
  v_status := CASE WHEN p_active IS NULL THEN pa.status WHEN p_active THEN 'active' ELSE 'paused' END;
  IF v_status = 'active' AND v_terms IS NULL THEN
    RAISE EXCEPTION 'precondition:partner_terms' USING ERRCODE = '22023';
  END IF;
  IF p_domains IS NOT NULL THEN
    DELETE FROM outbound.partner_domain WHERE partner_id = p_partner AND domain <> ALL (p_domains);
    WITH added AS (
      INSERT INTO outbound.partner_domain (partner_id, domain) SELECT DISTINCT p_partner, x FROM unnest(p_domains) x
        ON CONFLICT DO NOTHING RETURNING domain)
    SELECT coalesce(array_agg(domain), '{}') INTO v_added FROM added;
    UPDATE outbound.outbound_link SET status = 'disabled', updated_at = now(), version = version + 1
     WHERE partner_id = p_partner AND status = 'active' AND allowed_domain <> ALL (p_domains);
    GET DIAGNOSTICS v_closed = ROW_COUNT;
    -- Bu partner için açılmış ama artık gerekmeyen onay isteği kapanır.
    UPDATE outbound.domain_request SET status = 'withdrawn', decided_by_admin_id = v_actor, decided_at = now()
     WHERE partner_id = p_partner AND status = 'pending' AND domain <> ALL (p_domains);
  END IF;
  UPDATE outbound.affiliate_partner SET name = coalesce(p_name, name), disclosure_text = coalesce(p_disclosure, disclosure_text),
      tracking_query = CASE WHEN p_tracking IS NULL THEN tracking_query ELSE nullif(p_tracking, '') END,
      status = v_status, terms_reviewed_at = v_terms, updated_at = now(), version = version + 1
   WHERE id = p_partner;
  -- Açıklama metni bağlantıda da durur (yayın görünümü oradan okur); eski metin sitede kalmasın.
  IF p_disclosure IS NOT NULL AND p_disclosure <> pa.disclosure_text THEN
    UPDATE outbound.outbound_link SET disclosure = p_disclosure, updated_at = now() WHERE partner_id = p_partner;
  END IF;
  PERFORM identity.admin_audit(v_actor, 'outbound.partner.update', 'affiliate_partner', p_partner, 'success', NULL, v_before,
    outbound.partner_state(p_partner) || jsonb_build_object('closedLinks', v_closed), p_request_id, p_peer_ip);
  PERFORM outbound.request_partner_domains(v_actor, p_partner, v_added, p_request_id, p_peer_ip);
  RETURN v_closed;
END
$$;
REVOKE ALL ON FUNCTION outbound.admin_update_partner(uuid, uuid, text, text, text, text[], boolean, boolean, integer, text, inet) FROM PUBLIC;

-- Alan adı isteği. Affiliate istekleri partner formundan kendiliğinden açılır; reddedilen ya da iptal edilen alan adı
-- buradan yeniden istenir.
CREATE FUNCTION outbound.admin_request_domain(p_session_id uuid, p_domain text, p_purpose text, p_note text, p_request_id text,
  p_peer_ip inet) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_editor', 'ops_verifier', 'admin']);
  v_id uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM outbound.allowed_domain d
              WHERE d.domain = p_domain AND d.approved_by_admin_id IS NOT NULL AND d.revoked_at IS NULL
                AND (d.purpose = 'both' OR d.purpose = p_purpose)) THEN
    RAISE EXCEPTION 'invalid-state:domain_already_allowed' USING ERRCODE = '55000';
  END IF;
  INSERT INTO outbound.domain_request (domain, purpose, note, requested_by_admin_id)
  VALUES (p_domain, p_purpose, p_note, v_actor) RETURNING id INTO v_id;
  PERFORM identity.admin_audit(v_actor, 'outbound.allowed_domain.request', 'domain_request', v_id, 'success', p_note, NULL,
    jsonb_build_object('domain', p_domain, 'purpose', p_purpose), p_request_id, p_peer_ip);
  RETURN v_id;
END
$$;
REVOKE ALL ON FUNCTION outbound.admin_request_domain(uuid, text, text, text, text, inet) FROM PUBLIC;

-- Karar: onay ve red isteyenden başka bir doğrulayıcı ya da admin'in (AZ-04); geri çekme yalnız isteyenin.
CREATE FUNCTION outbound.admin_decide_domain(p_session_id uuid, p_request uuid, p_action text, p_note text, p_request_id text,
  p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id,
    CASE p_action WHEN 'withdraw' THEN ARRAY['ops_editor', 'ops_verifier', 'admin'] ELSE ARRAY['ops_verifier', 'admin'] END);
  r outbound.domain_request%ROWTYPE;
  v_before jsonb;
BEGIN
  IF p_action NOT IN ('approve', 'reject', 'withdraw') THEN
    RAISE EXCEPTION 'unknown action' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM outbound.domain_request WHERE id = p_request FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'domain request not found' USING ERRCODE = 'P0002';
  END IF;
  IF r.status <> 'pending' THEN
    RAISE EXCEPTION 'invalid-state:domain_request_%', r.status USING ERRCODE = '55000';
  END IF;
  IF p_action = 'withdraw' AND v_actor <> r.requested_by_admin_id THEN
    RAISE EXCEPTION 'not-submitter' USING ERRCODE = '42501';
  END IF;
  IF p_action <> 'withdraw' AND v_actor = r.requested_by_admin_id THEN
    RAISE EXCEPTION 'four-eyes-violation' USING ERRCODE = '42501';
  END IF;
  UPDATE outbound.domain_request SET decided_by_admin_id = v_actor, decided_at = now(), decision_note = p_note,
      status = CASE p_action WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'withdrawn' END
   WHERE id = r.id;
  IF p_action = 'approve' THEN
    SELECT to_jsonb(d) INTO v_before FROM outbound.allowed_domain d WHERE d.domain = r.domain FOR UPDATE;
    -- Etkin alan adında kullanım genişler (`both`); iptal edilmiş ya da onaysız satır yalnız istenen kullanımla açılır.
    INSERT INTO outbound.allowed_domain AS d (domain, purpose, added_by_admin_id, approved_by_admin_id)
    VALUES (r.domain, r.purpose, r.requested_by_admin_id, v_actor)
    ON CONFLICT (domain) DO UPDATE SET
      purpose = CASE WHEN d.revoked_at IS NOT NULL OR d.approved_by_admin_id IS NULL OR d.purpose = EXCLUDED.purpose THEN EXCLUDED.purpose ELSE 'both' END,
      added_by_admin_id = EXCLUDED.added_by_admin_id, approved_by_admin_id = EXCLUDED.approved_by_admin_id, revoked_at = NULL;
    PERFORM identity.admin_audit(v_actor, 'outbound.allowed_domain.add', 'domain_request', r.id, 'success', p_note, v_before,
      (SELECT to_jsonb(d) FROM outbound.allowed_domain d WHERE d.domain = r.domain), p_request_id, p_peer_ip);
  ELSE
    PERFORM identity.admin_audit(v_actor, 'outbound.allowed_domain.' || p_action, 'domain_request', r.id, 'success', p_note, NULL,
      jsonb_build_object('domain', r.domain, 'purpose', r.purpose), p_request_id, p_peer_ip);
  END IF;
END
$$;
REVOKE ALL ON FUNCTION outbound.admin_decide_domain(uuid, uuid, text, text, text, inet) FROM PUBLIC;

-- İptal: alan adındaki bütün bağlantılar sitede kapanır (bağlantı satırları değişmez). Toplu etki: yeniden doğrulama ister.
CREATE FUNCTION outbound.admin_revoke_domain(p_session_id uuid, p_domain text, p_reason text, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_verifier', 'admin']);
  v_revoked timestamptz;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM identity.admin_session s WHERE s.id = p_session_id AND s.last_reauth_at >= now() - interval '5 minutes') THEN
    RAISE EXCEPTION 'reauth-required' USING ERRCODE = '42501';
  END IF;
  SELECT revoked_at INTO v_revoked FROM outbound.allowed_domain WHERE domain = p_domain FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'domain not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_revoked IS NOT NULL THEN
    RAISE EXCEPTION 'invalid-state:domain_revoked' USING ERRCODE = '55000';
  END IF;
  UPDATE outbound.allowed_domain SET revoked_at = now() WHERE domain = p_domain;
  PERFORM identity.admin_audit(v_actor, 'outbound.allowed_domain.revoke', 'allowed_domain', NULL, 'success', p_reason, NULL,
    jsonb_build_object('domain', p_domain, 'activeLinks', (
      SELECT count(*) FROM outbound.outbound_link l WHERE l.allowed_domain = p_domain AND l.status = 'active')), p_request_id, p_peer_ip);
END
$$;
REVOKE ALL ON FUNCTION outbound.admin_revoke_domain(uuid, text, text, text, inet) FROM PUBLIC;

-- Hedefin alan adı; elle eklenen bağlantıda kanal adresleri (numara, hesap) kabul edilmez.
CREATE FUNCTION outbound.link_domain(p_url text, p_kind text, p_partner uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_domain text := outbound.match_domain(p_url, p_kind, p_partner);
BEGIN
  IF v_domain IS NULL THEN
    RAISE EXCEPTION 'precondition:%', CASE p_kind WHEN 'affiliate' THEN 'link_domain_partner' ELSE 'link_domain' END USING ERRCODE = '22023';
  END IF;
  IF v_domain IN ('wa.me', 'instagram.com') THEN
    RAISE EXCEPTION 'precondition:link_channel_domain' USING ERRCODE = '22023';
  END IF;
  RETURN v_domain;
END
$$;
REVOKE ALL ON FUNCTION outbound.link_domain(text, text, uuid) FROM PUBLIC;

CREATE FUNCTION outbound.link_state(p_link uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('placeId', coalesce(l.place_id, e.place_id), 'experienceId', l.experience_id, 'kind', l.kind,
           'partnerId', l.partner_id, 'label', l.label, 'url', l.url, 'active', l.status = 'active', 'version', l.version)
    FROM outbound.outbound_link l LEFT JOIN catalog.experience e ON e.id = l.experience_id WHERE l.id = p_link
$$;
REVOKE ALL ON FUNCTION outbound.link_state(uuid) FROM PUBLIC;

CREATE FUNCTION outbound.admin_create_link(p_session_id uuid, p_place uuid, p_experience uuid, p_kind text, p_partner uuid,
  p_label text, p_url text, p_request_id text, p_peer_ip inet) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_editor', 'ops_verifier']);
  v_status text;
  v_disclosure text;
  v_id uuid;
BEGIN
  SELECT p.status INTO v_status FROM catalog.place p
   WHERE p.id = coalesce(p_place, (SELECT e.place_id FROM catalog.experience e WHERE e.id = p_experience));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'precondition:%', CASE WHEN p_place IS NULL THEN 'link_experience' ELSE 'link_place' END USING ERRCODE = '22023';
  END IF;
  IF v_status = 'archived' THEN
    RAISE EXCEPTION 'invalid-state:place_archived' USING ERRCODE = '55000';
  END IF;
  IF p_kind = 'affiliate' THEN
    -- Partner satırı kilitlenir: aynı anda daraltılan alan adı listesiyle yarışmaz.
    SELECT disclosure_text INTO v_disclosure FROM outbound.affiliate_partner WHERE id = p_partner FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'precondition:link_partner' USING ERRCODE = '22023';
    END IF;
  END IF;
  INSERT INTO outbound.outbound_link (place_id, experience_id, kind, partner_id, label, url, allowed_domain, disclosure, created_by_admin_id)
  VALUES (p_place, p_experience, p_kind, p_partner, p_label, p_url, outbound.link_domain(p_url, p_kind, p_partner), v_disclosure, v_actor)
  RETURNING id INTO v_id;
  PERFORM identity.admin_audit(v_actor, 'outbound.link.create', 'outbound_link', v_id, 'success', NULL, NULL,
    outbound.link_state(v_id), p_request_id, p_peer_ip);
  RETURN v_id;
END
$$;
REVOKE ALL ON FUNCTION outbound.admin_create_link(uuid, uuid, uuid, text, uuid, text, text, text, inet) FROM PUBLIC;

-- Satırı kilitler; kanal bağlantısı ve eski sürüm reddedilir.
CREATE FUNCTION outbound.lock_manual_link(p_link uuid, p_version integer) RETURNS outbound.outbound_link
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  l outbound.outbound_link%ROWTYPE;
BEGIN
  SELECT * INTO l FROM outbound.outbound_link WHERE id = p_link FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'link not found' USING ERRCODE = 'P0002';
  END IF;
  IF l.contact_channel_id IS NOT NULL THEN
    RAISE EXCEPTION 'invalid-state:link_channel' USING ERRCODE = '55000';
  END IF;
  IF l.version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  RETURN l;
END
$$;
REVOKE ALL ON FUNCTION outbound.lock_manual_link(uuid, integer) FROM PUBLIC;

-- NULL gönderilen alan değişmez. Adres değişince ve bağlantı açılırken alan adı kuralı yeniden aranır; kapatma her zaman olur.
CREATE FUNCTION outbound.admin_update_link(p_session_id uuid, p_link uuid, p_label text, p_url text, p_active boolean,
  p_version integer, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_editor', 'ops_verifier']);
  l outbound.outbound_link%ROWTYPE;
  v_before jsonb;
  v_status text;
  v_url text;
BEGIN
  -- Kilit sırası partner güncellemesiyle aynı: önce partner, sonra bağlantı.
  PERFORM 1 FROM outbound.affiliate_partner WHERE id = (SELECT partner_id FROM outbound.outbound_link WHERE id = p_link) FOR SHARE;
  l := outbound.lock_manual_link(p_link, p_version);
  v_before := outbound.link_state(p_link);
  v_status := CASE WHEN p_active IS NULL THEN l.status WHEN p_active THEN 'active' ELSE 'disabled' END;
  v_url := coalesce(p_url, l.url);
  IF (coalesce(p_label, l.label), v_url, v_status) IS NOT DISTINCT FROM (l.label, l.url, l.status) THEN
    RETURN;
  END IF;
  UPDATE outbound.outbound_link SET label = coalesce(p_label, label), url = v_url, status = v_status,
      allowed_domain = CASE WHEN v_url <> l.url OR (v_status = 'active' AND l.status <> 'active')
                            THEN outbound.link_domain(v_url, l.kind, l.partner_id) ELSE allowed_domain END,
      updated_at = now(), version = version + 1
   WHERE id = p_link;
  PERFORM identity.admin_audit(v_actor, 'outbound.link.update', 'outbound_link', p_link, 'success', NULL, v_before,
    outbound.link_state(p_link), p_request_id, p_peer_ip);
END
$$;
REVOKE ALL ON FUNCTION outbound.admin_update_link(uuid, uuid, text, text, boolean, integer, text, inet) FROM PUBLIC;

-- Silme: eski `/r` token'ları 404'e düşer; tıklama sayıları kalır (FK yok).
CREATE FUNCTION outbound.admin_delete_link(p_session_id uuid, p_link uuid, p_version integer, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_editor', 'ops_verifier']);
  v_before jsonb;
BEGIN
  PERFORM outbound.lock_manual_link(p_link, p_version);
  v_before := outbound.link_state(p_link);
  DELETE FROM outbound.outbound_link WHERE id = p_link;
  PERFORM identity.admin_audit(v_actor, 'outbound.link.delete', 'outbound_link', p_link, 'success', NULL, v_before, NULL, p_request_id, p_peer_ip);
END
$$;
REVOKE ALL ON FUNCTION outbound.admin_delete_link(uuid, uuid, integer, text, inet) FROM PUBLIC;

-- migrate:down
DROP FUNCTION outbound.admin_delete_link(uuid, uuid, integer, text, inet);
DROP FUNCTION outbound.admin_update_link(uuid, uuid, text, text, boolean, integer, text, inet);
DROP FUNCTION outbound.lock_manual_link(uuid, integer);
DROP FUNCTION outbound.admin_create_link(uuid, uuid, uuid, text, uuid, text, text, text, inet);
DROP FUNCTION outbound.link_state(uuid);
DROP FUNCTION outbound.link_domain(text, text, uuid);
DROP FUNCTION outbound.admin_revoke_domain(uuid, text, text, text, inet);
DROP FUNCTION outbound.admin_decide_domain(uuid, uuid, text, text, text, inet);
DROP FUNCTION outbound.admin_request_domain(uuid, text, text, text, text, inet);
DROP FUNCTION outbound.admin_update_partner(uuid, uuid, text, text, text, text[], boolean, boolean, integer, text, inet);
DROP FUNCTION outbound.admin_create_partner(uuid, text, text, text, text, text[], boolean, boolean, text, inet);
DROP FUNCTION outbound.partner_state(uuid);
DROP FUNCTION outbound.request_partner_domains(uuid, uuid, text[], text, inet);
DROP FUNCTION outbound.match_domain(text, text, uuid);
DROP VIEW outbound.v_admin_domain;
DROP VIEW outbound.v_admin_partner;
DROP VIEW outbound.v_admin_link;
-- Sütun kaldırıldığı için görünüm yeniden kurulur; app_api'nin okuma yetkisi rollback-grants/0075.sql'de.
DROP VIEW outbound.v_published_link;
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
DROP INDEX outbound.outbound_link_list_idx;
ALTER TABLE outbound.affiliate_partner DROP CONSTRAINT affiliate_partner_terms_ck, DROP CONSTRAINT affiliate_partner_tracking_ck,
  DROP COLUMN tracking_query;
DROP TABLE outbound.partner_domain;
DROP TABLE outbound.domain_request;

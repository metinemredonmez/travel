-- migrate:up
-- Panel güvenlik incelemesinin düzeltmeleri (G-122; ADM-04…ADM-12, ADM-17, ADM-18). Değişen fonksiyonlar son tanımlarından alındı.
-- Kontroller: EXT-01, BUS-01, BUS-02, BUS-05, AZ-05, SES-03, LOG-02, LOG-03, RES-01.

-- ---- 1. İzinli alan adları (EXT-01, BUS-01) ----

-- İletişim kanalından gelen alan adı yalnız kanalın kendi bağlantısını açar. Bir tesisin web sitesi paylaşılan bir barındırıcıdaysa
-- (ör. site kurma hizmeti) aynı adrese tek kişiyle elle bağlantı eklenemez; bunun için ayrı alan adı isteği gerekir.
ALTER TABLE outbound.allowed_domain
  ADD COLUMN channel boolean NOT NULL DEFAULT false,
  DROP CONSTRAINT allowed_domain_purpose_ck,
  ADD CONSTRAINT allowed_domain_purpose_ck CHECK (purpose IN ('direct', 'affiliate', 'both', 'channel')),
  ADD CONSTRAINT allowed_domain_channel_ck CHECK (purpose <> 'channel' OR channel);
UPDATE outbound.allowed_domain d SET channel = true
 WHERE EXISTS (SELECT 1 FROM outbound.outbound_link l WHERE l.allowed_domain = d.domain AND l.contact_channel_id IS NOT NULL);
UPDATE outbound.allowed_domain d SET purpose = 'channel'
 WHERE d.channel AND d.purpose = 'direct'
   AND NOT EXISTS (SELECT 1 FROM outbound.domain_request r WHERE r.domain = d.domain AND r.purpose = 'direct' AND r.status = 'approved');
-- `com.tr` gibi herkesin kayıt açabildiği uzantı hangi yoldan gelirse gelsin izinli olamaz (0075'te yalnız istekte vardı).
UPDATE outbound.allowed_domain SET revoked_at = coalesce(revoked_at, now()) WHERE domain ~ '^(com|co|net|org|gov|edu|gen|web|bel|biz|info|name|tv|tel|av|dr|pol|mil|k12|bbs|kep|ac|or|ne|go|gob|nom)\.[a-z]{2}$';
ALTER TABLE outbound.allowed_domain ADD CONSTRAINT allowed_domain_suffix_ck CHECK (revoked_at IS NOT NULL OR domain !~ '^(com|co|net|org|gov|edu|gen|web|bel|biz|info|name|tv|tel|av|dr|pol|mil|k12|bbs|kep|ac|or|ne|go|gob|nom)\.[a-z]{2}$');

CREATE OR REPLACE VIEW outbound.v_published_link WITH (security_barrier = true) AS
SELECT l.id, p.id AS place_id, l.experience_id, l.contact_channel_id, l.kind, l.label, l.url, l.allowed_domain,
       l.template_kind, l.disclosure, pa.name AS partner_name, p.name AS place_name,
       CASE WHEN pp.id IS NULL THEN pa.tracking_query END AS tracking_query
FROM outbound.outbound_link l
JOIN outbound.allowed_domain d
  ON d.domain = l.allowed_domain AND d.revoked_at IS NULL AND d.approved_by_admin_id IS NOT NULL
 AND (d.purpose = 'both' OR d.purpose = l.kind OR (d.channel AND l.contact_channel_id IS NOT NULL))
LEFT JOIN catalog.v_published_experience e ON e.id = l.experience_id
JOIN catalog.v_published_place p ON p.id = coalesce(l.place_id, e.place_id)
LEFT JOIN catalog.v_published_contact c ON c.id = l.contact_channel_id
LEFT JOIN outbound.affiliate_partner pa ON pa.id = l.partner_id
LEFT JOIN outbound.provider_product pp ON pp.link_id = l.id
WHERE l.status = 'active'
  -- İptal edilmiş alt alan adı, onaylı üst alan adıyla geri açılmaz.
  AND NOT EXISTS (SELECT 1 FROM outbound.allowed_domain x WHERE x.revoked_at IS NOT NULL AND char_length(x.domain) > char_length(d.domain) AND (l.url_host = x.domain OR l.url_host LIKE '%.' || x.domain))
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
         WHEN EXISTS (SELECT 1 FROM outbound.allowed_domain x WHERE x.revoked_at IS NOT NULL AND char_length(x.domain) >= char_length(d.domain) AND (l.url_host = x.domain OR l.url_host LIKE '%.' || x.domain)) THEN 'domain_revoked'
         WHEN d.approved_by_admin_id IS NULL OR NOT (d.purpose = 'both' OR d.purpose = l.kind OR (d.channel AND l.contact_channel_id IS NOT NULL)) THEN 'domain_not_approved'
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

CREATE OR REPLACE FUNCTION outbound.match_domain(p_url text, p_kind text, p_partner uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT d.domain
    FROM outbound.allowed_domain d
   CROSS JOIN (SELECT lower(substring(p_url FROM '^https://([^/:?#]+)')) AS host) h
   WHERE d.approved_by_admin_id IS NOT NULL AND d.revoked_at IS NULL AND (d.purpose = 'both' OR d.purpose = p_kind)
     AND (h.host = d.domain OR h.host LIKE '%.' || d.domain)
     AND (p_partner IS NULL OR EXISTS (
       SELECT 1 FROM outbound.partner_domain pd WHERE pd.partner_id = p_partner AND pd.domain = d.domain))
     AND NOT EXISTS (SELECT 1 FROM outbound.allowed_domain x
                      WHERE x.revoked_at IS NOT NULL AND char_length(x.domain) > char_length(d.domain)
                        AND (h.host = x.domain OR h.host LIKE '%.' || x.domain))
   ORDER BY char_length(d.domain) DESC LIMIT 1
$$;

CREATE OR REPLACE FUNCTION outbound.link_domain(p_url text, p_kind text, p_partner uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_domain text := outbound.match_domain(p_url, p_kind, p_partner);
  v_host text := lower(substring(p_url FROM '^https://([^/:?#]+)'));
BEGIN
  IF v_host ~ '(^|\.)(wa\.me|whatsapp\.com|instagram\.com)$' THEN
    RAISE EXCEPTION 'precondition:link_channel_domain' USING ERRCODE = '22023';
  END IF;
  IF v_domain IS NULL THEN
    RAISE EXCEPTION 'precondition:%', CASE p_kind WHEN 'affiliate' THEN 'link_domain_partner' ELSE 'link_domain' END USING ERRCODE = '22023';
  END IF;
  RETURN v_domain;
END
$$;

-- Dört göz, iki yetkili kişi demektir: karar anında isteyenin hesabı kapanmış ya da rolü alınmışsa istek onaylanamaz (AZ-05).
CREATE FUNCTION identity.admin_still_has_role(p_admin uuid, p_roles text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM identity.admin_user u JOIN identity.admin_role_assignment a ON a.admin_user_id = u.id
                  WHERE u.id = p_admin AND u.status = 'active' AND a.revoked_at IS NULL AND a.role = ANY (p_roles))
$$;
REVOKE ALL ON FUNCTION identity.admin_still_has_role(uuid, text[]) FROM PUBLIC;

CREATE OR REPLACE FUNCTION outbound.admin_decide_domain(p_session_id uuid, p_request uuid, p_action text, p_note text, p_request_id text,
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
  IF p_action = 'approve' AND NOT identity.admin_still_has_role(r.requested_by_admin_id, ARRAY['ops_editor', 'ops_verifier', 'admin']) THEN
    RAISE EXCEPTION 'invalid-state:requester_not_active' USING ERRCODE = '55000';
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
      purpose = CASE WHEN d.revoked_at IS NOT NULL OR d.approved_by_admin_id IS NULL OR d.purpose IN (EXCLUDED.purpose, 'channel') THEN EXCLUDED.purpose ELSE 'both' END,
      channel = d.channel AND d.revoked_at IS NULL,
      added_by_admin_id = EXCLUDED.added_by_admin_id, approved_by_admin_id = EXCLUDED.approved_by_admin_id, revoked_at = NULL;
    PERFORM identity.admin_audit(v_actor, 'outbound.allowed_domain.add', 'domain_request', r.id, 'success', p_note, v_before,
      (SELECT to_jsonb(d) FROM outbound.allowed_domain d WHERE d.domain = r.domain), p_request_id, p_peer_ip);
  ELSE
    PERFORM identity.admin_audit(v_actor, 'outbound.allowed_domain.' || p_action, 'domain_request', r.id, 'success', p_note, NULL,
      jsonb_build_object('domain', r.domain, 'purpose', r.purpose), p_request_id, p_peer_ip);
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION outbound.admin_update_partner(p_session_id uuid, p_partner uuid, p_name text, p_disclosure text, p_tracking text,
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
  -- Takip kimliği satışın kime yazılacağını belirler: değişmesi yeniden doğrulama ister (AZ-05, BUS-01).
  IF p_tracking IS NOT NULL AND nullif(p_tracking, '') IS DISTINCT FROM pa.tracking_query
     AND NOT EXISTS (SELECT 1 FROM identity.admin_session s WHERE s.id = p_session_id AND s.last_reauth_at >= now() - interval '5 minutes') THEN
    RAISE EXCEPTION 'reauth-required' USING ERRCODE = '42501';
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

CREATE OR REPLACE FUNCTION catalog.apply_place_document(p_place uuid, p_doc jsonb, p_submitter uuid, p_approver uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ext, pg_temp AS $$
DECLARE
  v_old   catalog.place%ROWTYPE;
  v_loc   geography;
  v_moved boolean;
  v_src   jsonb := p_doc -> 'sources';
  c       record;
  v_url   text;
  v_host  text;
BEGIN
  SELECT * INTO STRICT v_old FROM catalog.place WHERE id = p_place FOR UPDATE;
  v_loc := ST_SetSRID(ST_MakePoint((p_doc #>> '{location,lon}')::float8, (p_doc #>> '{location,lat}')::float8), 4326)::geography;
  v_moved := NOT ST_Equals(v_old.location::geometry, v_loc::geometry);

  UPDATE catalog.place SET
      name = p_doc ->> 'name',
      -- Yayımlanmış adres değişmez (dış bağlantılar); ilk yayında taslaktaki ad esas.
      slug = CASE WHEN v_old.published_at IS NULL THEN p_doc ->> 'slug' ELSE slug END,
      subtype = p_doc ->> 'subtype',
      district_id = (p_doc ->> 'districtId')::uuid,
      description = p_doc ->> 'description',
      address_text = p_doc ->> 'addressText',
      location = v_loc,
      pet_allowed = (p_doc #>> '{petPolicy,allowed}')::boolean,
      pet_max_count = (p_doc #>> '{petPolicy,maxCount}')::smallint,
      pet_max_weight_kg = (p_doc #>> '{petPolicy,maxWeightKg}')::smallint,
      pet_fee_kurus = (p_doc #>> '{petPolicy,feeKurus}')::bigint,
      pet_fee_basis = p_doc #>> '{petPolicy,feeBasis}',
      pet_notes = p_doc #>> '{petPolicy,notes}',
      pet_policy_observed_at = (v_src -> '/petPolicy' ->> 'observedAt')::timestamptz,
      capacity_total = (p_doc ->> 'capacityTotal')::smallint,
      water_body = p_doc #>> '{water,body}',
      distance_to_water_m = (p_doc #>> '{water,distanceM}')::integer,
      deposit_percent = (p_doc #>> '{bookingPolicy,depositPercent}')::smallint,
      deposit_due_days = (p_doc #>> '{bookingPolicy,depositDueDays}')::smallint,
      free_cancellation_days = (p_doc #>> '{bookingPolicy,freeCancellationDays}')::smallint,
      field_sources = v_src,
      updated_by_admin_id = p_submitter, updated_at = now(), version = version + 1
   WHERE id = p_place;

  DELETE FROM catalog.place_tag t WHERE t.place_id = p_place AND t.value AND NOT (p_doc -> 'tags') ? t.tag_code;
  INSERT INTO catalog.place_tag AS t (place_id, tag_code, value, source, observed_at, observed_by_admin_id)
  SELECT p_place, code, true, replace(v_src -> '/tags' ->> 'source', 'owner_document', 'owner_written'),
         (v_src -> '/tags' ->> 'observedAt')::timestamptz, p_submitter
    FROM jsonb_array_elements_text(p_doc -> 'tags') AS code
  ON CONFLICT (place_id, tag_code) DO UPDATE SET value = true, source = EXCLUDED.source,
    observed_at = EXCLUDED.observed_at, observed_by_admin_id = EXCLUDED.observed_by_admin_id;

  -- Üniteler: belgede olmayan arşivlenir (fiyat geçmişi kalır).
  UPDATE catalog.unit u SET status = 'archived', updated_at = now()
   WHERE u.place_id = p_place AND u.status <> 'archived'
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_doc -> 'units') x WHERE (x ->> 'id')::uuid = u.id);
  INSERT INTO catalog.unit AS u (id, place_id, name, unit_type, capacity_adults, capacity_children, count, source, status, version)
  SELECT (x ->> 'id')::uuid, p_place, x ->> 'name', x ->> 'unitType', (x ->> 'capacityAdults')::smallint,
         (x ->> 'capacityChildren')::smallint, (x ->> 'count')::smallint, x -> 'source', 'active', (x ->> 'version')::integer
    FROM jsonb_array_elements(p_doc -> 'units') x
  ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, unit_type = EXCLUDED.unit_type,
    capacity_adults = EXCLUDED.capacity_adults, capacity_children = EXCLUDED.capacity_children, count = EXCLUDED.count,
    source = EXCLUDED.source, status = 'active', version = EXCLUDED.version, updated_at = now()
    WHERE u.place_id = p_place;
  DELETE FROM catalog.unit_tag t USING jsonb_array_elements(p_doc -> 'units') x
   WHERE t.unit_id = (x ->> 'id')::uuid AND t.value AND NOT (x -> 'tags') ? t.tag_code;
  INSERT INTO catalog.unit_tag AS t (unit_id, tag_code, value, source, observed_at, observed_by_admin_id)
  SELECT (x ->> 'id')::uuid, code, true, replace(x #>> '{source,source}', 'owner_document', 'owner_written'),
         (x #>> '{source,observedAt}')::timestamptz, p_submitter
    FROM jsonb_array_elements(p_doc -> 'units') x, jsonb_array_elements_text(x -> 'tags') AS code
  ON CONFLICT (unit_id, tag_code) DO UPDATE SET value = true, source = EXCLUDED.source,
    observed_at = EXCLUDED.observed_at, observed_by_admin_id = EXCLUDED.observed_by_admin_id;

  -- Deneyimler.
  UPDATE catalog.experience e SET status = 'archived', updated_at = now()
   WHERE e.place_id = p_place AND e.status <> 'archived'
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_doc -> 'experiences') x WHERE (x ->> 'id')::uuid = e.id);
  INSERT INTO catalog.experience AS e (id, place_id, name, duration_min, min_age, source, status, version)
  SELECT (x ->> 'id')::uuid, p_place, x ->> 'name', (x ->> 'durationMin')::smallint, (x ->> 'minAge')::smallint,
         x -> 'source', 'active', (x ->> 'version')::integer
    FROM jsonb_array_elements(p_doc -> 'experiences') x
  ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, duration_min = EXCLUDED.duration_min, min_age = EXCLUDED.min_age,
    source = EXCLUDED.source, status = 'active', version = EXCLUDED.version, updated_at = now()
    WHERE e.place_id = p_place;
  DELETE FROM catalog.experience_tag t USING jsonb_array_elements(p_doc -> 'experiences') x
   WHERE t.experience_id = (x ->> 'id')::uuid AND t.value AND NOT (x -> 'tags') ? t.tag_code;
  INSERT INTO catalog.experience_tag AS t (experience_id, tag_code, value, source, observed_at, observed_by_admin_id)
  SELECT (x ->> 'id')::uuid, code, true, replace(x #>> '{source,source}', 'owner_document', 'owner_written'),
         (x #>> '{source,observedAt}')::timestamptz, p_submitter
    FROM jsonb_array_elements(p_doc -> 'experiences') x, jsonb_array_elements_text(x -> 'tags') AS code
  ON CONFLICT (experience_id, tag_code) DO UPDATE SET value = true, source = EXCLUDED.source,
    observed_at = EXCLUDED.observed_at, observed_by_admin_id = EXCLUDED.observed_by_admin_id;

  -- Sezon: belgede olmayan geçersiz sayılır.
  UPDATE catalog.season s SET superseded_at = now(), updated_at = now()
   WHERE s.root_place_id = p_place AND s.superseded_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_doc -> 'seasons') x WHERE (x ->> 'id')::uuid = s.id);
  INSERT INTO catalog.season AS s (id, subject_type, unit_id, experience_id, place_id, root_place_id, starts_on, ends_on,
    recurring_yearly, state, observed_at, source, observed_by_admin_id, version)
  SELECT (x ->> 'id')::uuid, x ->> 'subjectType',
         CASE x ->> 'subjectType' WHEN 'unit' THEN (x ->> 'subjectId')::uuid END,
         CASE x ->> 'subjectType' WHEN 'experience' THEN (x ->> 'subjectId')::uuid END,
         CASE x ->> 'subjectType' WHEN 'place' THEN (x ->> 'subjectId')::uuid END,
         p_place, (x ->> 'from')::date, (x ->> 'to')::date, (x ->> 'recurring')::boolean, x ->> 'state',
         (x ->> 'observedAt')::timestamptz, x ->> 'source', p_submitter, (x ->> 'version')::integer
    FROM jsonb_array_elements(p_doc -> 'seasons') x
  ON CONFLICT (id) DO UPDATE SET starts_on = EXCLUDED.starts_on, ends_on = EXCLUDED.ends_on,
    recurring_yearly = EXCLUDED.recurring_yearly, state = EXCLUDED.state, observed_at = EXCLUDED.observed_at,
    source = EXCLUDED.source, version = EXCLUDED.version, superseded_at = NULL, updated_at = now()
    WHERE s.root_place_id = p_place;

  -- İletişim: önce hepsi emekli, sonra belgedekiler etkin (iki kanalın değer değiştirmesi çakışmaz). Türün ilk kanalı
  -- birincildir.
  UPDATE catalog.contact_channel SET status = 'retired', is_primary = false, updated_at = now()
   WHERE place_id = p_place AND status = 'active';
  INSERT INTO catalog.contact_channel AS k (id, place_id, type, value, is_primary, display_order, verified_at, status, version)
  SELECT (x ->> 'id')::uuid, p_place, x ->> 'type', x ->> 'value',
         row_number() OVER (PARTITION BY x ->> 'type' ORDER BY ord) = 1, (ord - 1)::smallint,
         (x ->> 'verifiedAt')::timestamptz, 'active', (x ->> 'version')::integer
    FROM jsonb_array_elements(p_doc -> 'contactChannels') WITH ORDINALITY AS a (x, ord)
  ON CONFLICT (id) DO UPDATE SET value = EXCLUDED.value, is_primary = EXCLUDED.is_primary,
    display_order = EXCLUDED.display_order, verified_at = EXCLUDED.verified_at, status = 'active',
    version = EXCLUDED.version, updated_at = now()
    WHERE k.place_id = p_place;

  -- Kanalın yönlendirme bağlantısı (PLC-03 AC3, EXT-01). Alan adı dört gözle onaylanır: revizyonu gönderen ekler,
  -- onaylayan onaylar (farkta görür). Var olan alan adının onayı ve iptali değişmez.
  FOR c IN SELECT (x ->> 'id')::uuid AS id, x ->> 'type' AS type, x ->> 'value' AS value
             FROM jsonb_array_elements(p_doc -> 'contactChannels') x
            WHERE x ->> 'type' IN ('whatsapp', 'instagram', 'website')
  LOOP
    v_url := CASE c.type WHEN 'whatsapp' THEN 'https://wa.me/' || substr(c.value, 2)
                         WHEN 'instagram' THEN 'https://www.instagram.com/' || c.value || '/'
                         ELSE c.value END;
    v_host := lower(substring(v_url FROM '^https://([^/:?#]+)'));
    -- `www.com.tr` gibi bir adresin üst alanı herkesin kayıt açabildiği uzantıdır: `www` yalnız geride tek bir site kalıyorsa atılır.
    IF regexp_replace(v_host, '^www\.', '') !~ '^(com|co|net|org|gov|edu|gen|web|bel|biz|info|name|tv|tel|av|dr|pol|mil|k12|bbs|kep|ac|or|ne|go|gob|nom)\.[a-z]{2}$' THEN
      v_host := regexp_replace(v_host, '^www\.', '');
    ELSIF v_host ~ '^(com|co|net|org|gov|edu|gen|web|bel|biz|info|name|tv|tel|av|dr|pol|mil|k12|bbs|kep|ac|or|ne|go|gob|nom)\.[a-z]{2}$' THEN
      RAISE EXCEPTION 'precondition:contact_domain' USING ERRCODE = '22023';
    END IF;
    INSERT INTO outbound.allowed_domain AS a (domain, purpose, channel, added_by_admin_id, approved_by_admin_id)
    VALUES (v_host, 'channel', true, p_submitter, p_approver)
    ON CONFLICT (domain) DO UPDATE SET channel = true WHERE NOT a.channel AND a.revoked_at IS NULL AND a.approved_by_admin_id IS NOT NULL;
    UPDATE outbound.outbound_link SET url = v_url, allowed_domain = v_host, status = 'active',
        template_kind = CASE c.type WHEN 'whatsapp' THEN 'whatsapp_prefill' ELSE 'static' END,
        updated_at = now(), version = version + 1
      WHERE contact_channel_id = c.id AND (url, allowed_domain, status) IS DISTINCT FROM (v_url, v_host, 'active');
    IF NOT EXISTS (SELECT 1 FROM outbound.outbound_link WHERE contact_channel_id = c.id) THEN
      INSERT INTO outbound.outbound_link (place_id, contact_channel_id, kind, url, allowed_domain, template_kind, created_by_admin_id)
      VALUES (p_place, c.id, 'direct', v_url, v_host,
              CASE c.type WHEN 'whatsapp' THEN 'whatsapp_prefill' ELSE 'static' END, p_submitter);
    END IF;
  END LOOP;

  -- Fotoğraflar: yalnız bu tesisin temiz fotoğrafı. Belgeden çıkan fotoğrafın dosyası silinmek üzere işaretlenir.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_doc -> 'photos') x
              WHERE NOT EXISTS (SELECT 1 FROM media.media m
                                 WHERE m.id = (x ->> 'mediaId')::uuid AND m.place_id = p_place AND m.kind = 'place_photo'
                                   AND m.state = 'clean' AND m.deleted_at IS NULL)) THEN
    RAISE EXCEPTION 'precondition:photo_not_ready' USING ERRCODE = '22023';
  END IF;
  UPDATE media.media m SET deleted_at = now(), updated_at = now(), version = m.version + 1
    FROM catalog.place_media pm
   WHERE pm.place_id = p_place AND pm.media_id = m.id AND m.deleted_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_doc -> 'photos') x WHERE (x ->> 'mediaId')::uuid = m.id);
  DELETE FROM catalog.place_media pm WHERE pm.place_id = p_place
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_doc -> 'photos') x WHERE (x ->> 'mediaId')::uuid = pm.media_id);
  UPDATE catalog.place_media SET is_cover = false WHERE place_id = p_place AND is_cover;
  INSERT INTO catalog.place_media AS pm (place_id, media_id, sort_order, is_cover, alt_text, credit, added_by_admin_id)
  SELECT p_place, (x ->> 'mediaId')::uuid, (x ->> 'sortOrder')::smallint,
         row_number() OVER (ORDER BY (x ->> 'sortOrder')::integer, x ->> 'mediaId') = 1, x ->> 'alt', x ->> 'credit', p_submitter
    FROM jsonb_array_elements(p_doc -> 'photos') x
  ON CONFLICT (place_id, media_id) DO UPDATE SET sort_order = EXCLUDED.sort_order, is_cover = EXCLUDED.is_cover,
    alt_text = EXCLUDED.alt_text, credit = EXCLUDED.credit;
  RETURN v_moved;
END
$$;

CREATE OR REPLACE FUNCTION catalog.admin_decide_revision(p_session_id uuid, p_revision uuid, p_action text, p_version integer, p_note text,
  p_request_id text, p_peer_ip inet) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id,
    CASE p_action WHEN 'withdraw' THEN ARRAY['ops_editor'] ELSE ARRAY['ops_verifier'] END);
  v_place uuid;
  p catalog.place%ROWTYPE;
  d catalog.place_draft%ROWTYPE;
  r catalog.revision%ROWTYPE;
  v_moved boolean;
  v_version integer;
BEGIN
  IF p_action NOT IN ('approve', 'reject', 'withdraw') THEN
    RAISE EXCEPTION 'unknown action' USING ERRCODE = '22023';
  END IF;
  -- Kilit sırası her yerde tesis → taslak → revizyon.
  SELECT place_id INTO v_place FROM catalog.revision WHERE id = p_revision;
  IF v_place IS NULL THEN
    RAISE EXCEPTION 'revision not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO p FROM catalog.place WHERE id = v_place FOR UPDATE;
  SELECT * INTO d FROM catalog.place_draft WHERE place_id = v_place FOR UPDATE;
  SELECT * INTO r FROM catalog.revision WHERE id = p_revision FOR UPDATE;
  IF r.status <> 'pending' THEN
    RAISE EXCEPTION 'invalid-state:revision_%', r.status USING ERRCODE = '55000';
  END IF;
  IF r.version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  IF p_action = 'withdraw' AND v_actor <> r.submitted_by_admin_id THEN
    RAISE EXCEPTION 'not-submitter' USING ERRCODE = '42501';
  END IF;
  IF p_action <> 'withdraw' AND (v_actor = r.submitted_by_admin_id OR v_actor = ANY (r.editor_ids)) THEN
    RAISE EXCEPTION 'four-eyes-violation' USING ERRCODE = '42501';
  END IF;

  IF p_action = 'approve' THEN
    IF NOT identity.admin_still_has_role(r.submitted_by_admin_id, ARRAY['ops_editor']) THEN
      RAISE EXCEPTION 'invalid-state:requester_not_active' USING ERRCODE = '55000';
    END IF;
    IF d.version <> r.base_version OR sha256(convert_to(d.document::text, 'UTF8')) <> r.payload_sha256
       OR p.status IS DISTINCT FROM (CASE r.kind WHEN 'publish' THEN 'in_review' WHEN 'update' THEN 'published' ELSE 'suspended' END) THEN
      PERFORM catalog.stale_pending_revision(v_place);
      IF r.kind = 'publish' AND p.status = 'in_review' THEN
        UPDATE catalog.place SET status = 'draft', updated_at = now(), version = version + 1 WHERE id = v_place;
      END IF;
      PERFORM identity.admin_audit(v_actor, 'catalog.revision.approve', 'revision', r.id, 'failed', 'stale', NULL,
        jsonb_build_object('placeId', v_place, 'kind', r.kind, 'status', 'stale'), p_request_id, p_peer_ip);
      RETURN jsonb_build_object('outcome', 'stale', 'placeId', v_place);
    END IF;
    IF p.category = 'accommodation' AND NOT EXISTS (
         SELECT 1 FROM catalog.license l WHERE l.place_id = v_place AND l.superseded_at IS NULL
            AND l.verification_status = 'verified' AND l.expires_at > now()) THEN
      RAISE EXCEPTION 'precondition:license_unverified' USING ERRCODE = '22023';
    END IF;
    v_moved := catalog.apply_place_document(v_place, r.payload, r.submitted_by_admin_id, v_actor);
    IF r.kind <> 'update' THEN
      UPDATE catalog.place SET status = 'published', published_at = coalesce(published_at, now()), suspended_at = NULL,
          suspension_reason = NULL WHERE id = v_place;
    END IF;
    SELECT version INTO v_version FROM catalog.place WHERE id = v_place;
    UPDATE catalog.place_draft SET editor_ids = '{}'::uuid[] WHERE place_id = v_place;
  ELSIF r.kind = 'publish' AND p.status = 'in_review' THEN
    UPDATE catalog.place SET status = 'draft', updated_at = now(), version = version + 1 WHERE id = v_place;
  END IF;

  UPDATE catalog.revision
     SET status = CASE p_action WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'withdrawn' END,
         decided_by_admin_id = v_actor, decided_at = now(), decision_note = p_note, version = version + 1
   WHERE id = r.id;
  PERFORM identity.admin_audit(v_actor, 'catalog.revision.' || p_action, 'revision', r.id, 'success', p_note,
    jsonb_build_object('status', 'pending', 'placeStatus', p.status),
    jsonb_build_object('placeId', v_place, 'kind', r.kind, 'placeVersion', r.base_version), p_request_id, p_peer_ip);
  RETURN jsonb_build_object(
    'outcome', CASE p_action WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'withdrawn' END,
    'placeId', v_place, 'regionId', p.region_id, 'placeVersion', v_version,
    'published', p_action = 'approve' AND r.kind <> 'update', 'moved', coalesce(v_moved, false));
END
$$;

-- ---- 2. Serbest metin maskesi (LOG-02) ----

-- Kurallar platform/redaction.ts `scrubPersonal` ile aynı: JWT, TR IBAN, uzun gizli değer, e-posta ve telefon.
CREATE OR REPLACE FUNCTION platform.scrub_reason(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT regexp_replace(
    regexp_replace(
      -- Uzun gizli değer: kayıt kimliği (UUID) kalır.
      regexp_replace(
        regexp_replace(
          regexp_replace(p_text, '\meyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}', '[REDACTED]', 'g'),
          'TR(?:[\s.-]{0,3}\d){22,30}', '[REDACTED]', 'gi'),
        '(?<![\w-])(?![0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}(?![\w-]))[A-Za-z0-9_-]{32,}', '[REDACTED]', 'g'),
      '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[REDACTED]', 'g'),
    '(?<![\w-])(?:\+\d(?:[ ().-]{0,2}\d){7,14}|(?:90[ .-]?)?(?:0[ ]?)?\(?5\d{2}\)?[ .-]?\d{3}[ .-]?\d{2}[ .-]?\d{2}|0[ ]?\(?[2-4]\d{2}\)?[ .-]?\d{3}[ .-]?\d{2}[ .-]?\d{2})(?![\w-])',
    '[REDACTED]', 'g')
$$;

CREATE OR REPLACE FUNCTION platform.apply_config(p_actor uuid, p_kind text, p_key text, p_value jsonb, p_reason text, p_version integer, p_from uuid,
  p_request_id text, p_peer_ip inet) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_id uuid := uuidv7();
  v_old jsonb;
  v_version integer;
BEGIN
  IF p_kind = 'flag' THEN
    SELECT to_jsonb(f.enabled), f.version INTO v_old, v_version FROM platform.feature_flag f WHERE f.key = p_key FOR UPDATE;
  ELSIF p_kind = 'setting' THEN
    SELECT s.value, s.version INTO v_old, v_version FROM platform.setting s WHERE s.key = p_key FOR UPDATE;
  ELSE
    RAISE EXCEPTION 'unknown kind' USING ERRCODE = '22023';
  END IF;
  IF v_version IS NULL THEN
    RAISE EXCEPTION 'config key not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_version IS DISTINCT FROM p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  IF v_old = p_value THEN
    RAISE EXCEPTION 'precondition:unchanged' USING ERRCODE = '22023';
  END IF;
  INSERT INTO platform.config_version (id, kind, key, version, value, reason, changed_by_admin_id, rolled_back_from)
  VALUES (v_id, p_kind, p_key, v_version + 1, p_value, left(platform.scrub_reason(p_reason), 500), p_actor, p_from);
  IF p_kind = 'flag' THEN
    UPDATE platform.feature_flag SET enabled = (p_value = 'true'::jsonb), version = v_version + 1, reason = left(platform.scrub_reason(p_reason), 500),
        updated_by_admin_id = p_actor, updated_at = now() WHERE key = p_key;
  ELSE
    UPDATE platform.setting SET value = p_value, version = v_version + 1, reason = left(platform.scrub_reason(p_reason), 500),
        updated_by_admin_id = p_actor, updated_at = now() WHERE key = p_key;
  END IF;
  PERFORM identity.admin_audit(p_actor, 'platform.' || p_kind || CASE WHEN p_from IS NULL THEN '.update' ELSE '.rollback' END,
    CASE p_kind WHEN 'flag' THEN 'feature_flag' ELSE 'setting' END, v_id, 'success', p_reason,
    jsonb_build_object('key', p_key, 'version', v_version, 'value', v_old),
    jsonb_strip_nulls(jsonb_build_object('key', p_key, 'version', v_version + 1, 'value', p_value, 'rolledBackFrom', p_from)),
    p_request_id, p_peer_ip);
  RETURN v_id;
END
$$;

CREATE OR REPLACE FUNCTION radar.admin_create_ranking(p_session_id uuid, p_id uuid, p_weights numeric[], p_reason text, p_request_id text,
  p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['admin']);
  v_version integer;
  a radar.ranking_version%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('radar.ranking', 0));
  SELECT * INTO a FROM radar.ranking_version WHERE status = 'active';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid-state:ranking_missing' USING ERRCODE = '55000';
  END IF;
  IF cardinality(p_weights) IS DISTINCT FROM 6 THEN
    RAISE EXCEPTION 'precondition:weights' USING ERRCODE = '22023';
  END IF;
  IF p_weights = ARRAY[a.w_vibe, a.w_weather, a.w_budget, a.w_drive, a.w_freshness, a.w_diversity] THEN
    RAISE EXCEPTION 'precondition:weights_unchanged' USING ERRCODE = '22023';
  END IF;
  SELECT max(version) + 1 INTO v_version FROM radar.ranking_version;
  INSERT INTO radar.ranking_version (id, version, w_vibe, w_weather, w_budget, w_drive, w_freshness, w_diversity, params, reason, created_by_admin_id)
  VALUES (p_id, v_version, p_weights[1], p_weights[2], p_weights[3], p_weights[4], p_weights[5], p_weights[6], a.params, left(platform.scrub_reason(p_reason), 500), v_actor);
  PERFORM identity.admin_audit(v_actor, 'radar.ranking.create', 'ranking_version', p_id, 'success', p_reason, NULL,
    jsonb_build_object('version', v_version, 'weights', to_jsonb(p_weights), 'basedOn', a.version), p_request_id, p_peer_ip);
END
$$;

CREATE OR REPLACE FUNCTION radar.admin_activate_ranking(p_session_id uuid, p_id uuid, p_expected integer, p_reason text, p_request_id text,
  p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_from_session(p_session_id, true);
  v_active integer;
  r radar.ranking_version%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('radar.ranking', 0));
  SELECT * INTO r FROM radar.ranking_version WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ranking not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT version INTO v_active FROM radar.ranking_version WHERE status = 'active' FOR UPDATE;
  IF v_active IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  IF r.status = 'active' THEN
    RAISE EXCEPTION 'invalid-state:ranking_active' USING ERRCODE = '55000';
  END IF;
  UPDATE radar.ranking_version SET status = 'retired', retired_at = now() WHERE status = 'active';
  UPDATE radar.ranking_version SET status = 'active', activated_at = now(), retired_at = NULL, activated_by_admin_id = v_actor,
      activation_reason = left(platform.scrub_reason(p_reason), 500), approved_by_admin_id = CASE WHEN v_actor IS DISTINCT FROM created_by_admin_id THEN v_actor END
   WHERE id = p_id;
  PERFORM identity.admin_audit(v_actor, 'radar.ranking.activate', 'ranking_version', p_id, 'success', p_reason,
    jsonb_build_object('activeVersion', v_active), jsonb_build_object('activeVersion', r.version, 'returned', r.status = 'retired'),
    p_request_id, p_peer_ip);
END
$$;

-- Bir kod 1000 kişiyi içeri alabilir: yeniden doğrulama ister (SES-03, AZ-05).
CREATE OR REPLACE FUNCTION identity.admin_create_beta_invite(p_session_id uuid, p_id uuid, p_code_hmac bytea, p_code_prefix text, p_max_uses integer,
  p_expires_at timestamptz, p_note text, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_from_session(p_session_id, true);
BEGIN
  IF p_max_uses IS NULL OR p_max_uses NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'precondition:max_uses' USING ERRCODE = '22023';
  END IF;
  IF p_expires_at IS NULL OR p_expires_at <= now() OR p_expires_at > now() + interval '366 days' THEN
    RAISE EXCEPTION 'precondition:expires_range' USING ERRCODE = '22023';
  END IF;
  INSERT INTO identity.beta_invite (id, code_hmac, code_prefix, label, max_uses, expires_at, created_by_admin_id)
  VALUES (p_id, p_code_hmac, p_code_prefix, left(platform.scrub_reason(p_note), 200), p_max_uses, p_expires_at, v_actor);
  PERFORM identity.admin_audit(v_actor, 'identity.beta_invite.create', 'beta_invite', p_id, 'success', p_note, NULL,
    jsonb_build_object('maxUses', p_max_uses, 'expiresAt', p_expires_at, 'codePrefix', p_code_prefix), p_request_id, p_peer_ip);
END
$$;

CREATE OR REPLACE FUNCTION assistant.admin_add_price(p_session_id uuid, p_id uuid, p_provider text, p_model_id text, p_model_version text,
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
    coalesce((SELECT valid_to FROM assistant.model_price WHERE id = v_open.id), now()), v_actor, left(platform.scrub_reason(p_reason), 500));
  PERFORM identity.admin_audit(v_actor, 'assistant.model_price.create', 'ai_model_price', p_id, 'success', p_reason,
    CASE WHEN v_open.id IS NOT NULL THEN jsonb_build_object('priceId', v_open.id, 'inputMicros', v_open.input_micros_per_mtok,
      'outputMicros', v_open.output_micros_per_mtok) END,
    jsonb_build_object('provider', p_provider, 'model', p_model_id, 'inputMicros', p_input, 'outputMicros', p_output, 'sourceUrl', p_source_url),
    p_request_id, p_peer_ip);
END
$$;

CREATE OR REPLACE FUNCTION assistant.admin_close_breaker(p_session_id uuid, p_epoch integer, p_reason text, p_request_id text, p_peer_ip inet) RETURNS void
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
  UPDATE assistant.narration_breaker SET open = false, epoch = b.epoch + 1, closed_at = now(), closed_by_admin_id = v_actor, close_reason = left(platform.scrub_reason(p_reason), 500);
  PERFORM identity.admin_audit(v_actor, 'assistant.narration_breaker.close', 'ai_breaker', NULL, 'success', p_reason,
    jsonb_build_object('epoch', b.epoch, 'openedAt', b.opened_at, 'samples', b.sample_count, 'rejected', b.rejected_count),
    jsonb_build_object('epoch', b.epoch + 1), p_request_id, p_peer_ip);
END
$$;

CREATE OR REPLACE FUNCTION outbound.provider_state(p_provider text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('provider', pr.code, 'enabled', pr.enabled, 'environment', pr.environment, 'partnerId', pr.partner_id, 'dailyLimit', pr.daily_limit,
           'keepMinutes', pr.keep_minutes, 'comparison', pr.comparison, 'aiUse', pr.ai_use, 'rightsNote', platform.scrub_reason(pr.rights_note),
           'rightsReviewedAt', pr.rights_reviewed_at, 'keySet', pr.secret_id IS NOT NULL)
    FROM outbound.provider pr WHERE pr.code = p_provider
$$;

CREATE OR REPLACE FUNCTION outbound.admin_request_provider(p_session_id uuid, p_id uuid, p_provider text, p_kind text, p_place uuid, p_product uuid, p_term text,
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
    jsonb_strip_nulls(jsonb_build_object('provider', p_provider, 'kind', p_kind, 'placeId', p_place, 'productId', p_product, 'term', platform.scrub_reason(p_term), 'destination', p_destination)),
    p_request_id, p_peer_ip);
  RETURN p_id;
END
$$;

CREATE OR REPLACE FUNCTION catalog.admin_create_official_notice(p_session_id uuid, p_id uuid, p_place uuid, p_received_at timestamptz, p_ref text,
  p_summary text, p_evidence uuid, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['moderator', 'admin']);
  v_due timestamptz := p_received_at + interval '24 hours';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM catalog.place WHERE id = p_place) THEN
    RAISE EXCEPTION 'precondition:place_unknown' USING ERRCODE = '22023';
  END IF;
  IF p_received_at > now() + interval '5 minutes' OR p_received_at < now() - interval '90 days' THEN
    RAISE EXCEPTION 'precondition:received_range' USING ERRCODE = '22023';
  END IF;
  IF p_evidence IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM media.media m WHERE m.id = p_evidence AND m.place_id = p_place AND m.kind = 'official_notice_evidence'
          AND m.state = 'clean' AND m.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'precondition:evidence_not_ready' USING ERRCODE = '22023';
  END IF;
  INSERT INTO catalog.report (id, place_id, source, reason, description, priority, received_at, sla_due_at, official_ref, official_evidence_media_id)
  VALUES (p_id, p_place, 'official_notice', 'official', p_summary, 'p0', p_received_at, v_due, p_ref, p_evidence);
  PERFORM catalog.add_report_event(p_id, 'report.official_received', jsonb_build_object('slaDueAt', catalog.iso_utc(v_due)), p_request_id);
  PERFORM identity.admin_audit(v_actor, 'catalog.report.official_notice', 'report', p_id, 'success', NULL, NULL,
    jsonb_strip_nulls(jsonb_build_object('placeId', p_place, 'receivedAt', catalog.iso_utc(p_received_at), 'officialReference', platform.scrub_reason(p_ref),
      'evidenceMediaId', p_evidence)), p_request_id, p_peer_ip);
END
$$;

-- Daha önce maskesiz yazılmış gerekçeler bir kez temizlenir; geçmiş tablosunun değişmezliği yalnız bu ifade için kalkar.
ALTER TABLE platform.config_version DISABLE TRIGGER config_version_immutable;
UPDATE platform.config_version SET reason = left(platform.scrub_reason(reason), 500) WHERE reason IS DISTINCT FROM left(platform.scrub_reason(reason), 500);
ALTER TABLE platform.config_version ENABLE TRIGGER config_version_immutable;
UPDATE platform.feature_flag SET reason = left(platform.scrub_reason(reason), 500) WHERE reason IS DISTINCT FROM left(platform.scrub_reason(reason), 500);
UPDATE platform.setting SET reason = left(platform.scrub_reason(reason), 500) WHERE reason IS DISTINCT FROM left(platform.scrub_reason(reason), 500);
UPDATE radar.ranking_version SET reason = left(platform.scrub_reason(reason), 500), activation_reason = left(platform.scrub_reason(activation_reason), 500)
 WHERE (reason, activation_reason) IS DISTINCT FROM (left(platform.scrub_reason(reason), 500), left(platform.scrub_reason(activation_reason), 500));
UPDATE identity.beta_invite SET label = left(platform.scrub_reason(label), 200) WHERE label IS DISTINCT FROM left(platform.scrub_reason(label), 200);

-- Anonim AI sınıfına günlük pencere eklendi (rate-limit.ts): panelde kaydedilmiş tek sayı ikinci sınırla tamamlanır.
UPDATE platform.setting SET value = jsonb_set(value, '{ai-anon}', (value -> 'ai-anon') || '[100]'::jsonb)
 WHERE key = 'rate_limits' AND jsonb_array_length(value -> 'ai-anon') = 1;

-- ---- 3. Bildirim uyarıları (RES-01, LOG-03, BUS-05) ----

-- Uyarının iletileri: hiçbiri gitmediyse uyarı yeniden yazılır ve panel "gönderilemedi" der. 0084'ten önceki uyarılarda boştur.
ALTER TABLE catalog.report_alert
  ADD COLUMN mail_ids     uuid[],
  ADD COLUMN claimed_at   timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN tries        smallint    NOT NULL DEFAULT 1,
  ADD COLUMN delivered_at timestamptz;
UPDATE catalog.report_alert SET claimed_at = created_at;

CREATE OR REPLACE VIEW catalog.v_admin_report WITH (security_barrier = true) AS
SELECT r.id, CASE r.source WHEN 'official_notice' THEN 'official_notice' ELSE 'user_report' END AS kind,
       r.place_id, coalesce(d.document ->> 'name', p.name) AS place_name, p.status AS place_status,
       nullif(r.reason, 'official') AS reason, r.description,
       CASE WHEN r.source IN ('user', 'guest', 'anonymous') THEN r.source END AS reporter_kind,
       'rpt_' || left(encode(r.reporter_rate_key, 'hex'), 8) AS reporter_ref,
       r.priority, r.status, r.received_at, r.sla_due_at,
       CASE WHEN r.resolved_at IS NOT NULL THEN CASE WHEN r.resolved_at <= r.sla_due_at THEN 'met' ELSE 'missed' END
            WHEN r.sla_due_at <= now() THEN 'breached'
            WHEN r.sla_due_at <= now() + interval '4 hours' THEN 'critical'
            WHEN r.sla_due_at <= now() + interval '12 hours' THEN 'warning'
            ELSE 'on_time' END AS sla_state,
       r.official_ref, r.official_evidence_media_id, r.assigned_admin_id, a.display_name AS assigned_name,
       r.resolution, r.resolution_note, r.resolved_at, c.display_name AS resolved_by_name, r.created_at, r.updated_at, r.version,
       (SELECT count(*) FROM catalog.report o
         WHERE o.place_id = r.place_id AND o.id <> r.id AND o.status IN ('open', 'in_progress'))::integer AS other_open_reports,
       (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', x.kind, 'at', x.created_at, 'state',
                 CASE WHEN x.mail_ids IS NULL OR x.delivered_at IS NOT NULL OR EXISTS (SELECT 1 FROM notifications.email_outbox m WHERE m.id = ANY (x.mail_ids) AND m.status = 'sent') THEN 'sent'
                      WHEN EXISTS (SELECT 1 FROM notifications.email_outbox m WHERE m.id = ANY (x.mail_ids) AND (m.status IN ('pending', 'sending') OR (m.status = 'failed' AND m.attempts < 5)) AND (m.not_after IS NULL OR m.not_after > now())) THEN 'sending' ELSE 'failed' END) ORDER BY x.created_at, x.kind), '[]')
          FROM catalog.report_alert x WHERE x.report_id = r.id) AS alerts,
       (SELECT coalesce(jsonb_agg(jsonb_build_object('placeId', t.place_id, 'placeName', tp.name, 'placeStatus', tp.status,
                 'at', t.created_at) ORDER BY tp.name, t.place_id), '[]')
          FROM catalog.report_takedown t JOIN catalog.place tp ON tp.id = t.place_id WHERE t.report_id = r.id) AS takedowns,
       CASE WHEN r.resolved_at IS NOT NULL THEN 3 ELSE right(r.priority, 1)::integer END AS queue_rank,
       (CASE WHEN r.resolved_at IS NOT NULL THEN -extract(epoch FROM r.resolved_at) ELSE extract(epoch FROM r.sla_due_at) END * 1000000)::bigint AS queue_order
  FROM catalog.report r
  LEFT JOIN catalog.place p ON p.id = r.place_id
  LEFT JOIN catalog.place_draft d ON d.place_id = r.place_id
  LEFT JOIN identity.admin_user a ON a.id = r.assigned_admin_id
  LEFT JOIN identity.admin_user c ON c.id = r.resolved_by_admin_id;

-- Gönderilemeyen uyarı: iletilerin hiçbiri gitmedi ve artık denenmiyor. Bekleme her denemede iki katına çıkar (15 dk, en çok 4 saat).
CREATE FUNCTION catalog.report_alert_lost(a catalog.report_alert) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT a.mail_ids IS NOT NULL AND a.delivered_at IS NULL
     AND a.claimed_at <= now() - least(interval '14 minutes' * power(2, a.tries - 1), interval '4 hours')
     AND NOT EXISTS (SELECT 1 FROM notifications.email_outbox m WHERE m.id = ANY (a.mail_ids)
                        AND (m.status = 'sent' OR ((m.status IN ('pending', 'sending') OR (m.status = 'failed' AND m.attempts < 5)) AND (m.not_after IS NULL OR m.not_after > now()))))
$$;
REVOKE ALL ON FUNCTION catalog.report_alert_lost(catalog.report_alert) FROM PUBLIC;

-- Uyarı süpürmesi (worker). `p_report` doluysa yeni gelen yüksek öncelikli bildirimin ilk haberi; boşsa resmî yazıların süresi,
-- beklemiş ilk haberler ve gönderilemeyenler. `p_mails`: aynı transaction'da yazılacak iletilerin kimlikleri.
-- - Belge sorunu (p1) bildirimi herkese açıktır: 15 dakikada en çok bir ileti yazılır, aradakiler sonraki süpürmede tek iletide
--   birleşir. Resmî yazı (p0) hiç beklemez.
-- - Birden çok eşik geçilmişse yalnız en ilerisi gönderilir; ilerisi gönderilmiş uyarı geri dönmez.
DROP FUNCTION catalog.claim_report_alerts(uuid);
CREATE FUNCTION catalog.claim_report_alerts(p_report uuid, p_mails uuid[])
RETURNS TABLE (report uuid, alert text, official boolean, received_at timestamptz, due_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  c_kinds constant text[] := ARRAY['received', 'warning', 'alarm', 'breached'];
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('catalog.report_alert', 0));
  UPDATE catalog.report_alert a SET delivered_at = m.at
    FROM (SELECT x.report_id, x.kind, min(o.sent_at) AS at FROM catalog.report_alert x JOIN notifications.email_outbox o ON o.id = ANY (x.mail_ids)
           WHERE x.delivered_at IS NULL AND o.status = 'sent' GROUP BY 1, 2) m
   WHERE a.report_id = m.report_id AND a.kind = m.kind;
  IF p_report IS NOT NULL AND EXISTS (SELECT 1 FROM catalog.report r WHERE r.id = p_report AND r.priority = 'p1')
     AND EXISTS (SELECT 1 FROM catalog.report_alert a JOIN catalog.report r ON r.id = a.report_id
                  WHERE a.kind = 'received' AND r.priority = 'p1' AND a.claimed_at > now() - interval '15 minutes') THEN
    RETURN;
  END IF;
  RETURN QUERY
  WITH due AS (
    SELECT r.id, k.kind, k.rank, r.source = 'official_notice' AS official, r.received_at AS got, r.sla_due_at AS due
      FROM catalog.report r
     CROSS JOIN LATERAL (VALUES ('received', 1, r.created_at), ('warning', 2, r.received_at + interval '12 hours'),
                                ('alarm', 3, r.received_at + interval '20 hours'), ('breached', 4, r.sla_due_at)) k(kind, rank, at)
     WHERE r.status IN ('open', 'in_progress') AND k.at <= now()
       AND CASE WHEN p_report IS NOT NULL THEN r.id = p_report AND r.priority IN ('p0', 'p1') AND k.rank = 1
                WHEN k.rank = 1 THEN r.priority IN ('p0', 'p1') AND r.created_at < now() - interval '1 minute'
                ELSE r.source = 'official_notice' END
       AND NOT EXISTS (SELECT 1 FROM catalog.report_alert a
                        WHERE a.report_id = r.id AND array_position(c_kinds, a.kind) >= k.rank AND NOT catalog.report_alert_lost(a))
     ORDER BY r.sla_due_at, r.id, k.rank
     LIMIT 300
  ), claimed AS (
    INSERT INTO catalog.report_alert AS a (report_id, kind, mail_ids) SELECT id, kind, p_mails FROM due
    ON CONFLICT (report_id, kind) DO UPDATE SET mail_ids = EXCLUDED.mail_ids, claimed_at = now(), tries = least(a.tries + 1, 100)
    RETURNING report_id, kind
  )
  SELECT DISTINCT ON (d.due, d.id) d.id, d.kind, d.official, d.got, d.due
    FROM due d JOIN claimed c ON c.report_id = d.id AND c.kind = d.kind
   ORDER BY d.due, d.id, d.rank DESC;
END
$$;
REVOKE ALL ON FUNCTION catalog.claim_report_alerts(uuid, uuid[]) FROM PUBLIC;

CREATE OR REPLACE FUNCTION catalog.admin_unpublish_place(p_session_id uuid, p_place uuid, p_action text, p_reason text, p_note text,
  p_version integer, p_report uuid, p_request_id text, p_peer_ip inet) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id,
    CASE p_action WHEN 'suspend' THEN ARRAY['ops_verifier', 'moderator'] ELSE ARRAY['ops_verifier'] END);
  p catalog.place%ROWTYPE;
  v_draft_version integer;
BEGIN
  -- Kapanmış bildirime sonradan kaldırma bağlanmaz. Kilit sırası toplu kaldırmayla aynı: önce bildirim, sonra tesis.
  IF p_action = 'suspend' AND p_report IS NOT NULL THEN
    PERFORM 1 FROM catalog.report WHERE id = p_report AND place_id = p_place FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'precondition:report_unknown' USING ERRCODE = '22023';
    END IF;
    IF NOT catalog.report_is_open(p_report) THEN
      RAISE EXCEPTION 'invalid-state:report_closed' USING ERRCODE = '55000';
    END IF;
  END IF;
  SELECT * INTO p FROM catalog.place WHERE id = p_place FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'place not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM catalog.ensure_place_draft(p_place);
  SELECT version INTO v_draft_version FROM catalog.place_draft WHERE place_id = p_place FOR UPDATE;
  IF p_action = 'suspend' THEN
    IF p.status <> 'published' THEN
      RAISE EXCEPTION 'invalid-state:place_not_published' USING ERRCODE = '55000';
    END IF;
    UPDATE catalog.place SET status = 'suspended', suspended_at = now(), suspension_reason = p_reason,
        updated_by_admin_id = v_actor, updated_at = now(), version = version + 1 WHERE id = p_place;
    IF p_report IS NOT NULL THEN
      INSERT INTO catalog.report_takedown (report_id, place_id, admin_user_id) VALUES (p_report, p_place, v_actor) ON CONFLICT DO NOTHING;
    END IF;
  ELSIF p_action = 'archive' THEN
    IF p.status NOT IN ('published', 'suspended', 'draft') THEN
      RAISE EXCEPTION 'invalid-state:place_%', p.status USING ERRCODE = '55000';
    END IF;
    IF v_draft_version <> p_version THEN
      RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
    END IF;
    UPDATE catalog.place SET status = 'archived', archived_at = now(), updated_by_admin_id = v_actor, updated_at = now(),
        version = version + 1 WHERE id = p_place;
    -- Belge no serbest kalır: aynı işletme yeniden kaydedilebilir.
    UPDATE catalog.license SET superseded_at = now(), updated_at = now(), version = version + 1
     WHERE place_id = p_place AND superseded_at IS NULL;
  ELSE
    RAISE EXCEPTION 'unknown action' USING ERRCODE = '22023';
  END IF;
  PERFORM catalog.stale_pending_revision(p_place);
  PERFORM identity.admin_audit(v_actor, 'catalog.place.' || p_action, 'place', p_place, 'success',
    CASE p_action WHEN 'suspend' THEN coalesce(p_note, p_reason) ELSE p_reason END,
    jsonb_build_object('status', p.status),
    jsonb_strip_nulls(jsonb_build_object('status', CASE p_action WHEN 'suspend' THEN 'suspended' ELSE 'archived' END,
      'suspensionReason', CASE p_action WHEN 'suspend' THEN p_reason END, 'reportId', p_report)), p_request_id, p_peer_ip);
  RETURN jsonb_build_object('unpublished', p.status = 'published');
END
$$;

-- ---- 4. Gönderimden önceki son denetimler (BUS-05, AZ-05) ----

-- Silme bildirimi beklerken kişi hesabını geri almış olabilir: "hesabınız silinecek" iletisi artık doğru değildir.
CREATE FUNCTION identity.deletion_notice_is_live(p_request uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM identity.deletion_request r WHERE r.id = p_request AND r.subject_type = 'user' AND r.status = 'scheduled')
$$;
REVOKE ALL ON FUNCTION identity.deletion_notice_is_live(uuid) FROM PUBLIC;

-- Daveti gönderen yönetici bu arada yetkisini kaybettiyse davet çıkmaz: kişi listede yeniden bekler, kod iptal olur. Komut satırından
-- açılan davetin yöneticisi yoktur, etkilenmez.
CREATE FUNCTION identity.return_waitlist_invite(p_entry uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w identity.waitlist_entry%ROWTYPE;
BEGIN
  SELECT * INTO w FROM identity.waitlist_entry WHERE id = p_entry FOR UPDATE;
  UPDATE identity.beta_invite SET revoked_at = now() WHERE id = w.beta_invite_id AND revoked_at IS NULL AND use_count = 0;
  UPDATE identity.waitlist_entry SET status = 'waiting', invited_at = NULL, invited_by_admin_id = NULL, invite_valid_days = NULL, beta_invite_id = NULL
   WHERE id = p_entry;
  INSERT INTO platform.audit_log (actor_kind, action, object_type, object_id, outcome, reason, before, after)
  VALUES ('system', 'identity.waitlist.invite_returned', 'waitlist_entry', p_entry, 'success', 'inviter_not_active',
    jsonb_build_object('status', 'invited', 'invitedByAdminId', w.invited_by_admin_id), jsonb_build_object('status', 'waiting'));
END
$$;
REVOKE ALL ON FUNCTION identity.return_waitlist_invite(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION identity.claim_waitlist_invite(p_entry uuid, p_code_hmac bytea, p_code_prefix text)
RETURNS TABLE (invite_id uuid, email text, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w identity.waitlist_entry%ROWTYPE;
  b identity.beta_invite%ROWTYPE;
BEGIN
  SELECT * INTO w FROM identity.waitlist_entry x WHERE x.id = p_entry FOR UPDATE;
  IF NOT FOUND OR w.status <> 'invited' OR w.beta_invite_id IS NOT NULL THEN
    RETURN;
  END IF;
  IF w.invited_by_admin_id IS NOT NULL AND NOT identity.admin_still_has_role(w.invited_by_admin_id, ARRAY['admin']) THEN
    PERFORM identity.return_waitlist_invite(p_entry);
    RETURN;
  END IF;
  INSERT INTO identity.beta_invite (code_hmac, code_prefix, label, max_uses, expires_at, created_by_admin_id)
  VALUES (p_code_hmac, p_code_prefix, 'Bekleme listesi', 1, now() + make_interval(days => w.invite_valid_days), w.invited_by_admin_id)
  RETURNING * INTO b;
  UPDATE identity.waitlist_entry x SET beta_invite_id = b.id WHERE x.id = p_entry;
  RETURN QUERY SELECT b.id, w.email_normalized, b.expires_at;
END
$$;

-- worker: gönderimden hemen önce davet hâlâ geçerli mi. Yöneticinin yetkisi düştüyse davet geri alınır ve ileti çıkmaz.
DROP FUNCTION identity.waitlist_invite_is_live(uuid);
CREATE FUNCTION identity.confirm_waitlist_invite(p_invite uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w identity.waitlist_entry%ROWTYPE;
BEGIN
  SELECT * INTO w FROM identity.waitlist_entry x WHERE x.beta_invite_id = p_invite FOR UPDATE;
  IF NOT FOUND OR identity.waitlist_invite_state(w.status, w.beta_invite_id) IS DISTINCT FROM 'active' THEN
    RETURN false;
  END IF;
  IF w.invited_by_admin_id IS NOT NULL AND NOT identity.admin_still_has_role(w.invited_by_admin_id, ARRAY['admin']) THEN
    PERFORM identity.return_waitlist_invite(w.id);
    RETURN false;
  END IF;
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION identity.confirm_waitlist_invite(uuid) FROM PUBLIC;

-- migrate:down
DROP FUNCTION identity.confirm_waitlist_invite(uuid);
CREATE FUNCTION identity.waitlist_invite_is_live(p_invite uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM identity.waitlist_entry w
                  WHERE w.beta_invite_id = p_invite AND identity.waitlist_invite_state(w.status, w.beta_invite_id) = 'active')
$$;
REVOKE ALL ON FUNCTION identity.waitlist_invite_is_live(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION identity.claim_waitlist_invite(p_entry uuid, p_code_hmac bytea, p_code_prefix text)
RETURNS TABLE (invite_id uuid, email text, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w identity.waitlist_entry%ROWTYPE;
  b identity.beta_invite%ROWTYPE;
BEGIN
  SELECT * INTO w FROM identity.waitlist_entry x WHERE x.id = p_entry FOR UPDATE;
  IF NOT FOUND OR w.status <> 'invited' OR w.beta_invite_id IS NOT NULL THEN
    RETURN;
  END IF;
  INSERT INTO identity.beta_invite (code_hmac, code_prefix, label, max_uses, expires_at, created_by_admin_id)
  VALUES (p_code_hmac, p_code_prefix, 'Bekleme listesi', 1, now() + make_interval(days => w.invite_valid_days), w.invited_by_admin_id)
  RETURNING * INTO b;
  UPDATE identity.waitlist_entry x SET beta_invite_id = b.id WHERE x.id = p_entry;
  RETURN QUERY SELECT b.id, w.email_normalized, b.expires_at;
END
$$;

CREATE OR REPLACE FUNCTION catalog.admin_unpublish_place(p_session_id uuid, p_place uuid, p_action text, p_reason text, p_note text,
  p_version integer, p_report uuid, p_request_id text, p_peer_ip inet) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id,
    CASE p_action WHEN 'suspend' THEN ARRAY['ops_verifier', 'moderator'] ELSE ARRAY['ops_verifier'] END);
  p catalog.place%ROWTYPE;
  v_draft_version integer;
BEGIN
  SELECT * INTO p FROM catalog.place WHERE id = p_place FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'place not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM catalog.ensure_place_draft(p_place);
  SELECT version INTO v_draft_version FROM catalog.place_draft WHERE place_id = p_place FOR UPDATE;
  IF p_action = 'suspend' THEN
    IF p.status <> 'published' THEN
      RAISE EXCEPTION 'invalid-state:place_not_published' USING ERRCODE = '55000';
    END IF;
    IF p_report IS NOT NULL AND NOT EXISTS (SELECT 1 FROM catalog.report WHERE id = p_report AND place_id = p_place) THEN
      RAISE EXCEPTION 'precondition:report_unknown' USING ERRCODE = '22023';
    END IF;
    UPDATE catalog.place SET status = 'suspended', suspended_at = now(), suspension_reason = p_reason,
        updated_by_admin_id = v_actor, updated_at = now(), version = version + 1 WHERE id = p_place;
    IF p_report IS NOT NULL THEN
      INSERT INTO catalog.report_takedown (report_id, place_id, admin_user_id) VALUES (p_report, p_place, v_actor) ON CONFLICT DO NOTHING;
    END IF;
  ELSIF p_action = 'archive' THEN
    IF p.status NOT IN ('published', 'suspended', 'draft') THEN
      RAISE EXCEPTION 'invalid-state:place_%', p.status USING ERRCODE = '55000';
    END IF;
    IF v_draft_version <> p_version THEN
      RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
    END IF;
    UPDATE catalog.place SET status = 'archived', archived_at = now(), updated_by_admin_id = v_actor, updated_at = now(),
        version = version + 1 WHERE id = p_place;
    -- Belge no serbest kalır: aynı işletme yeniden kaydedilebilir.
    UPDATE catalog.license SET superseded_at = now(), updated_at = now(), version = version + 1
     WHERE place_id = p_place AND superseded_at IS NULL;
  ELSE
    RAISE EXCEPTION 'unknown action' USING ERRCODE = '22023';
  END IF;
  PERFORM catalog.stale_pending_revision(p_place);
  PERFORM identity.admin_audit(v_actor, 'catalog.place.' || p_action, 'place', p_place, 'success',
    CASE p_action WHEN 'suspend' THEN coalesce(p_note, p_reason) ELSE p_reason END,
    jsonb_build_object('status', p.status),
    jsonb_strip_nulls(jsonb_build_object('status', CASE p_action WHEN 'suspend' THEN 'suspended' ELSE 'archived' END,
      'suspensionReason', CASE p_action WHEN 'suspend' THEN p_reason END, 'reportId', p_report)), p_request_id, p_peer_ip);
  RETURN jsonb_build_object('unpublished', p.status = 'published');
END
$$;

CREATE OR REPLACE VIEW catalog.v_admin_report WITH (security_barrier = true) AS
SELECT r.id, CASE r.source WHEN 'official_notice' THEN 'official_notice' ELSE 'user_report' END AS kind,
       r.place_id, coalesce(d.document ->> 'name', p.name) AS place_name, p.status AS place_status,
       nullif(r.reason, 'official') AS reason, r.description,
       CASE WHEN r.source IN ('user', 'guest', 'anonymous') THEN r.source END AS reporter_kind,
       'rpt_' || left(encode(r.reporter_rate_key, 'hex'), 8) AS reporter_ref,
       r.priority, r.status, r.received_at, r.sla_due_at,
       CASE WHEN r.resolved_at IS NOT NULL THEN CASE WHEN r.resolved_at <= r.sla_due_at THEN 'met' ELSE 'missed' END
            WHEN r.sla_due_at <= now() THEN 'breached'
            WHEN r.sla_due_at <= now() + interval '4 hours' THEN 'critical'
            WHEN r.sla_due_at <= now() + interval '12 hours' THEN 'warning'
            ELSE 'on_time' END AS sla_state,
       r.official_ref, r.official_evidence_media_id, r.assigned_admin_id, a.display_name AS assigned_name,
       r.resolution, r.resolution_note, r.resolved_at, c.display_name AS resolved_by_name, r.created_at, r.updated_at, r.version,
       (SELECT count(*) FROM catalog.report o
         WHERE o.place_id = r.place_id AND o.id <> r.id AND o.status IN ('open', 'in_progress'))::integer AS other_open_reports,
       (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', x.kind, 'at', x.created_at) ORDER BY x.created_at, x.kind), '[]')
          FROM catalog.report_alert x WHERE x.report_id = r.id) AS alerts,
       (SELECT coalesce(jsonb_agg(jsonb_build_object('placeId', t.place_id, 'placeName', tp.name, 'placeStatus', tp.status,
                 'at', t.created_at) ORDER BY tp.name, t.place_id), '[]')
          FROM catalog.report_takedown t JOIN catalog.place tp ON tp.id = t.place_id WHERE t.report_id = r.id) AS takedowns,
       CASE WHEN r.resolved_at IS NOT NULL THEN 3 ELSE right(r.priority, 1)::integer END AS queue_rank,
       (CASE WHEN r.resolved_at IS NOT NULL THEN -extract(epoch FROM r.resolved_at) ELSE extract(epoch FROM r.sla_due_at) END * 1000000)::bigint AS queue_order
  FROM catalog.report r
  LEFT JOIN catalog.place p ON p.id = r.place_id
  LEFT JOIN catalog.place_draft d ON d.place_id = r.place_id
  LEFT JOIN identity.admin_user a ON a.id = r.assigned_admin_id
  LEFT JOIN identity.admin_user c ON c.id = r.resolved_by_admin_id;

CREATE OR REPLACE FUNCTION catalog.admin_create_official_notice(p_session_id uuid, p_id uuid, p_place uuid, p_received_at timestamptz, p_ref text,
  p_summary text, p_evidence uuid, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['moderator', 'admin']);
  v_due timestamptz := p_received_at + interval '24 hours';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM catalog.place WHERE id = p_place) THEN
    RAISE EXCEPTION 'precondition:place_unknown' USING ERRCODE = '22023';
  END IF;
  IF p_received_at > now() + interval '5 minutes' OR p_received_at < now() - interval '90 days' THEN
    RAISE EXCEPTION 'precondition:received_range' USING ERRCODE = '22023';
  END IF;
  IF p_evidence IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM media.media m WHERE m.id = p_evidence AND m.place_id = p_place AND m.kind = 'official_notice_evidence'
          AND m.state = 'clean' AND m.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'precondition:evidence_not_ready' USING ERRCODE = '22023';
  END IF;
  INSERT INTO catalog.report (id, place_id, source, reason, description, priority, received_at, sla_due_at, official_ref, official_evidence_media_id)
  VALUES (p_id, p_place, 'official_notice', 'official', p_summary, 'p0', p_received_at, v_due, p_ref, p_evidence);
  PERFORM catalog.add_report_event(p_id, 'report.official_received', jsonb_build_object('slaDueAt', catalog.iso_utc(v_due)), p_request_id);
  PERFORM identity.admin_audit(v_actor, 'catalog.report.official_notice', 'report', p_id, 'success', NULL, NULL,
    jsonb_strip_nulls(jsonb_build_object('placeId', p_place, 'receivedAt', catalog.iso_utc(p_received_at), 'officialReference', p_ref,
      'evidenceMediaId', p_evidence)), p_request_id, p_peer_ip);
END
$$;

CREATE OR REPLACE FUNCTION outbound.admin_request_provider(p_session_id uuid, p_id uuid, p_provider text, p_kind text, p_place uuid, p_product uuid, p_term text,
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

CREATE OR REPLACE FUNCTION outbound.provider_state(p_provider text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('provider', pr.code, 'enabled', pr.enabled, 'environment', pr.environment, 'partnerId', pr.partner_id, 'dailyLimit', pr.daily_limit,
           'keepMinutes', pr.keep_minutes, 'comparison', pr.comparison, 'aiUse', pr.ai_use, 'rightsNote', pr.rights_note,
           'rightsReviewedAt', pr.rights_reviewed_at, 'keySet', pr.secret_id IS NOT NULL)
    FROM outbound.provider pr WHERE pr.code = p_provider
$$;

CREATE OR REPLACE FUNCTION assistant.admin_close_breaker(p_session_id uuid, p_epoch integer, p_reason text, p_request_id text, p_peer_ip inet) RETURNS void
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

CREATE OR REPLACE FUNCTION assistant.admin_add_price(p_session_id uuid, p_id uuid, p_provider text, p_model_id text, p_model_version text,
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

CREATE OR REPLACE FUNCTION identity.admin_create_beta_invite(p_session_id uuid, p_id uuid, p_code_hmac bytea, p_code_prefix text, p_max_uses integer,
  p_expires_at timestamptz, p_note text, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['admin']);
BEGIN
  IF p_max_uses IS NULL OR p_max_uses NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'precondition:max_uses' USING ERRCODE = '22023';
  END IF;
  IF p_expires_at IS NULL OR p_expires_at <= now() OR p_expires_at > now() + interval '366 days' THEN
    RAISE EXCEPTION 'precondition:expires_range' USING ERRCODE = '22023';
  END IF;
  INSERT INTO identity.beta_invite (id, code_hmac, code_prefix, label, max_uses, expires_at, created_by_admin_id)
  VALUES (p_id, p_code_hmac, p_code_prefix, p_note, p_max_uses, p_expires_at, v_actor);
  PERFORM identity.admin_audit(v_actor, 'identity.beta_invite.create', 'beta_invite', p_id, 'success', p_note, NULL,
    jsonb_build_object('maxUses', p_max_uses, 'expiresAt', p_expires_at, 'codePrefix', p_code_prefix), p_request_id, p_peer_ip);
END
$$;

CREATE OR REPLACE FUNCTION radar.admin_activate_ranking(p_session_id uuid, p_id uuid, p_expected integer, p_reason text, p_request_id text,
  p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_from_session(p_session_id, true);
  v_active integer;
  r radar.ranking_version%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('radar.ranking', 0));
  SELECT * INTO r FROM radar.ranking_version WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ranking not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT version INTO v_active FROM radar.ranking_version WHERE status = 'active' FOR UPDATE;
  IF v_active IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  IF r.status = 'active' THEN
    RAISE EXCEPTION 'invalid-state:ranking_active' USING ERRCODE = '55000';
  END IF;
  UPDATE radar.ranking_version SET status = 'retired', retired_at = now() WHERE status = 'active';
  UPDATE radar.ranking_version SET status = 'active', activated_at = now(), retired_at = NULL, activated_by_admin_id = v_actor,
      activation_reason = p_reason, approved_by_admin_id = CASE WHEN v_actor IS DISTINCT FROM created_by_admin_id THEN v_actor END
   WHERE id = p_id;
  PERFORM identity.admin_audit(v_actor, 'radar.ranking.activate', 'ranking_version', p_id, 'success', p_reason,
    jsonb_build_object('activeVersion', v_active), jsonb_build_object('activeVersion', r.version, 'returned', r.status = 'retired'),
    p_request_id, p_peer_ip);
END
$$;

CREATE OR REPLACE FUNCTION radar.admin_create_ranking(p_session_id uuid, p_id uuid, p_weights numeric[], p_reason text, p_request_id text,
  p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['admin']);
  v_version integer;
  a radar.ranking_version%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('radar.ranking', 0));
  SELECT * INTO a FROM radar.ranking_version WHERE status = 'active';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid-state:ranking_missing' USING ERRCODE = '55000';
  END IF;
  IF cardinality(p_weights) IS DISTINCT FROM 6 THEN
    RAISE EXCEPTION 'precondition:weights' USING ERRCODE = '22023';
  END IF;
  IF p_weights = ARRAY[a.w_vibe, a.w_weather, a.w_budget, a.w_drive, a.w_freshness, a.w_diversity] THEN
    RAISE EXCEPTION 'precondition:weights_unchanged' USING ERRCODE = '22023';
  END IF;
  SELECT max(version) + 1 INTO v_version FROM radar.ranking_version;
  INSERT INTO radar.ranking_version (id, version, w_vibe, w_weather, w_budget, w_drive, w_freshness, w_diversity, params, reason, created_by_admin_id)
  VALUES (p_id, v_version, p_weights[1], p_weights[2], p_weights[3], p_weights[4], p_weights[5], p_weights[6], a.params, p_reason, v_actor);
  PERFORM identity.admin_audit(v_actor, 'radar.ranking.create', 'ranking_version', p_id, 'success', p_reason, NULL,
    jsonb_build_object('version', v_version, 'weights', to_jsonb(p_weights), 'basedOn', a.version), p_request_id, p_peer_ip);
END
$$;

CREATE OR REPLACE FUNCTION platform.apply_config(p_actor uuid, p_kind text, p_key text, p_value jsonb, p_reason text, p_version integer, p_from uuid,
  p_request_id text, p_peer_ip inet) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_id uuid := uuidv7();
  v_old jsonb;
  v_version integer;
BEGIN
  IF p_kind = 'flag' THEN
    SELECT to_jsonb(f.enabled), f.version INTO v_old, v_version FROM platform.feature_flag f WHERE f.key = p_key FOR UPDATE;
  ELSIF p_kind = 'setting' THEN
    SELECT s.value, s.version INTO v_old, v_version FROM platform.setting s WHERE s.key = p_key FOR UPDATE;
  ELSE
    RAISE EXCEPTION 'unknown kind' USING ERRCODE = '22023';
  END IF;
  IF v_version IS NULL THEN
    RAISE EXCEPTION 'config key not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_version IS DISTINCT FROM p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  IF v_old = p_value THEN
    RAISE EXCEPTION 'precondition:unchanged' USING ERRCODE = '22023';
  END IF;
  INSERT INTO platform.config_version (id, kind, key, version, value, reason, changed_by_admin_id, rolled_back_from)
  VALUES (v_id, p_kind, p_key, v_version + 1, p_value, p_reason, p_actor, p_from);
  IF p_kind = 'flag' THEN
    UPDATE platform.feature_flag SET enabled = (p_value = 'true'::jsonb), version = v_version + 1, reason = p_reason,
        updated_by_admin_id = p_actor, updated_at = now() WHERE key = p_key;
  ELSE
    UPDATE platform.setting SET value = p_value, version = v_version + 1, reason = p_reason,
        updated_by_admin_id = p_actor, updated_at = now() WHERE key = p_key;
  END IF;
  PERFORM identity.admin_audit(p_actor, 'platform.' || p_kind || CASE WHEN p_from IS NULL THEN '.update' ELSE '.rollback' END,
    CASE p_kind WHEN 'flag' THEN 'feature_flag' ELSE 'setting' END, v_id, 'success', p_reason,
    jsonb_build_object('key', p_key, 'version', v_version, 'value', v_old),
    jsonb_strip_nulls(jsonb_build_object('key', p_key, 'version', v_version + 1, 'value', p_value, 'rolledBackFrom', p_from)),
    p_request_id, p_peer_ip);
  RETURN v_id;
END
$$;

CREATE OR REPLACE FUNCTION platform.scrub_reason(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT regexp_replace(
    regexp_replace(p_text, '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[REDACTED]', 'g'),
    '(?<![\w-])(?:\+\d(?:[ ().-]{0,2}\d){7,14}|(?:90[ .-]?)?(?:0[ ]?)?\(?5\d{2}\)?[ .-]?\d{3}[ .-]?\d{2}[ .-]?\d{2}|0[ ]?\(?[2-4]\d{2}\)?[ .-]?\d{3}[ .-]?\d{2}[ .-]?\d{2})(?![\w-])',
    '[REDACTED]', 'g')
$$;

CREATE OR REPLACE FUNCTION catalog.admin_decide_revision(p_session_id uuid, p_revision uuid, p_action text, p_version integer, p_note text,
  p_request_id text, p_peer_ip inet) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id,
    CASE p_action WHEN 'withdraw' THEN ARRAY['ops_editor'] ELSE ARRAY['ops_verifier'] END);
  v_place uuid;
  p catalog.place%ROWTYPE;
  d catalog.place_draft%ROWTYPE;
  r catalog.revision%ROWTYPE;
  v_moved boolean;
  v_version integer;
BEGIN
  IF p_action NOT IN ('approve', 'reject', 'withdraw') THEN
    RAISE EXCEPTION 'unknown action' USING ERRCODE = '22023';
  END IF;
  -- Kilit sırası her yerde tesis → taslak → revizyon.
  SELECT place_id INTO v_place FROM catalog.revision WHERE id = p_revision;
  IF v_place IS NULL THEN
    RAISE EXCEPTION 'revision not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO p FROM catalog.place WHERE id = v_place FOR UPDATE;
  SELECT * INTO d FROM catalog.place_draft WHERE place_id = v_place FOR UPDATE;
  SELECT * INTO r FROM catalog.revision WHERE id = p_revision FOR UPDATE;
  IF r.status <> 'pending' THEN
    RAISE EXCEPTION 'invalid-state:revision_%', r.status USING ERRCODE = '55000';
  END IF;
  IF r.version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  IF p_action = 'withdraw' AND v_actor <> r.submitted_by_admin_id THEN
    RAISE EXCEPTION 'not-submitter' USING ERRCODE = '42501';
  END IF;
  IF p_action <> 'withdraw' AND (v_actor = r.submitted_by_admin_id OR v_actor = ANY (r.editor_ids)) THEN
    RAISE EXCEPTION 'four-eyes-violation' USING ERRCODE = '42501';
  END IF;

  IF p_action = 'approve' THEN
    IF d.version <> r.base_version OR sha256(convert_to(d.document::text, 'UTF8')) <> r.payload_sha256
       OR p.status IS DISTINCT FROM (CASE r.kind WHEN 'publish' THEN 'in_review' WHEN 'update' THEN 'published' ELSE 'suspended' END) THEN
      PERFORM catalog.stale_pending_revision(v_place);
      IF r.kind = 'publish' AND p.status = 'in_review' THEN
        UPDATE catalog.place SET status = 'draft', updated_at = now(), version = version + 1 WHERE id = v_place;
      END IF;
      PERFORM identity.admin_audit(v_actor, 'catalog.revision.approve', 'revision', r.id, 'failed', 'stale', NULL,
        jsonb_build_object('placeId', v_place, 'kind', r.kind, 'status', 'stale'), p_request_id, p_peer_ip);
      RETURN jsonb_build_object('outcome', 'stale', 'placeId', v_place);
    END IF;
    IF p.category = 'accommodation' AND NOT EXISTS (
         SELECT 1 FROM catalog.license l WHERE l.place_id = v_place AND l.superseded_at IS NULL
            AND l.verification_status = 'verified' AND l.expires_at > now()) THEN
      RAISE EXCEPTION 'precondition:license_unverified' USING ERRCODE = '22023';
    END IF;
    v_moved := catalog.apply_place_document(v_place, r.payload, r.submitted_by_admin_id, v_actor);
    IF r.kind <> 'update' THEN
      UPDATE catalog.place SET status = 'published', published_at = coalesce(published_at, now()), suspended_at = NULL,
          suspension_reason = NULL WHERE id = v_place;
    END IF;
    SELECT version INTO v_version FROM catalog.place WHERE id = v_place;
    UPDATE catalog.place_draft SET editor_ids = '{}'::uuid[] WHERE place_id = v_place;
  ELSIF r.kind = 'publish' AND p.status = 'in_review' THEN
    UPDATE catalog.place SET status = 'draft', updated_at = now(), version = version + 1 WHERE id = v_place;
  END IF;

  UPDATE catalog.revision
     SET status = CASE p_action WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'withdrawn' END,
         decided_by_admin_id = v_actor, decided_at = now(), decision_note = p_note, version = version + 1
   WHERE id = r.id;
  PERFORM identity.admin_audit(v_actor, 'catalog.revision.' || p_action, 'revision', r.id, 'success', p_note,
    jsonb_build_object('status', 'pending', 'placeStatus', p.status),
    jsonb_build_object('placeId', v_place, 'kind', r.kind, 'placeVersion', r.base_version), p_request_id, p_peer_ip);
  RETURN jsonb_build_object(
    'outcome', CASE p_action WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'withdrawn' END,
    'placeId', v_place, 'regionId', p.region_id, 'placeVersion', v_version,
    'published', p_action = 'approve' AND r.kind <> 'update', 'moved', coalesce(v_moved, false));
END
$$;

CREATE OR REPLACE FUNCTION catalog.apply_place_document(p_place uuid, p_doc jsonb, p_submitter uuid, p_approver uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ext, pg_temp AS $$
DECLARE
  v_old   catalog.place%ROWTYPE;
  v_loc   geography;
  v_moved boolean;
  v_src   jsonb := p_doc -> 'sources';
  c       record;
  v_url   text;
  v_host  text;
BEGIN
  SELECT * INTO STRICT v_old FROM catalog.place WHERE id = p_place FOR UPDATE;
  v_loc := ST_SetSRID(ST_MakePoint((p_doc #>> '{location,lon}')::float8, (p_doc #>> '{location,lat}')::float8), 4326)::geography;
  v_moved := NOT ST_Equals(v_old.location::geometry, v_loc::geometry);

  UPDATE catalog.place SET
      name = p_doc ->> 'name',
      -- Yayımlanmış adres değişmez (dış bağlantılar); ilk yayında taslaktaki ad esas.
      slug = CASE WHEN v_old.published_at IS NULL THEN p_doc ->> 'slug' ELSE slug END,
      subtype = p_doc ->> 'subtype',
      district_id = (p_doc ->> 'districtId')::uuid,
      description = p_doc ->> 'description',
      address_text = p_doc ->> 'addressText',
      location = v_loc,
      pet_allowed = (p_doc #>> '{petPolicy,allowed}')::boolean,
      pet_max_count = (p_doc #>> '{petPolicy,maxCount}')::smallint,
      pet_max_weight_kg = (p_doc #>> '{petPolicy,maxWeightKg}')::smallint,
      pet_fee_kurus = (p_doc #>> '{petPolicy,feeKurus}')::bigint,
      pet_fee_basis = p_doc #>> '{petPolicy,feeBasis}',
      pet_notes = p_doc #>> '{petPolicy,notes}',
      pet_policy_observed_at = (v_src -> '/petPolicy' ->> 'observedAt')::timestamptz,
      capacity_total = (p_doc ->> 'capacityTotal')::smallint,
      water_body = p_doc #>> '{water,body}',
      distance_to_water_m = (p_doc #>> '{water,distanceM}')::integer,
      deposit_percent = (p_doc #>> '{bookingPolicy,depositPercent}')::smallint,
      deposit_due_days = (p_doc #>> '{bookingPolicy,depositDueDays}')::smallint,
      free_cancellation_days = (p_doc #>> '{bookingPolicy,freeCancellationDays}')::smallint,
      field_sources = v_src,
      updated_by_admin_id = p_submitter, updated_at = now(), version = version + 1
   WHERE id = p_place;

  DELETE FROM catalog.place_tag t WHERE t.place_id = p_place AND t.value AND NOT (p_doc -> 'tags') ? t.tag_code;
  INSERT INTO catalog.place_tag AS t (place_id, tag_code, value, source, observed_at, observed_by_admin_id)
  SELECT p_place, code, true, replace(v_src -> '/tags' ->> 'source', 'owner_document', 'owner_written'),
         (v_src -> '/tags' ->> 'observedAt')::timestamptz, p_submitter
    FROM jsonb_array_elements_text(p_doc -> 'tags') AS code
  ON CONFLICT (place_id, tag_code) DO UPDATE SET value = true, source = EXCLUDED.source,
    observed_at = EXCLUDED.observed_at, observed_by_admin_id = EXCLUDED.observed_by_admin_id;

  -- Üniteler: belgede olmayan arşivlenir (fiyat geçmişi kalır).
  UPDATE catalog.unit u SET status = 'archived', updated_at = now()
   WHERE u.place_id = p_place AND u.status <> 'archived'
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_doc -> 'units') x WHERE (x ->> 'id')::uuid = u.id);
  INSERT INTO catalog.unit AS u (id, place_id, name, unit_type, capacity_adults, capacity_children, count, source, status, version)
  SELECT (x ->> 'id')::uuid, p_place, x ->> 'name', x ->> 'unitType', (x ->> 'capacityAdults')::smallint,
         (x ->> 'capacityChildren')::smallint, (x ->> 'count')::smallint, x -> 'source', 'active', (x ->> 'version')::integer
    FROM jsonb_array_elements(p_doc -> 'units') x
  ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, unit_type = EXCLUDED.unit_type,
    capacity_adults = EXCLUDED.capacity_adults, capacity_children = EXCLUDED.capacity_children, count = EXCLUDED.count,
    source = EXCLUDED.source, status = 'active', version = EXCLUDED.version, updated_at = now()
    WHERE u.place_id = p_place;
  DELETE FROM catalog.unit_tag t USING jsonb_array_elements(p_doc -> 'units') x
   WHERE t.unit_id = (x ->> 'id')::uuid AND t.value AND NOT (x -> 'tags') ? t.tag_code;
  INSERT INTO catalog.unit_tag AS t (unit_id, tag_code, value, source, observed_at, observed_by_admin_id)
  SELECT (x ->> 'id')::uuid, code, true, replace(x #>> '{source,source}', 'owner_document', 'owner_written'),
         (x #>> '{source,observedAt}')::timestamptz, p_submitter
    FROM jsonb_array_elements(p_doc -> 'units') x, jsonb_array_elements_text(x -> 'tags') AS code
  ON CONFLICT (unit_id, tag_code) DO UPDATE SET value = true, source = EXCLUDED.source,
    observed_at = EXCLUDED.observed_at, observed_by_admin_id = EXCLUDED.observed_by_admin_id;

  -- Deneyimler.
  UPDATE catalog.experience e SET status = 'archived', updated_at = now()
   WHERE e.place_id = p_place AND e.status <> 'archived'
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_doc -> 'experiences') x WHERE (x ->> 'id')::uuid = e.id);
  INSERT INTO catalog.experience AS e (id, place_id, name, duration_min, min_age, source, status, version)
  SELECT (x ->> 'id')::uuid, p_place, x ->> 'name', (x ->> 'durationMin')::smallint, (x ->> 'minAge')::smallint,
         x -> 'source', 'active', (x ->> 'version')::integer
    FROM jsonb_array_elements(p_doc -> 'experiences') x
  ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, duration_min = EXCLUDED.duration_min, min_age = EXCLUDED.min_age,
    source = EXCLUDED.source, status = 'active', version = EXCLUDED.version, updated_at = now()
    WHERE e.place_id = p_place;
  DELETE FROM catalog.experience_tag t USING jsonb_array_elements(p_doc -> 'experiences') x
   WHERE t.experience_id = (x ->> 'id')::uuid AND t.value AND NOT (x -> 'tags') ? t.tag_code;
  INSERT INTO catalog.experience_tag AS t (experience_id, tag_code, value, source, observed_at, observed_by_admin_id)
  SELECT (x ->> 'id')::uuid, code, true, replace(x #>> '{source,source}', 'owner_document', 'owner_written'),
         (x #>> '{source,observedAt}')::timestamptz, p_submitter
    FROM jsonb_array_elements(p_doc -> 'experiences') x, jsonb_array_elements_text(x -> 'tags') AS code
  ON CONFLICT (experience_id, tag_code) DO UPDATE SET value = true, source = EXCLUDED.source,
    observed_at = EXCLUDED.observed_at, observed_by_admin_id = EXCLUDED.observed_by_admin_id;

  -- Sezon: belgede olmayan geçersiz sayılır.
  UPDATE catalog.season s SET superseded_at = now(), updated_at = now()
   WHERE s.root_place_id = p_place AND s.superseded_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_doc -> 'seasons') x WHERE (x ->> 'id')::uuid = s.id);
  INSERT INTO catalog.season AS s (id, subject_type, unit_id, experience_id, place_id, root_place_id, starts_on, ends_on,
    recurring_yearly, state, observed_at, source, observed_by_admin_id, version)
  SELECT (x ->> 'id')::uuid, x ->> 'subjectType',
         CASE x ->> 'subjectType' WHEN 'unit' THEN (x ->> 'subjectId')::uuid END,
         CASE x ->> 'subjectType' WHEN 'experience' THEN (x ->> 'subjectId')::uuid END,
         CASE x ->> 'subjectType' WHEN 'place' THEN (x ->> 'subjectId')::uuid END,
         p_place, (x ->> 'from')::date, (x ->> 'to')::date, (x ->> 'recurring')::boolean, x ->> 'state',
         (x ->> 'observedAt')::timestamptz, x ->> 'source', p_submitter, (x ->> 'version')::integer
    FROM jsonb_array_elements(p_doc -> 'seasons') x
  ON CONFLICT (id) DO UPDATE SET starts_on = EXCLUDED.starts_on, ends_on = EXCLUDED.ends_on,
    recurring_yearly = EXCLUDED.recurring_yearly, state = EXCLUDED.state, observed_at = EXCLUDED.observed_at,
    source = EXCLUDED.source, version = EXCLUDED.version, superseded_at = NULL, updated_at = now()
    WHERE s.root_place_id = p_place;

  -- İletişim: önce hepsi emekli, sonra belgedekiler etkin (iki kanalın değer değiştirmesi çakışmaz). Türün ilk kanalı
  -- birincildir.
  UPDATE catalog.contact_channel SET status = 'retired', is_primary = false, updated_at = now()
   WHERE place_id = p_place AND status = 'active';
  INSERT INTO catalog.contact_channel AS k (id, place_id, type, value, is_primary, display_order, verified_at, status, version)
  SELECT (x ->> 'id')::uuid, p_place, x ->> 'type', x ->> 'value',
         row_number() OVER (PARTITION BY x ->> 'type' ORDER BY ord) = 1, (ord - 1)::smallint,
         (x ->> 'verifiedAt')::timestamptz, 'active', (x ->> 'version')::integer
    FROM jsonb_array_elements(p_doc -> 'contactChannels') WITH ORDINALITY AS a (x, ord)
  ON CONFLICT (id) DO UPDATE SET value = EXCLUDED.value, is_primary = EXCLUDED.is_primary,
    display_order = EXCLUDED.display_order, verified_at = EXCLUDED.verified_at, status = 'active',
    version = EXCLUDED.version, updated_at = now()
    WHERE k.place_id = p_place;

  -- Kanalın yönlendirme bağlantısı (PLC-03 AC3, EXT-01). Alan adı dört gözle onaylanır: revizyonu gönderen ekler,
  -- onaylayan onaylar (farkta görür). Var olan alan adının onayı ve iptali değişmez.
  FOR c IN SELECT (x ->> 'id')::uuid AS id, x ->> 'type' AS type, x ->> 'value' AS value
             FROM jsonb_array_elements(p_doc -> 'contactChannels') x
            WHERE x ->> 'type' IN ('whatsapp', 'instagram', 'website')
  LOOP
    v_url := CASE c.type WHEN 'whatsapp' THEN 'https://wa.me/' || substr(c.value, 2)
                         WHEN 'instagram' THEN 'https://www.instagram.com/' || c.value || '/'
                         ELSE c.value END;
    v_host := regexp_replace(lower(substring(v_url FROM '^https://([^/:?#]+)')), '^www\.', '');
    INSERT INTO outbound.allowed_domain (domain, purpose, added_by_admin_id, approved_by_admin_id)
    VALUES (v_host, 'direct', p_submitter, p_approver) ON CONFLICT (domain) DO NOTHING;
    UPDATE outbound.outbound_link SET url = v_url, allowed_domain = v_host, status = 'active',
        template_kind = CASE c.type WHEN 'whatsapp' THEN 'whatsapp_prefill' ELSE 'static' END,
        updated_at = now(), version = version + 1
      WHERE contact_channel_id = c.id AND (url, allowed_domain, status) IS DISTINCT FROM (v_url, v_host, 'active');
    IF NOT EXISTS (SELECT 1 FROM outbound.outbound_link WHERE contact_channel_id = c.id) THEN
      INSERT INTO outbound.outbound_link (place_id, contact_channel_id, kind, url, allowed_domain, template_kind, created_by_admin_id)
      VALUES (p_place, c.id, 'direct', v_url, v_host,
              CASE c.type WHEN 'whatsapp' THEN 'whatsapp_prefill' ELSE 'static' END, p_submitter);
    END IF;
  END LOOP;

  -- Fotoğraflar: yalnız bu tesisin temiz fotoğrafı. Belgeden çıkan fotoğrafın dosyası silinmek üzere işaretlenir.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_doc -> 'photos') x
              WHERE NOT EXISTS (SELECT 1 FROM media.media m
                                 WHERE m.id = (x ->> 'mediaId')::uuid AND m.place_id = p_place AND m.kind = 'place_photo'
                                   AND m.state = 'clean' AND m.deleted_at IS NULL)) THEN
    RAISE EXCEPTION 'precondition:photo_not_ready' USING ERRCODE = '22023';
  END IF;
  UPDATE media.media m SET deleted_at = now(), updated_at = now(), version = m.version + 1
    FROM catalog.place_media pm
   WHERE pm.place_id = p_place AND pm.media_id = m.id AND m.deleted_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_doc -> 'photos') x WHERE (x ->> 'mediaId')::uuid = m.id);
  DELETE FROM catalog.place_media pm WHERE pm.place_id = p_place
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_doc -> 'photos') x WHERE (x ->> 'mediaId')::uuid = pm.media_id);
  UPDATE catalog.place_media SET is_cover = false WHERE place_id = p_place AND is_cover;
  INSERT INTO catalog.place_media AS pm (place_id, media_id, sort_order, is_cover, alt_text, credit, added_by_admin_id)
  SELECT p_place, (x ->> 'mediaId')::uuid, (x ->> 'sortOrder')::smallint,
         row_number() OVER (ORDER BY (x ->> 'sortOrder')::integer, x ->> 'mediaId') = 1, x ->> 'alt', x ->> 'credit', p_submitter
    FROM jsonb_array_elements(p_doc -> 'photos') x
  ON CONFLICT (place_id, media_id) DO UPDATE SET sort_order = EXCLUDED.sort_order, is_cover = EXCLUDED.is_cover,
    alt_text = EXCLUDED.alt_text, credit = EXCLUDED.credit;
  RETURN v_moved;
END
$$;

CREATE OR REPLACE FUNCTION outbound.admin_update_partner(p_session_id uuid, p_partner uuid, p_name text, p_disclosure text, p_tracking text,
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

CREATE OR REPLACE FUNCTION outbound.admin_decide_domain(p_session_id uuid, p_request uuid, p_action text, p_note text, p_request_id text,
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

CREATE OR REPLACE FUNCTION outbound.link_domain(p_url text, p_kind text, p_partner uuid) RETURNS text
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

CREATE OR REPLACE FUNCTION outbound.match_domain(p_url text, p_kind text, p_partner uuid) RETURNS text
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

DROP FUNCTION identity.return_waitlist_invite(uuid);
DROP FUNCTION identity.deletion_notice_is_live(uuid);
DROP FUNCTION catalog.claim_report_alerts(uuid, uuid[]);
DROP FUNCTION catalog.report_alert_lost(catalog.report_alert);
ALTER TABLE catalog.report_alert DROP COLUMN delivered_at, DROP COLUMN tries, DROP COLUMN claimed_at, DROP COLUMN mail_ids;
CREATE FUNCTION catalog.claim_report_alerts(p_report uuid) RETURNS TABLE (report uuid, alert text, official boolean, received_at timestamptz, due_at timestamptz)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH due AS (
    SELECT r.id, k.kind, k.rank, r.source = 'official_notice' AS official, r.received_at AS got, r.sla_due_at AS due
      FROM catalog.report r
     CROSS JOIN LATERAL (VALUES ('received', 0, r.created_at), ('warning', 1, r.received_at + interval '12 hours'),
                                ('alarm', 2, r.received_at + interval '20 hours'), ('breached', 3, r.sla_due_at)) k(kind, rank, at)
     WHERE r.status IN ('open', 'in_progress') AND k.at <= now()
       AND CASE WHEN p_report IS NULL THEN r.source = 'official_notice' AND k.rank > 0
                ELSE r.id = p_report AND r.priority IN ('p0', 'p1') AND k.rank = 0 END
       AND NOT EXISTS (SELECT 1 FROM catalog.report_alert a WHERE a.report_id = r.id AND a.kind = k.kind)
     ORDER BY r.sla_due_at, r.id, k.rank
     LIMIT 300
  ), claimed AS (
    INSERT INTO catalog.report_alert (report_id, kind) SELECT id, kind FROM due ON CONFLICT DO NOTHING RETURNING report_id, kind
  )
  SELECT DISTINCT ON (d.due, d.id) d.id, d.kind, d.official, d.got, d.due
    FROM due d JOIN claimed c ON c.report_id = d.id AND c.kind = d.kind
   ORDER BY d.due, d.id, d.rank DESC
$$;
REVOKE ALL ON FUNCTION catalog.claim_report_alerts(uuid) FROM PUBLIC;
DROP FUNCTION identity.admin_still_has_role(uuid, text[]);
UPDATE platform.setting SET value = jsonb_set(value, '{ai-anon}', jsonb_build_array(value -> 'ai-anon' -> 0))
 WHERE key = 'rate_limits' AND jsonb_array_length(value -> 'ai-anon') = 2;
-- Yalnız kanaldan gelen alan adı geri almada `direct` olur (0083'teki anlamı); maskelenen gerekçeler geri gelmez.
ALTER TABLE outbound.allowed_domain DROP CONSTRAINT allowed_domain_suffix_ck, DROP CONSTRAINT allowed_domain_channel_ck, DROP CONSTRAINT allowed_domain_purpose_ck;
UPDATE outbound.allowed_domain SET purpose = 'direct' WHERE purpose = 'channel';
ALTER TABLE outbound.allowed_domain ADD CONSTRAINT allowed_domain_purpose_ck CHECK (purpose IN ('direct', 'affiliate', 'both')), DROP COLUMN channel;

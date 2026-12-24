-- migrate:up
-- Güvenlik incelemesi (24.12.2026; G-110): BUS-01, SES-02, NET-03, LOG-01.
--
-- 1. Belge doğrulamada dört göz (ADM-02 AC3). 0072 yalnız bilgiyi SON yazanı tutuyordu: hem veri girişi hem doğrulayıcı
--    rolü olan kişi numarayı yazıp, başka bir editör küçük bir düzeltme (ör. unvan) yaptıktan sonra kendi yazdığı
--    numarayı doğrulayabiliyordu. Artık son olumlu sorgudan bu yana bilgiyi yazan herkes tutulur (`license_editor_ids`)
--    ve hiçbiri doğrulayamaz. Liste tetikleyicide kurulur: panelin rolüne bu sütunda yazma yetkisi verilmez. Var olan
--    satırlarda son yazan `license_entered_by_admin_id` sütunundadır ve ilk değişiklikte listeye girer; doldurma gerekmez.
-- 2. Rol talebi (ADM-07 AC2): talebi açan kişi onay anında etkin ve `admin` rolünde olmalı. Rol verilen kişinin açık
--    oturumları kapanır; eski oturum kimliği yeni yetki kazanmaz (rol alınınca 0060 tetikleyicisi zaten kapatıyordu).
-- 3. Denetim kaydı: fonksiyonların yazdığı satırlarda da güvenilen vekilin bildirdiği istemci adresi (`declared_ip`).
--    Değeri api-admin bağlantıyı alırken `travel.declared_ip` ayarına yazar (platform/database.ts); yoksa boş kalır.
--    Gerekçedeki e-posta ve telefon maskelenir (LOG-02).
-- 4. Kuyruk komutu: beklerken isteyenin adminliği düştüyse uygulanmaz (AZ-05).
-- 5. Talep haritası (DAT-01): "en az 3" eşiği arama değil kişi sayar.
-- 6. Yeniden denenen bildirim işi kapanmış oylamayı duyurmaz (BUS-05).
ALTER TABLE catalog.place_draft ADD COLUMN license_editor_ids uuid[] NOT NULL DEFAULT '{}'::uuid[];

CREATE OR REPLACE FUNCTION catalog.trg_place_draft_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF current_user <> 'app_admin' THEN
    RETURN NEW;
  END IF;
  IF NEW.place_id <> OLD.place_id OR NEW.created_at <> OLD.created_at OR NOT NEW.editor_ids @> OLD.editor_ids THEN
    RAISE EXCEPTION 'place draft identity and editors are append-only' USING ERRCODE = '42501';
  END IF;
  IF NEW.document IS DISTINCT FROM OLD.document
     AND (NEW.version <> OLD.version + 1 OR NOT NEW.updated_by_admin_id = ANY (NEW.editor_ids)) THEN
    RAISE EXCEPTION 'place draft change must record its editor and version' USING ERRCODE = '42501';
  END IF;
  IF NEW.license IS DISTINCT FROM OLD.license
     AND (NEW.license_version <> OLD.license_version + 1
          OR NEW.license_entered_by_admin_id IS DISTINCT FROM NEW.updated_by_admin_id) THEN
    RAISE EXCEPTION 'license change must record who entered it' USING ERRCODE = '42501';
  END IF;
  -- Belge bilgisini yazanlar: uygulama bu sütunu yazamaz, liste burada kurulur. Bakanlık sorgusundan geçmiş bilgi
  -- değiştirilince liste yeniden başlar; geçmemiş bilgi değiştirilince önceki yazanlar listede kalır.
  NEW.license_editor_ids := OLD.license_editor_ids;
  IF NEW.license IS DISTINCT FROM OLD.license THEN
    IF EXISTS (SELECT 1 FROM catalog.license l
                WHERE l.place_id = OLD.place_id AND l.superseded_at IS NULL AND l.verification_status IN ('verified', 'expired')
                  AND l.license_type = OLD.license ->> 'licenseType' AND l.license_number = OLD.license ->> 'licenseNumber'
                  AND l.holder_name = OLD.license ->> 'holderName') THEN
      NEW.license_editor_ids := '{}'::uuid[];
    ELSIF OLD.license_entered_by_admin_id IS NOT NULL AND NOT OLD.license_entered_by_admin_id = ANY (NEW.license_editor_ids) THEN
      NEW.license_editor_ids := NEW.license_editor_ids || OLD.license_entered_by_admin_id;
    END IF;
    IF NOT NEW.updated_by_admin_id = ANY (NEW.license_editor_ids) THEN
      NEW.license_editor_ids := NEW.license_editor_ids || NEW.updated_by_admin_id;
    END IF;
  END IF;
  IF NEW.license IS NOT DISTINCT FROM OLD.license
     AND NEW.license_entered_by_admin_id IS DISTINCT FROM OLD.license_entered_by_admin_id THEN
    RAISE EXCEPTION 'license author cannot change without the license' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION catalog.admin_verify_license(p_session_id uuid, p_place uuid, p_version integer, p_outcome text, p_type text,
  p_normalized text, p_title_match text, p_queried_at timestamptz, p_evidence uuid, p_notes text,
  p_request_id text, p_peer_ip inet) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_verifier']);
  p catalog.place%ROWTYPE;
  d catalog.place_draft%ROWTYPE;
  c catalog.license%ROWTYPE;
  v_has_current boolean;
  v_same boolean;
  v_becomes_current boolean;
  v_id uuid;
  v_unpublished boolean := false;
BEGIN
  SELECT * INTO p FROM catalog.place WHERE id = p_place FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'place not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM catalog.ensure_place_draft(p_place);
  SELECT * INTO d FROM catalog.place_draft WHERE place_id = p_place FOR UPDATE;
  IF p.category <> 'accommodation' OR d.license IS NULL THEN
    RAISE EXCEPTION 'invalid-state:license_missing' USING ERRCODE = '55000';
  END IF;
  IF p.status = 'archived' THEN
    RAISE EXCEPTION 'invalid-state:place_archived' USING ERRCODE = '55000';
  END IF;
  IF d.license_version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  -- Bilginin herhangi bir parçasını yazan kişi doğrulayamaz; son yazan başkası olsa bile (BUS-01).
  IF v_actor = d.license_entered_by_admin_id OR v_actor = ANY (d.license_editor_ids) THEN
    RAISE EXCEPTION 'four-eyes-violation' USING ERRCODE = '42501';
  END IF;
  IF d.license ->> 'licenseType' <> p_type OR d.license ->> 'normalized' <> p_normalized THEN
    RAISE EXCEPTION 'precondition:license_mismatch' USING ERRCODE = '22023';
  END IF;
  IF p_outcome = 'verified' AND p_title_match = 'mismatch' THEN
    RAISE EXCEPTION 'precondition:title_mismatch' USING ERRCODE = '22023';
  END IF;
  IF p_queried_at > now() OR p_queried_at < now() - interval '7 days' THEN
    RAISE EXCEPTION 'precondition:queried_at_range' USING ERRCODE = '22023';
  END IF;
  -- Kanıt: bu tesisin temiz `license_evidence` dosyası ve daha önce kullanılmamış (her sorgunun kendi kanıtı).
  PERFORM 1 FROM media.media m WHERE m.id = p_evidence AND m.place_id = p_place AND m.kind = 'license_evidence'
      AND m.state = 'clean' AND m.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'precondition:evidence_not_ready' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM catalog.license WHERE evidence_media_id = p_evidence) THEN
    RAISE EXCEPTION 'precondition:evidence_used' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO c FROM catalog.license WHERE place_id = p_place AND superseded_at IS NULL FOR UPDATE;
  v_has_current := FOUND;
  v_same := v_has_current AND c.license_type = p_type AND c.license_number_normalized = p_normalized;
  v_becomes_current := p_outcome = 'verified' OR v_same OR NOT v_has_current;
  IF v_becomes_current AND v_has_current THEN
    UPDATE catalog.license SET superseded_at = now(), updated_at = now(), version = version + 1 WHERE id = c.id;
  END IF;
  INSERT INTO catalog.license (place_id, license_type, license_number, license_number_normalized, holder_name,
    submitted_by_admin_id, superseded_at)
  VALUES (p_place, p_type, d.license ->> 'licenseNumber', p_normalized, d.license ->> 'holderName',
    d.license_entered_by_admin_id, CASE WHEN v_becomes_current THEN NULL ELSE now() END)
  RETURNING id INTO v_id;
  UPDATE catalog.license SET verification_status = p_outcome, verified_by_admin_id = v_actor, query_performed_at = p_queried_at,
      title_match = p_title_match, evidence_media_id = p_evidence, notes = p_notes,
      verified_at = CASE p_outcome WHEN 'verified' THEN p_queried_at END,
      invalid_reason = CASE p_outcome WHEN 'invalid' THEN coalesce(left(p_notes, 500), 'KTB sorgusu: ' || p_title_match) END,
      updated_at = now()
   WHERE id = v_id;
  IF v_becomes_current AND v_has_current THEN
    UPDATE catalog.license SET superseded_by_id = v_id WHERE id = c.id;
  END IF;
  -- Doğrulama tesisin bilgisini değiştirmez: "son değişiklik" ve onu yapan kişi editörünkinde kalır.
  UPDATE catalog.place_draft SET license_version = license_version + 1 WHERE place_id = p_place;
  IF p_outcome = 'verified' THEN
    UPDATE catalog.freshness_task SET status = 'done', completed_at = now(), completed_by_admin_id = v_actor
     WHERE place_id = p_place AND field = 'license' AND status = 'open';
  ELSIF v_same AND p.status = 'published' THEN
    UPDATE catalog.place SET status = 'suspended', suspended_at = now(), suspension_reason = 'license_invalid',
        updated_by_admin_id = v_actor, updated_at = now(), version = version + 1 WHERE id = p_place;
    PERFORM catalog.stale_pending_revision(p_place);
    v_unpublished := true;
  END IF;
  PERFORM identity.admin_audit(v_actor, 'catalog.license.verify', 'license', v_id, 'success', NULL,
    CASE WHEN v_has_current THEN jsonb_build_object('verificationStatus', c.verification_status) END,
    jsonb_build_object('placeId', p_place, 'verificationStatus', p_outcome, 'titleMatch', p_title_match,
      'evidenceMediaId', p_evidence, 'placeSuspended', v_unpublished), p_request_id, p_peer_ip);
  RETURN jsonb_build_object('id', v_id, 'unpublished', v_unpublished);
END
$$;

CREATE OR REPLACE FUNCTION identity.admin_role_decide(p_session_id uuid, p_request uuid, p_approve boolean, p_version integer,
  p_note text, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_actor uuid := identity.admin_actor_from_session(p_session_id, p_approve);
  r identity.admin_role_change_request%ROWTYPE;
  v_before text[];
  v_after text[];
  v_target_status text;
BEGIN
  PERFORM identity.admin_role_requests_expire();
  SELECT * INTO r FROM identity.admin_role_change_request WHERE id = p_request FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'role change request not found' USING ERRCODE = 'P0002';
  END IF;
  -- Durum sürümden önce: süresi ilk dokunuşta geçen talepte istemcinin sürümü eskidir, doğru yanıt "süresi geçti".
  IF r.status <> 'pending' THEN
    RAISE EXCEPTION 'invalid-state:request_%', r.status USING ERRCODE = '55000';
  END IF;
  IF r.version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  IF v_actor = r.requested_by_admin_id OR v_actor = r.target_admin_id THEN
    RAISE EXCEPTION 'four-eyes-violation' USING ERRCODE = '42501';
  END IF;
  IF NOT p_approve THEN
    UPDATE identity.admin_role_change_request
       SET status = 'rejected', decided_by_admin_id = v_actor, decided_at = now(), decision_note = p_note,
           version = version + 1
     WHERE id = r.id;
    PERFORM identity.admin_audit(v_actor, 'admin.role.rejected', 'admin_role_change_request', r.id, 'success', p_note,
      jsonb_build_object('status', 'pending'), jsonb_build_object('status', 'rejected'), p_request_id, p_peer_ip);
    RETURN;
  END IF;
  -- Son admin denetimi ve atama yazımı yarışsız: ilk kurulumla aynı kilit (BUS-02).
  LOCK TABLE identity.admin_role_assignment IN SHARE ROW EXCLUSIVE MODE;
  -- Kilidi beklerken onaylayanın kendi admin rolü (eşzamanlı karşılıklı alma) düşmüş olabilir: kilitten sonra yeniden.
  IF NOT EXISTS (SELECT 1 FROM identity.admin_role_assignment
                  WHERE admin_user_id = v_actor AND role = 'admin' AND revoked_at IS NULL) THEN
    RAISE EXCEPTION 'not-admin' USING ERRCODE = '42501';
  END IF;
  -- Talep iki yöneticinin kararıdır: açan kişi bu arada adminlikten alındıysa ya da kapatıldıysa tek onay yetmez (BUS-01).
  IF NOT EXISTS (SELECT 1 FROM identity.admin_role_assignment a JOIN identity.admin_user u ON u.id = a.admin_user_id
                  WHERE a.admin_user_id = r.requested_by_admin_id AND a.role = 'admin' AND a.revoked_at IS NULL AND u.status = 'active') THEN
    RAISE EXCEPTION 'invalid-state:requester_not_admin' USING ERRCODE = '55000';
  END IF;
  SELECT status INTO v_target_status FROM identity.admin_user WHERE id = r.target_admin_id FOR UPDATE;
  IF r.action = 'grant' AND v_target_status <> 'active' THEN
    RAISE EXCEPTION 'invalid-state:target_disabled' USING ERRCODE = '55000';
  END IF;
  v_before := identity.admin_active_roles(r.target_admin_id);
  IF r.action = 'grant' THEN
    IF r.role = ANY (v_before) THEN
      RAISE EXCEPTION 'invalid-state:role_already_held' USING ERRCODE = '55000';
    END IF;
    INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via, granted_via_request_id)
    VALUES (r.target_admin_id, r.role, 'request', r.id);
    -- Eski oturum kimliği yeni yetki kazanmaz (SES-02): kişi yeniden giriş yapar.
    UPDATE identity.admin_session SET revoked_at = now(), revoke_reason = 'role_changed'
     WHERE admin_user_id = r.target_admin_id AND revoked_at IS NULL;
  ELSE
    IF NOT r.role = ANY (v_before) THEN
      RAISE EXCEPTION 'invalid-state:role_not_held' USING ERRCODE = '55000';
    END IF;
    IF r.role = 'admin' AND NOT EXISTS (
         SELECT 1 FROM identity.admin_role_assignment a JOIN identity.admin_user u ON u.id = a.admin_user_id
          WHERE a.role = 'admin' AND a.revoked_at IS NULL AND u.status = 'active' AND a.admin_user_id <> r.target_admin_id) THEN
      RAISE EXCEPTION 'last-admin' USING ERRCODE = '55000';
    END IF;
    UPDATE identity.admin_role_assignment SET revoked_at = now(), revoked_via_request_id = r.id
     WHERE admin_user_id = r.target_admin_id AND role = r.role AND revoked_at IS NULL;
  END IF;
  UPDATE identity.admin_role_change_request
     SET status = 'approved', decided_by_admin_id = v_actor, decided_at = now(), decision_note = p_note,
         version = version + 1
   WHERE id = r.id;
  UPDATE identity.admin_user SET version = version + 1 WHERE id = r.target_admin_id;
  v_after := identity.admin_active_roles(r.target_admin_id);
  PERFORM identity.admin_audit(v_actor, CASE r.action WHEN 'grant' THEN 'admin.role.granted' ELSE 'admin.role.revoked' END,
    'admin_user', r.target_admin_id, 'success', coalesce(p_note, r.reason),
    jsonb_build_object('roles', to_jsonb(v_before)), jsonb_build_object('roles', to_jsonb(v_after), 'requestId', r.id),
    p_request_id, p_peer_ip);
END
$$;

-- Gerekçe serbest metindir ve denetim kaydı değiştirilemez: e-posta ve telefon yazılmadan önce maskelenir (LOG-02).
-- Kurallar platform/redaction.ts `scrubText` ile aynı.
CREATE FUNCTION platform.scrub_reason(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT regexp_replace(
    regexp_replace(p_text, '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[REDACTED]', 'g'),
    '(?<![\w-])(?:\+\d(?:[ ().-]{0,2}\d){7,14}|(?:90[ .-]?)?(?:0[ ]?)?\(?5\d{2}\)?[ .-]?\d{3}[ .-]?\d{2}[ .-]?\d{2}|0[ ]?\(?[2-4]\d{2}\)?[ .-]?\d{3}[ .-]?\d{2}[ .-]?\d{2})(?![\w-])',
    '[REDACTED]', 'g')
$$;
REVOKE ALL ON FUNCTION platform.scrub_reason(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION identity.admin_audit(p_actor uuid, p_action text, p_object_type text, p_object uuid, p_outcome text,
  p_reason text, p_before jsonb, p_after jsonb, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO platform.audit_log (actor_kind, actor_id, actor_roles, action, object_type, object_id, outcome, reason,
                                  before, after, request_id, peer_ip, declared_ip)
  VALUES ('admin', p_actor, identity.admin_active_roles(p_actor), p_action, p_object_type, p_object, p_outcome,
          left(platform.scrub_reason(p_reason), 500), p_before, p_after, left(p_request_id, 64), p_peer_ip,
          nullif(current_setting('travel.declared_ip', true), '')::inet)
$$;

CREATE OR REPLACE FUNCTION platform.claim_job_command() RETURNS TABLE (id uuid, queue text, kind text, job_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM platform.job_commands_expire();
  -- Komut beklerken isteyenin adminliği düştüyse uygulanmaz (AZ-05).
  UPDATE platform.job_command c SET status = 'expired', finished_at = now(), result_code = 'requester_not_admin'
   WHERE c.status = 'pending'
     AND NOT EXISTS (SELECT 1 FROM identity.admin_role_assignment a JOIN identity.admin_user u ON u.id = a.admin_user_id
                      WHERE a.admin_user_id = c.requested_by_admin_id AND a.role = 'admin' AND a.revoked_at IS NULL AND u.status = 'active');
  RETURN QUERY
  UPDATE platform.job_command c SET status = 'running', claimed_at = now()
   WHERE c.id = (SELECT x.id FROM platform.job_command x WHERE x.status = 'pending'
                  ORDER BY x.created_at, x.id LIMIT 1 FOR UPDATE SKIP LOCKED)
  RETURNING c.id, c.queue, c.kind, c.job_id;
END
$$;

CREATE OR REPLACE FUNCTION platform.admin_search_demand(p_days integer, p_min integer)
RETURNS TABLE (dim text, key text, label text, searches integer, empty integer, uncovered integer, extra integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 30 OR p_min IS NULL OR p_min NOT BETWEEN 3 AND 50 THEN
    RAISE EXCEPTION 'days must be between 1 and 30, minimum group between 3 and 50' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  WITH s AS MATERIALIZED (
    -- Aynı kişinin (yoksa aynı planın) aramaları tek kişi sayılır; oturumsuz aramada kişi bilinmez, her arama ayrıdır.
    SELECT r.id, coalesce(r.user_id, r.trip_id, r.id) AS person, r.created_at, r.origin_district_id, r.max_drive_minutes, r.vibe_tags, r.accommodation_types,
           CASE WHEN cardinality(r.region_ids) > 0 THEN r.region_ids ELSE r.coverage_region_ids END AS regions,
           r.result_count = 0 AS is_empty, NOT r.in_coverage AS is_uncovered, r.source = 'group' AS is_group
      FROM radar.radar_search r
     WHERE r.expires_at > now() + interval '30 days' - make_interval(days => p_days)
  ), rows AS (
    SELECT 'origin' AS d, coalesce(g.slug, 'unknown') AS k,
           CASE WHEN g.id IS NULL THEN 'unknown' ELSE g.district_name || ', ' || g.province_name END AS l, s.*
      FROM s LEFT JOIN geo.district g ON g.id = s.origin_district_id
    UNION ALL
    SELECT 'region', coalesce(c.slug, 'unknown'), coalesce(c.name, 'unknown'), s.*
      FROM s LEFT JOIN LATERAL unnest(s.regions) AS x(region_id) ON true LEFT JOIN catalog.region c ON c.id = x.region_id
    UNION ALL
    SELECT 'vibe', v.t ->> 'tag', coalesce(t.label_tr, v.t ->> 'tag'), s.*
      FROM s CROSS JOIN LATERAL jsonb_array_elements(s.vibe_tags) AS v(t) LEFT JOIN catalog.tag t ON t.code = v.t ->> 'tag'
    UNION ALL
    SELECT 'accommodation', a.code, a.code, s.*
      FROM s CROSS JOIN LATERAL unnest(s.accommodation_types) AS a(code)
    UNION ALL
    SELECT 'drive', coalesce(s.max_drive_minutes::text, 'unknown'), coalesce(s.max_drive_minutes::text, 'unknown'), s.* FROM s
  ), grouped AS (
    SELECT r.d, r.k, r.l, count(DISTINCT r.id)::integer AS n, count(DISTINCT r.id) FILTER (WHERE r.is_empty)::integer AS e,
           count(DISTINCT r.id) FILTER (WHERE r.is_uncovered)::integer AS u, count(DISTINCT r.person)::integer AS p
      FROM rows r GROUP BY 1, 2, 3
  ), folded AS (
    SELECT g.d, CASE WHEN g.p < p_min THEN 'other' ELSE g.k END AS k, CASE WHEN g.p < p_min THEN 'other' ELSE g.l END AS l,
           sum(g.n)::integer AS n, sum(g.e)::integer AS e, sum(g.u)::integer AS u
      FROM grouped g GROUP BY 1, 2, 3
  ), others AS (
    SELECT r.d, count(DISTINCT r.person)::integer AS p
      FROM rows r JOIN grouped g ON g.d = r.d AND g.k = r.k AND g.l = r.l AND g.p < p_min GROUP BY 1
  )
  SELECT 'total', '', '', count(*)::integer, count(*) FILTER (WHERE s.is_empty)::integer,
         count(*) FILTER (WHERE s.is_uncovered)::integer, count(*) FILTER (WHERE s.is_group)::integer FROM s
  UNION ALL
  SELECT 'day', to_char(x.d, 'YYYY-MM-DD'), '', count(s.id)::integer, count(s.id) FILTER (WHERE s.is_empty)::integer,
         count(s.id) FILTER (WHERE s.is_uncovered)::integer, 0
    FROM generate_series((now() AT TIME ZONE 'Europe/Istanbul')::date - (p_days - 1), (now() AT TIME ZONE 'Europe/Istanbul')::date,
                         interval '1 day') AS x(d)
    LEFT JOIN s ON (s.created_at AT TIME ZONE 'Europe/Istanbul')::date = x.d::date
   GROUP BY x.d
  UNION ALL
  SELECT f.d, f.k, f.l, f.n, f.e, f.u, 0 FROM folded f LEFT JOIN others o ON o.d = f.d
   WHERE f.k <> 'other' OR o.p >= p_min;
END
$$;

-- Ölen bildirim işi sonradan yeniden denenince eski haber gitmesin (BUS-05): oylama hâlâ açık mı?
CREATE FUNCTION trips.notice_poll_is_open(p_poll uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM trips.poll p WHERE p.id = p_poll AND p.status = 'open')
$$;
REVOKE ALL ON FUNCTION trips.notice_poll_is_open(uuid) FROM PUBLIC;

-- migrate:down
DROP FUNCTION trips.notice_poll_is_open(uuid);

CREATE OR REPLACE FUNCTION platform.admin_search_demand(p_days integer, p_min integer)
RETURNS TABLE (dim text, key text, label text, searches integer, empty integer, uncovered integer, extra integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 30 OR p_min IS NULL OR p_min NOT BETWEEN 3 AND 50 THEN
    RAISE EXCEPTION 'days must be between 1 and 30, minimum group between 3 and 50' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  WITH s AS MATERIALIZED (
    SELECT r.id, r.created_at, r.origin_district_id, r.max_drive_minutes, r.vibe_tags, r.accommodation_types,
           CASE WHEN cardinality(r.region_ids) > 0 THEN r.region_ids ELSE r.coverage_region_ids END AS regions,
           r.result_count = 0 AS is_empty, NOT r.in_coverage AS is_uncovered, r.source = 'group' AS is_group
      FROM radar.radar_search r
     WHERE r.expires_at > now() + interval '30 days' - make_interval(days => p_days)
  ), rows AS (
    SELECT 'origin' AS d, coalesce(g.slug, 'unknown') AS k,
           CASE WHEN g.id IS NULL THEN 'unknown' ELSE g.district_name || ', ' || g.province_name END AS l, s.*
      FROM s LEFT JOIN geo.district g ON g.id = s.origin_district_id
    UNION ALL
    SELECT 'region', coalesce(c.slug, 'unknown'), coalesce(c.name, 'unknown'), s.*
      FROM s LEFT JOIN LATERAL unnest(s.regions) AS x(region_id) ON true LEFT JOIN catalog.region c ON c.id = x.region_id
    UNION ALL
    SELECT 'vibe', v.t ->> 'tag', coalesce(t.label_tr, v.t ->> 'tag'), s.*
      FROM s CROSS JOIN LATERAL jsonb_array_elements(s.vibe_tags) AS v(t) LEFT JOIN catalog.tag t ON t.code = v.t ->> 'tag'
    UNION ALL
    SELECT 'accommodation', a.code, a.code, s.*
      FROM s CROSS JOIN LATERAL unnest(s.accommodation_types) AS a(code)
    UNION ALL
    SELECT 'drive', coalesce(s.max_drive_minutes::text, 'unknown'), coalesce(s.max_drive_minutes::text, 'unknown'), s.* FROM s
  ), grouped AS (
    SELECT r.d, r.k, r.l, count(DISTINCT r.id)::integer AS n, count(DISTINCT r.id) FILTER (WHERE r.is_empty)::integer AS e,
           count(DISTINCT r.id) FILTER (WHERE r.is_uncovered)::integer AS u
      FROM rows r GROUP BY 1, 2, 3
  ), folded AS (
    SELECT g.d, CASE WHEN g.n < p_min THEN 'other' ELSE g.k END AS k, CASE WHEN g.n < p_min THEN 'other' ELSE g.l END AS l,
           sum(g.n)::integer AS n, sum(g.e)::integer AS e, sum(g.u)::integer AS u
      FROM grouped g GROUP BY 1, 2, 3
  )
  SELECT 'total', '', '', count(*)::integer, count(*) FILTER (WHERE s.is_empty)::integer,
         count(*) FILTER (WHERE s.is_uncovered)::integer, count(*) FILTER (WHERE s.is_group)::integer FROM s
  UNION ALL
  SELECT 'day', to_char(x.d, 'YYYY-MM-DD'), '', count(s.id)::integer, count(s.id) FILTER (WHERE s.is_empty)::integer,
         count(s.id) FILTER (WHERE s.is_uncovered)::integer, 0
    FROM generate_series((now() AT TIME ZONE 'Europe/Istanbul')::date - (p_days - 1), (now() AT TIME ZONE 'Europe/Istanbul')::date,
                         interval '1 day') AS x(d)
    LEFT JOIN s ON (s.created_at AT TIME ZONE 'Europe/Istanbul')::date = x.d::date
   GROUP BY x.d
  UNION ALL
  SELECT f.d, f.k, f.l, f.n, f.e, f.u, 0 FROM folded f WHERE f.n >= p_min;
END
$$;

CREATE OR REPLACE FUNCTION platform.claim_job_command() RETURNS TABLE (id uuid, queue text, kind text, job_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM platform.job_commands_expire();
  RETURN QUERY
  UPDATE platform.job_command c SET status = 'running', claimed_at = now()
   WHERE c.id = (SELECT x.id FROM platform.job_command x WHERE x.status = 'pending'
                  ORDER BY x.created_at, x.id LIMIT 1 FOR UPDATE SKIP LOCKED)
  RETURNING c.id, c.queue, c.kind, c.job_id;
END
$$;

CREATE OR REPLACE FUNCTION identity.admin_audit(p_actor uuid, p_action text, p_object_type text, p_object uuid, p_outcome text,
  p_reason text, p_before jsonb, p_after jsonb, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO platform.audit_log (actor_kind, actor_id, actor_roles, action, object_type, object_id, outcome, reason,
                                  before, after, request_id, peer_ip)
  VALUES ('admin', p_actor, identity.admin_active_roles(p_actor), p_action, p_object_type, p_object, p_outcome,
          left(p_reason, 500), p_before, p_after, left(p_request_id, 64), p_peer_ip)
$$;
DROP FUNCTION platform.scrub_reason(text);

CREATE OR REPLACE FUNCTION identity.admin_role_decide(p_session_id uuid, p_request uuid, p_approve boolean, p_version integer,
  p_note text, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_actor uuid := identity.admin_actor_from_session(p_session_id, p_approve);
  r identity.admin_role_change_request%ROWTYPE;
  v_before text[];
  v_after text[];
  v_target_status text;
BEGIN
  PERFORM identity.admin_role_requests_expire();
  SELECT * INTO r FROM identity.admin_role_change_request WHERE id = p_request FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'role change request not found' USING ERRCODE = 'P0002';
  END IF;
  -- Durum sürümden önce: süresi ilk dokunuşta geçen talepte istemcinin sürümü eskidir, doğru yanıt "süresi geçti".
  IF r.status <> 'pending' THEN
    RAISE EXCEPTION 'invalid-state:request_%', r.status USING ERRCODE = '55000';
  END IF;
  IF r.version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  IF v_actor = r.requested_by_admin_id OR v_actor = r.target_admin_id THEN
    RAISE EXCEPTION 'four-eyes-violation' USING ERRCODE = '42501';
  END IF;
  IF NOT p_approve THEN
    UPDATE identity.admin_role_change_request
       SET status = 'rejected', decided_by_admin_id = v_actor, decided_at = now(), decision_note = p_note,
           version = version + 1
     WHERE id = r.id;
    PERFORM identity.admin_audit(v_actor, 'admin.role.rejected', 'admin_role_change_request', r.id, 'success', p_note,
      jsonb_build_object('status', 'pending'), jsonb_build_object('status', 'rejected'), p_request_id, p_peer_ip);
    RETURN;
  END IF;
  -- Son admin denetimi ve atama yazımı yarışsız: ilk kurulumla aynı kilit (BUS-02).
  LOCK TABLE identity.admin_role_assignment IN SHARE ROW EXCLUSIVE MODE;
  -- Kilidi beklerken onaylayanın kendi admin rolü (eşzamanlı karşılıklı alma) düşmüş olabilir: kilitten sonra yeniden.
  IF NOT EXISTS (SELECT 1 FROM identity.admin_role_assignment
                  WHERE admin_user_id = v_actor AND role = 'admin' AND revoked_at IS NULL) THEN
    RAISE EXCEPTION 'not-admin' USING ERRCODE = '42501';
  END IF;
  SELECT status INTO v_target_status FROM identity.admin_user WHERE id = r.target_admin_id FOR UPDATE;
  IF r.action = 'grant' AND v_target_status <> 'active' THEN
    RAISE EXCEPTION 'invalid-state:target_disabled' USING ERRCODE = '55000';
  END IF;
  v_before := identity.admin_active_roles(r.target_admin_id);
  IF r.action = 'grant' THEN
    IF r.role = ANY (v_before) THEN
      RAISE EXCEPTION 'invalid-state:role_already_held' USING ERRCODE = '55000';
    END IF;
    INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via, granted_via_request_id)
    VALUES (r.target_admin_id, r.role, 'request', r.id);
  ELSE
    IF NOT r.role = ANY (v_before) THEN
      RAISE EXCEPTION 'invalid-state:role_not_held' USING ERRCODE = '55000';
    END IF;
    IF r.role = 'admin' AND NOT EXISTS (
         SELECT 1 FROM identity.admin_role_assignment a JOIN identity.admin_user u ON u.id = a.admin_user_id
          WHERE a.role = 'admin' AND a.revoked_at IS NULL AND u.status = 'active' AND a.admin_user_id <> r.target_admin_id) THEN
      RAISE EXCEPTION 'last-admin' USING ERRCODE = '55000';
    END IF;
    UPDATE identity.admin_role_assignment SET revoked_at = now(), revoked_via_request_id = r.id
     WHERE admin_user_id = r.target_admin_id AND role = r.role AND revoked_at IS NULL;
  END IF;
  UPDATE identity.admin_role_change_request
     SET status = 'approved', decided_by_admin_id = v_actor, decided_at = now(), decision_note = p_note,
         version = version + 1
   WHERE id = r.id;
  UPDATE identity.admin_user SET version = version + 1 WHERE id = r.target_admin_id;
  v_after := identity.admin_active_roles(r.target_admin_id);
  PERFORM identity.admin_audit(v_actor, CASE r.action WHEN 'grant' THEN 'admin.role.granted' ELSE 'admin.role.revoked' END,
    'admin_user', r.target_admin_id, 'success', coalesce(p_note, r.reason),
    jsonb_build_object('roles', to_jsonb(v_before)), jsonb_build_object('roles', to_jsonb(v_after), 'requestId', r.id),
    p_request_id, p_peer_ip);
END
$$;

CREATE OR REPLACE FUNCTION catalog.admin_verify_license(p_session_id uuid, p_place uuid, p_version integer, p_outcome text, p_type text,
  p_normalized text, p_title_match text, p_queried_at timestamptz, p_evidence uuid, p_notes text,
  p_request_id text, p_peer_ip inet) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['ops_verifier']);
  p catalog.place%ROWTYPE;
  d catalog.place_draft%ROWTYPE;
  c catalog.license%ROWTYPE;
  v_has_current boolean;
  v_same boolean;
  v_becomes_current boolean;
  v_id uuid;
  v_unpublished boolean := false;
BEGIN
  SELECT * INTO p FROM catalog.place WHERE id = p_place FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'place not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM catalog.ensure_place_draft(p_place);
  SELECT * INTO d FROM catalog.place_draft WHERE place_id = p_place FOR UPDATE;
  IF p.category <> 'accommodation' OR d.license IS NULL THEN
    RAISE EXCEPTION 'invalid-state:license_missing' USING ERRCODE = '55000';
  END IF;
  IF p.status = 'archived' THEN
    RAISE EXCEPTION 'invalid-state:place_archived' USING ERRCODE = '55000';
  END IF;
  IF d.license_version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  IF d.license_entered_by_admin_id = v_actor THEN
    RAISE EXCEPTION 'four-eyes-violation' USING ERRCODE = '42501';
  END IF;
  IF d.license ->> 'licenseType' <> p_type OR d.license ->> 'normalized' <> p_normalized THEN
    RAISE EXCEPTION 'precondition:license_mismatch' USING ERRCODE = '22023';
  END IF;
  IF p_outcome = 'verified' AND p_title_match = 'mismatch' THEN
    RAISE EXCEPTION 'precondition:title_mismatch' USING ERRCODE = '22023';
  END IF;
  IF p_queried_at > now() OR p_queried_at < now() - interval '7 days' THEN
    RAISE EXCEPTION 'precondition:queried_at_range' USING ERRCODE = '22023';
  END IF;
  -- Kanıt: bu tesisin temiz `license_evidence` dosyası ve daha önce kullanılmamış (her sorgunun kendi kanıtı).
  PERFORM 1 FROM media.media m WHERE m.id = p_evidence AND m.place_id = p_place AND m.kind = 'license_evidence'
      AND m.state = 'clean' AND m.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'precondition:evidence_not_ready' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM catalog.license WHERE evidence_media_id = p_evidence) THEN
    RAISE EXCEPTION 'precondition:evidence_used' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO c FROM catalog.license WHERE place_id = p_place AND superseded_at IS NULL FOR UPDATE;
  v_has_current := FOUND;
  v_same := v_has_current AND c.license_type = p_type AND c.license_number_normalized = p_normalized;
  v_becomes_current := p_outcome = 'verified' OR v_same OR NOT v_has_current;
  IF v_becomes_current AND v_has_current THEN
    UPDATE catalog.license SET superseded_at = now(), updated_at = now(), version = version + 1 WHERE id = c.id;
  END IF;
  INSERT INTO catalog.license (place_id, license_type, license_number, license_number_normalized, holder_name,
    submitted_by_admin_id, superseded_at)
  VALUES (p_place, p_type, d.license ->> 'licenseNumber', p_normalized, d.license ->> 'holderName',
    d.license_entered_by_admin_id, CASE WHEN v_becomes_current THEN NULL ELSE now() END)
  RETURNING id INTO v_id;
  UPDATE catalog.license SET verification_status = p_outcome, verified_by_admin_id = v_actor, query_performed_at = p_queried_at,
      title_match = p_title_match, evidence_media_id = p_evidence, notes = p_notes,
      verified_at = CASE p_outcome WHEN 'verified' THEN p_queried_at END,
      invalid_reason = CASE p_outcome WHEN 'invalid' THEN coalesce(left(p_notes, 500), 'KTB sorgusu: ' || p_title_match) END,
      updated_at = now()
   WHERE id = v_id;
  IF v_becomes_current AND v_has_current THEN
    UPDATE catalog.license SET superseded_by_id = v_id WHERE id = c.id;
  END IF;
  -- Doğrulama tesisin bilgisini değiştirmez: "son değişiklik" ve onu yapan kişi editörünkinde kalır.
  UPDATE catalog.place_draft SET license_version = license_version + 1 WHERE place_id = p_place;
  IF p_outcome = 'verified' THEN
    UPDATE catalog.freshness_task SET status = 'done', completed_at = now(), completed_by_admin_id = v_actor
     WHERE place_id = p_place AND field = 'license' AND status = 'open';
  ELSIF v_same AND p.status = 'published' THEN
    UPDATE catalog.place SET status = 'suspended', suspended_at = now(), suspension_reason = 'license_invalid',
        updated_by_admin_id = v_actor, updated_at = now(), version = version + 1 WHERE id = p_place;
    PERFORM catalog.stale_pending_revision(p_place);
    v_unpublished := true;
  END IF;
  PERFORM identity.admin_audit(v_actor, 'catalog.license.verify', 'license', v_id, 'success', NULL,
    CASE WHEN v_has_current THEN jsonb_build_object('verificationStatus', c.verification_status) END,
    jsonb_build_object('placeId', p_place, 'verificationStatus', p_outcome, 'titleMatch', p_title_match,
      'evidenceMediaId', p_evidence, 'placeSuspended', v_unpublished), p_request_id, p_peer_ip);
  RETURN jsonb_build_object('id', v_id, 'unpublished', v_unpublished);
END
$$;

CREATE OR REPLACE FUNCTION catalog.trg_place_draft_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF current_user <> 'app_admin' THEN
    RETURN NEW;
  END IF;
  IF NEW.place_id <> OLD.place_id OR NEW.created_at <> OLD.created_at OR NOT NEW.editor_ids @> OLD.editor_ids THEN
    RAISE EXCEPTION 'place draft identity and editors are append-only' USING ERRCODE = '42501';
  END IF;
  IF NEW.document IS DISTINCT FROM OLD.document
     AND (NEW.version <> OLD.version + 1 OR NOT NEW.updated_by_admin_id = ANY (NEW.editor_ids)) THEN
    RAISE EXCEPTION 'place draft change must record its editor and version' USING ERRCODE = '42501';
  END IF;
  IF NEW.license IS DISTINCT FROM OLD.license
     AND (NEW.license_version <> OLD.license_version + 1
          OR NEW.license_entered_by_admin_id IS DISTINCT FROM NEW.updated_by_admin_id) THEN
    RAISE EXCEPTION 'license change must record who entered it' USING ERRCODE = '42501';
  END IF;
  IF NEW.license IS NOT DISTINCT FROM OLD.license
     AND NEW.license_entered_by_admin_id IS DISTINCT FROM OLD.license_entered_by_admin_id THEN
    RAISE EXCEPTION 'license author cannot change without the license' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;

ALTER TABLE catalog.place_draft DROP COLUMN license_editor_ids;

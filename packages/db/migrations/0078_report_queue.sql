-- migrate:up
-- Bildirim kuyruğu, 24 saat süresi ve acil kaldırma (ADM-06; PRD ADM-06 AC1–AC3; A-06; G-38, G-05).
-- Kontroller: AZ-01, AZ-05, BUS-01, BUS-02, BUS-04, BUS-05, LOG-01, LOG-02, DAT-01.
--
-- 1. Her bildirimin karar süresi alındığı andan 24 saattir (EKRAN_VE_DETAY_PLANI §4). Süreyi veritabanı yazar; bildiren kişi ve
--    `app_api` belirleyemez.
-- 2. Panel satırı yalnız görünümden okur: bildirenin kullanıcı ya da üye kimliği yok, yalnız anahtarlı özetin kısa parçası
--    (`rpt_…`; aynı kişinin bildirimlerini yan yana görmek için). Yazma yalnız fonksiyonlarla; fonksiyon aktörü oturumdan çözer.
-- 3. Durum: open → in_progress → resolved | rejected; kapanan bildirim yeniden açılmaz. "İçerik kaldırıldı" kararı, tesis
--    yayındayken verilemez.
-- 4. Toplu kaldırma: en çok 100 tesis, moderatör ya da admin, son 5 dakikada yeniden doğrulanmış oturum. Tesis başına sonuç döner;
--    yeniden çalıştırma aynı sonucu verir. Kaldırma güvenli yöndür, tek kişiyle yapılır; yeniden yayın dört göz ister (0072).
-- 5. Resmî yazıda 12. saatte uyarı, 20. saatte alarm, süre dolunca bir ileti daha. Her uyarı bir kez kaydedilir ve gönderilir.
-- 6. Bildirim kapanınca bildiren kişiye uygulama içi bildirim gider (G-05).

ALTER TABLE catalog.report ADD CONSTRAINT report_resolution_status_ck CHECK (
  resolution IS NULL OR (status = 'resolved') = (resolution IN ('content_removed', 'data_corrected')));
-- Aynı yazı aynı tesis için iki kez kaydedilmez.
CREATE UNIQUE INDEX report_official_uq ON catalog.report (place_id, lower(official_ref)) WHERE source = 'official_notice';

CREATE FUNCTION catalog.set_report_sla() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  NEW.sla_due_at := coalesce(NEW.sla_due_at, NEW.received_at + interval '24 hours');
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION catalog.set_report_sla() FROM PUBLIC;
CREATE TRIGGER report_sla_trg BEFORE INSERT ON catalog.report FOR EACH ROW EXECUTE FUNCTION catalog.set_report_sla();
UPDATE catalog.report SET sla_due_at = received_at + interval '24 hours' WHERE sla_due_at IS NULL;

-- Gönderilen uyarılar: tür başına bir kez.
CREATE TABLE catalog.report_alert (
  report_id  uuid        NOT NULL REFERENCES catalog.report (id) ON DELETE CASCADE,
  kind       text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT report_alert_pk PRIMARY KEY (report_id, kind),
  CONSTRAINT report_alert_kind_ck CHECK (kind IN ('received', 'warning', 'alarm', 'breached'))
);

-- Bu bildirimle yayından kaldırılan tesisler (bir yazıda birden çok tesis olabilir).
CREATE TABLE catalog.report_takedown (
  report_id     uuid        NOT NULL REFERENCES catalog.report (id) ON DELETE CASCADE,
  place_id      uuid        NOT NULL REFERENCES catalog.place (id) ON DELETE CASCADE,
  admin_user_id uuid        NOT NULL REFERENCES identity.admin_user (id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT report_takedown_pk PRIMARY KEY (report_id, place_id)
);
CREATE INDEX report_takedown_place_idx ON catalog.report_takedown (place_id);

-- Sıra: açıklar öncelik ve kalan süreye göre, kapananlar sonda ve yeniden eskiye (`queue_rank`, `queue_order`, `id`).
CREATE VIEW catalog.v_admin_report WITH (security_barrier = true) AS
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

-- Olay, işlemin kendisiyle aynı transaction'da (41 §12.1); yük uygulamadaki olay kaydıyla aynı şekilde.
CREATE FUNCTION catalog.add_report_event(p_report uuid, p_type text, p_payload jsonb, p_request_id text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO platform.outbox (id, aggregate_type, aggregate_id, event_type, event_version, payload, metadata)
  VALUES (uuidv7(), 'report', p_report, p_type, 1, p_payload || jsonb_build_object('reportId', p_report),
          jsonb_strip_nulls(jsonb_build_object('requestId', p_request_id)))
$$;
REVOKE ALL ON FUNCTION catalog.add_report_event(uuid, text, jsonb, text) FROM PUBLIC;

-- Resmî yazı kaydı: p0, süre yazının bize ulaştığı andan 24 saat.
CREATE FUNCTION catalog.admin_create_official_notice(p_session_id uuid, p_id uuid, p_place uuid, p_received_at timestamptz, p_ref text,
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
REVOKE ALL ON FUNCTION catalog.admin_create_official_notice(uuid, uuid, uuid, timestamptz, text, text, uuid, text, inet) FROM PUBLIC;

-- Üstlenme, devir ve karar. Kişi kendi üstlenir ya da üzerindekini devreder; başkasının işini yalnız admin başkasına verir.
CREATE FUNCTION catalog.admin_update_report(p_session_id uuid, p_report uuid, p_version integer, p_status text, p_set_assignee boolean,
  p_assignee uuid, p_resolution text, p_note text, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['moderator', 'admin']);
  v_closing boolean := coalesce(p_status IN ('resolved', 'rejected'), false);
  v_assignee uuid;
  r catalog.report%ROWTYPE;
BEGIN
  SELECT * INTO r FROM catalog.report WHERE id = p_report FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'report not found' USING ERRCODE = 'P0002';
  END IF;
  IF r.version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  IF r.status IN ('resolved', 'rejected') THEN
    RAISE EXCEPTION 'invalid-state:report_closed' USING ERRCODE = '55000';
  END IF;
  IF p_status = 'in_progress' AND r.status = 'in_progress' THEN
    RAISE EXCEPTION 'invalid-state:report_in_progress' USING ERRCODE = '55000';
  END IF;

  v_assignee := CASE WHEN p_set_assignee THEN p_assignee WHEN p_status IS NOT NULL THEN coalesce(r.assigned_admin_id, v_actor) ELSE r.assigned_admin_id END;
  IF p_set_assignee AND v_assignee IS DISTINCT FROM r.assigned_admin_id THEN
    IF v_assignee IS DISTINCT FROM v_actor AND r.assigned_admin_id IS DISTINCT FROM v_actor
       AND NOT ('admin' = ANY (identity.admin_active_roles(v_actor))) THEN
      RAISE EXCEPTION 'not-admin' USING ERRCODE = '42501';
    END IF;
    IF v_assignee IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM identity.admin_user u JOIN identity.admin_role_assignment x ON x.admin_user_id = u.id
          WHERE u.id = v_assignee AND u.status = 'active' AND x.revoked_at IS NULL AND x.role IN ('moderator', 'admin')) THEN
      RAISE EXCEPTION 'precondition:assignee_unknown' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_closing THEN
    IF p_resolution IS NULL OR (p_status = 'resolved') <> (p_resolution IN ('content_removed', 'data_corrected')) THEN
      RAISE EXCEPTION 'precondition:resolution_mismatch' USING ERRCODE = '22023';
    END IF;
    IF p_note IS NULL AND (r.source = 'official_notice' OR p_resolution = 'no_action') THEN
      RAISE EXCEPTION 'precondition:note_required' USING ERRCODE = '22023';
    END IF;
    IF p_resolution = 'content_removed' AND EXISTS (SELECT 1 FROM catalog.place WHERE id = r.place_id AND status = 'published') THEN
      RAISE EXCEPTION 'precondition:place_still_published' USING ERRCODE = '22023';
    END IF;
  ELSIF p_resolution IS NOT NULL OR p_note IS NOT NULL THEN
    RAISE EXCEPTION 'precondition:resolution_open' USING ERRCODE = '22023';
  END IF;

  UPDATE catalog.report SET status = coalesce(p_status, status), assigned_admin_id = v_assignee, updated_at = now(), version = version + 1,
      resolution = CASE WHEN v_closing THEN p_resolution END, resolution_note = CASE WHEN v_closing THEN p_note END,
      resolved_at = CASE WHEN v_closing THEN now() END, resolved_by_admin_id = CASE WHEN v_closing THEN v_actor END
   WHERE id = p_report;
  PERFORM identity.admin_audit(v_actor, CASE WHEN v_closing THEN 'catalog.report.close' WHEN p_status IS NOT NULL THEN 'catalog.report.start' ELSE 'catalog.report.assign' END,
    'report', p_report, 'success', p_note,
    jsonb_build_object('status', r.status, 'assigneeAdminId', r.assigned_admin_id),
    jsonb_strip_nulls(jsonb_build_object('status', coalesce(p_status, r.status), 'assigneeAdminId', v_assignee, 'resolution', p_resolution,
      'placeId', r.place_id)), p_request_id, p_peer_ip);
  IF v_closing THEN
    PERFORM catalog.add_report_event(p_report, 'report.closed', '{}', p_request_id);
  END IF;
END
$$;
REVOKE ALL ON FUNCTION catalog.admin_update_report(uuid, uuid, integer, text, boolean, uuid, text, text, text, inet) FROM PUBLIC;

-- Toplu acil kaldırma. Dönen dizi istekteki sıradadır: [{placeId, outcome}]. Olayı (`place.unpublished`) aynı transaction'da uygulama
-- yazar. Tesisler kimlik sırasıyla kilitlenir: iki toplu işlem birbirini beklemede bırakmaz (BUS-02).
CREATE FUNCTION catalog.admin_bulk_takedown(p_session_id uuid, p_places uuid[], p_reason text, p_note text, p_report uuid,
  p_request_id text, p_peer_ip inet) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['moderator', 'admin']);
  v_place uuid;
  v_status text;
  v_out jsonb := '{}';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM identity.admin_session s WHERE s.id = p_session_id AND s.last_reauth_at >= now() - interval '5 minutes') THEN
    RAISE EXCEPTION 'reauth-required' USING ERRCODE = '42501';
  END IF;
  IF cardinality(p_places) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'precondition:place_count' USING ERRCODE = '22023';
  END IF;
  IF p_report IS NOT NULL THEN
    SELECT status INTO v_status FROM catalog.report WHERE id = p_report FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'precondition:report_missing' USING ERRCODE = '22023';
    END IF;
    IF v_status IN ('resolved', 'rejected') THEN
      RAISE EXCEPTION 'invalid-state:report_closed' USING ERRCODE = '55000';
    END IF;
  END IF;
  FOR v_place IN SELECT DISTINCT x FROM unnest(p_places) x ORDER BY x LOOP
    SELECT status INTO v_status FROM catalog.place WHERE id = v_place FOR UPDATE;
    IF NOT FOUND THEN
      v_out := v_out || jsonb_build_object(v_place::text, 'not_found');
    ELSIF v_status <> 'published' THEN
      v_out := v_out || jsonb_build_object(v_place::text, CASE v_status WHEN 'suspended' THEN 'already_suspended' ELSE 'not_published' END);
    ELSE
      PERFORM catalog.ensure_place_draft(v_place);
      UPDATE catalog.place SET status = 'suspended', suspended_at = now(), suspension_reason = p_reason,
          updated_by_admin_id = v_actor, updated_at = now(), version = version + 1 WHERE id = v_place;
      PERFORM catalog.stale_pending_revision(v_place);
      IF p_report IS NOT NULL THEN
        INSERT INTO catalog.report_takedown (report_id, place_id, admin_user_id) VALUES (p_report, v_place, v_actor) ON CONFLICT DO NOTHING;
      END IF;
      PERFORM identity.admin_audit(v_actor, 'catalog.place.suspend', 'place', v_place, 'success', p_note, jsonb_build_object('status', v_status),
        jsonb_strip_nulls(jsonb_build_object('status', 'suspended', 'suspensionReason', p_reason, 'reportId', p_report,
          'bulk', cardinality(p_places))), p_request_id, p_peer_ip);
      v_out := v_out || jsonb_build_object(v_place::text, 'suspended');
    END IF;
  END LOOP;
  RETURN (SELECT jsonb_agg(jsonb_build_object('placeId', x.id, 'outcome', v_out ->> x.id::text) ORDER BY x.n) FROM unnest(p_places) WITH ORDINALITY x(id, n));
END
$$;
REVOKE ALL ON FUNCTION catalog.admin_bulk_takedown(uuid, uuid[], text, text, uuid, text, inet) FROM PUBLIC;

-- Tek tesis kaldırma: 0072 ile aynı; bildirimle yapıldıysa bağı da kaydeder.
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

-- Uyarı süpürmesi (worker). `p_report` doluysa yeni gelen yüksek öncelikli bildirimin ilk haberi; boşsa resmî yazıların süresi.
-- Kayıt ve gönderim satırı aynı transaction'da: her uyarı bir kez. Birden çok eşik geçilmişse yalnız en ilerisi gönderilir.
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

-- Gönderimden hemen önce: bildirim hâlâ açık mı (BUS-05).
CREATE FUNCTION catalog.report_is_open(p_report uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM catalog.report WHERE id = p_report AND status IN ('open', 'in_progress'))
$$;
REVOKE ALL ON FUNCTION catalog.report_is_open(uuid) FROM PUBLIC;

-- Uyarıların alıcıları: kuyrukta karar verebilen etkin kişiler. Gönderimden hemen önce yeniden sorulur (AZ-05, BUS-05).
CREATE FUNCTION identity.admin_report_recipients() RETURNS TABLE (admin_user_id uuid, email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT u.id, u.email FROM identity.admin_user u
   WHERE u.status = 'active'
     AND EXISTS (SELECT 1 FROM identity.admin_role_assignment a
                  WHERE a.admin_user_id = u.id AND a.revoked_at IS NULL AND a.role IN ('moderator', 'admin'))
   ORDER BY u.id
$$;
REVOKE ALL ON FUNCTION identity.admin_report_recipients() FROM PUBLIC;

-- Kapanan bildirimin sahibi (G-05): kayıtlı kullanıcı ya da plandan ayrılmamış misafir. Misafir sonradan hesap açtıysa hesabına.
CREATE FUNCTION catalog.notice_report(p_report uuid) RETURNS TABLE (member_id uuid, user_id uuid, trip_id uuid, place_name text, resolution text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT m.id, coalesce(r.reporter_user_id, m.user_id), CASE WHEN r.reporter_user_id IS NULL AND m.user_id IS NULL THEN m.trip_id END, p.name, r.resolution
    FROM catalog.report r
    JOIN catalog.place p ON p.id = r.place_id
    LEFT JOIN trips.trip_member m ON m.id = r.reporter_member_id AND m.removed_at IS NULL
   WHERE r.id = p_report AND r.resolution IS NOT NULL AND coalesce(r.reporter_user_id, m.id) IS NOT NULL
$$;
REVOKE ALL ON FUNCTION catalog.notice_report(uuid) FROM PUBLIC;

ALTER TABLE notifications.notification DROP CONSTRAINT notification_type_ck;
ALTER TABLE notifications.notification ADD CONSTRAINT notification_type_ck CHECK (type IN (
  'member_joined', 'poll_opened', 'poll_closing_soon', 'poll_closed', 'decision_locked', 'decision_reopened',
  'rsvp_confirmation_requested', 'place_unpublished', 'place_relisted', 'expense_added', 'expense_updated',
  'expense_deleted', 'transfer_marked_sent', 'transfer_confirmed', 'transfer_disputed', 'transfer_cancelled',
  'weather_alert', 'trip_reminder', 'member_removed', 'member_merge_requested', 'trip_deleted', 'report_reviewed'));

-- migrate:down
DELETE FROM notifications.notification WHERE type = 'report_reviewed';
ALTER TABLE notifications.notification DROP CONSTRAINT notification_type_ck;
ALTER TABLE notifications.notification ADD CONSTRAINT notification_type_ck CHECK (type IN (
  'member_joined', 'poll_opened', 'poll_closing_soon', 'poll_closed', 'decision_locked', 'decision_reopened',
  'rsvp_confirmation_requested', 'place_unpublished', 'place_relisted', 'expense_added', 'expense_updated',
  'expense_deleted', 'transfer_marked_sent', 'transfer_confirmed', 'transfer_disputed', 'transfer_cancelled',
  'weather_alert', 'trip_reminder', 'member_removed', 'member_merge_requested', 'trip_deleted'));
DELETE FROM platform.outbox WHERE event_type IN ('report.official_received', 'report.closed');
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
DROP FUNCTION catalog.notice_report(uuid);
DROP FUNCTION identity.admin_report_recipients();
DROP FUNCTION catalog.report_is_open(uuid);
DROP FUNCTION catalog.claim_report_alerts(uuid);
DROP FUNCTION catalog.admin_bulk_takedown(uuid, uuid[], text, text, uuid, text, inet);
DROP FUNCTION catalog.admin_update_report(uuid, uuid, integer, text, boolean, uuid, text, text, text, inet);
DROP FUNCTION catalog.admin_create_official_notice(uuid, uuid, uuid, timestamptz, text, text, uuid, text, inet);
DROP FUNCTION catalog.add_report_event(uuid, text, jsonb, text);
DROP VIEW catalog.v_admin_report;
DROP TABLE catalog.report_takedown;
DROP TABLE catalog.report_alert;
DROP TRIGGER report_sla_trg ON catalog.report;
DROP FUNCTION catalog.set_report_sla();
UPDATE catalog.report SET sla_due_at = NULL WHERE source <> 'official_notice';
DROP INDEX catalog.report_official_uq;
ALTER TABLE catalog.report DROP CONSTRAINT report_resolution_status_ck;

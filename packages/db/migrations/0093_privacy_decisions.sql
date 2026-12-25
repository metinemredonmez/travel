-- 0093 — KVKK kararları (G-60, G-113, G-118, G-120; docs/57, 41 §15.1). Kontroller: AZ-01, AZ-05, BUS-02, DAT-01, DAT-02, EXC-01, LOG-01.
--
-- 1. `legal.controller` ayarı: veri sorumlusunun kimliği ve başvuru adresleri. Boş başlar; sahibi panelden girer (A-10), yasal
--    sayfalar oradan okur. Depoda ve koddaki varsayılanda kişi ya da şirket bilgisi yoktur.
-- 2. Destek ekibi bir hesabın e-posta adresini açınca kişinin uygulama içi bildirim kutusuna haber düşer (`support_access`), aynı
--    transaction'da: bildirim yazılamazsa adres de açılmaz.
-- 3. `media.admin_erase_document`: yanlış yüklenen kanıt ya da izin belgesinin dosyası silinir. Yalnız yönetici, yeniden doğrulama ve
--    gerekçeyle. Geçerli bir belgenin, sonuçlanmamış resmî yazının ya da kullanılan bir fotoğrafın dayanağı silinmez. Satır (tür, boyut,
--    özet, yükleyen, tarihler) ve denetim kaydı kalır; dosyayı `media-sweep` işi depodan kaldırır.
-- 4. Yedi yeni saklama adımı:
--    - `report_personal`: kişilerden gelen bildirim sonuçlandıktan 12 ay sonra açıklaması, sonuç notu ve bildirenin kimliği silinir; hız
--      sayacının anahtarlı özeti 30 günde silinir. Tür, tesis, tarih ve sonuç kalır. Resmî yazıda metinler 10 yıl sonra silinir.
--    - `consent_record`: yerine yeni karar geçen kayıt o karardan, hesabı ya da başvurusu silinmiş kişinin kaydı silinmeden 3 yıl sonra
--      silinir. Kişi kayıtlı olduğu sürece son kararı durur (Ticari İletişim Yönetmeliği md. 13/2: üç yıl).
--    - `waitlist_stale`: 24 aydır davet bekleyen bekleme listesi kaydı silinir.
--    - `place_contact`: 12 aydır arşivde olan tesisin telefon, e-posta ve sosyal hesap kanalları, onlardan üretilen bağlantılarla silinir
--      (41 §15.1'de yazılıydı, hiç çalışmıyordu). Dört göz kaydı (`catalog.revision`) yayının kanıtıdır; ona dokunulmaz.
--    - `deletion_record`, `retention_record`: sonuçlanmış silme talebi ve silme işi kaydı 3 yıl sonra silinir (Silme Yönetmeliği md. 7/3).
--    - `evidence_file`: 24 aydır hiçbir geçerli kayda dayanak olmayan kanıt ve izin belgesinin dosyası silinir.
-- 5. Eski planlar (41 §15.1): belgede yazan ama hiçbir işin uygulamadığı süre. Biten ya da iptal edilen plan 24 ay sonra, karara varmamış
--    plan son işlemden 24 ay sonra silinir. `trips.schedule_idle_purges` silmeden 30 gün önce zamanı yazar ve üyelere haber verilecek
--    satırları döner; bu sürede plana dokunulursa zaman geri alınır.
-- Alma: ayar satırı, denetim ve iki fonksiyon değişir; mevcut veri değişmez. İlk saklama çalışması süresi dolanları siler.
-- Geri alma: silinen metinler ve planlar geri gelmez; `support_access` bildirimleri silinir.

-- migrate:up
-- ---- 1. Veri sorumlusu ----
INSERT INTO platform.setting (key, value, description, reason) VALUES
  ('legal.controller',
   '{"name": null, "address": null, "email": null, "kep": null, "phone": null, "mersis": null, "hosting": null}',
   'Veri sorumlusunun adı, adresi, KVKK başvuru yolları ve sunucu sağlayıcısı. Aydınlatma metninde ve iletişim sayfasında görünür.',
   'Başlangıç değeri: boş. Bilgiler sahibinden gelecek.');
INSERT INTO platform.config_version (kind, key, version, value, reason, changed_by_admin_id, changed_at)
SELECT 'setting', key, version, value, reason, updated_by_admin_id, updated_at FROM platform.setting WHERE key = 'legal.controller';

-- ---- 2. Destek erişiminin kişiye bildirilmesi ----
ALTER TABLE notifications.notification DROP CONSTRAINT notification_type_ck;
ALTER TABLE notifications.notification ADD CONSTRAINT notification_type_ck CHECK (type IN (
  'member_joined', 'poll_opened', 'poll_closing_soon', 'poll_closed', 'decision_locked', 'decision_reopened', 'rsvp_confirmation_requested',
  'place_unpublished', 'place_relisted', 'expense_added', 'expense_updated', 'expense_deleted', 'transfer_marked_sent', 'transfer_confirmed',
  'transfer_disputed', 'transfer_cancelled', 'weather_alert', 'trip_reminder', 'member_removed', 'member_merge_requested', 'trip_deleted',
  'report_reviewed', 'booking_deadline', 'nature_alert', 'support_access'));

CREATE OR REPLACE FUNCTION identity.admin_support_unmask(p_session_id uuid, p_user uuid, p_reason text, p_ticket text, p_request_id text, p_peer_ip inet)
RETURNS TABLE (email text, audit_log_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_reauthenticated(p_session_id, ARRAY['admin']);
  v_email text;
  v_audit uuid := uuidv7();
BEGIN
  SELECT u.email_normalized INTO v_email FROM identity.app_user u WHERE u.id = p_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO platform.audit_log (id, actor_kind, actor_id, actor_roles, action, object_type, object_id, outcome, reason, after, request_id,
                                  peer_ip, declared_ip)
  VALUES (v_audit, 'admin', v_actor, identity.admin_active_roles(v_actor), 'identity.user.support_unmask', 'user', p_user, 'success',
          left(platform.scrub_reason(p_reason), 500), jsonb_build_object('fields', jsonb_build_array('email'), 'ticketRef', platform.scrub_reason(p_ticket)),
          left(p_request_id, 64), p_peer_ip, nullif(current_setting('travel.declared_ip', true), '')::inet);
  -- Kişi kimin baktığını değil, bakıldığını öğrenir: yöneticinin adı ve talep numarası bildirimde yoktur.
  INSERT INTO notifications.notification (recipient_user_id, type, title, body, dedupe_key)
  VALUES (p_user, 'support_access', 'Destek ekibi e-posta adresini açtı',
          'Bir destek talebi için e-posta adresin destek ekibine göründü. Böyle bir talebin yoksa aydınlatma metnindeki adrese yaz.',
          'support-access-' || v_audit);
  RETURN QUERY SELECT v_email, v_audit;
END
$$;

-- ---- 3. Kanıt ve izin belgesinin silinmesi ----
-- Dosyaya bugün dayanan kayıt var mı. Geçerliliği biten (yerine yenisi geçen) belge ve sonuçlanmış resmî yazı dayanak sayılmaz.
CREATE FUNCTION media.document_in_use(p_media uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM catalog.license l WHERE l.evidence_media_id = p_media AND l.superseded_at IS NULL)
      OR EXISTS (SELECT 1 FROM catalog.report r WHERE r.official_evidence_media_id = p_media AND r.resolved_at IS NULL)
      OR EXISTS (SELECT 1 FROM media.media m WHERE m.rights_document_media_id = p_media AND m.deleted_at IS NULL AND m.state <> 'rejected')
$$;
REVOKE ALL ON FUNCTION media.document_in_use(uuid) FROM PUBLIC;

CREATE FUNCTION media.admin_erase_document(p_session_id uuid, p_media uuid, p_version integer, p_reason text, p_request_id text, p_peer_ip inet)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_reauthenticated(p_session_id, ARRAY['admin']);
  m media.media%ROWTYPE;
BEGIN
  SELECT * INTO m FROM media.media x WHERE x.id = p_media FOR UPDATE;
  IF NOT FOUND OR m.deleted_at IS NOT NULL OR m.kind = 'place_photo' THEN
    RAISE EXCEPTION 'document not found' USING ERRCODE = 'P0002';
  END IF;
  IF m.version <> p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  IF media.document_in_use(p_media) THEN
    RAISE EXCEPTION 'invalid-state:document_in_use' USING ERRCODE = '55000';
  END IF;
  UPDATE media.media x SET deleted_at = now(), updated_at = now(), version = x.version + 1 WHERE x.id = p_media;
  INSERT INTO platform.audit_log (id, actor_kind, actor_id, actor_roles, action, object_type, object_id, outcome, reason, after, request_id,
                                  peer_ip, declared_ip)
  VALUES (uuidv7(), 'admin', v_actor, identity.admin_active_roles(v_actor), 'media.evidence.erase', 'media', p_media, 'success',
          left(platform.scrub_reason(p_reason), 500),
          jsonb_strip_nulls(jsonb_build_object('kind', m.kind, 'placeId', m.place_id, 'sizeBytes', m.size_bytes, 'sha256', encode(m.sha256, 'hex'))),
          left(p_request_id, 64), p_peer_ip, nullif(current_setting('travel.declared_ip', true), '')::inet);
END
$$;
REVOKE ALL ON FUNCTION media.admin_erase_document(uuid, uuid, integer, text, text, inet) FROM PUBLIC;

-- ---- 4. Saklama ----
-- Rıza kaydı ekle-yalnız kalır: silmeye yalnız aşağıdaki saklama adımı izin verir. Uygulama rollerinin DELETE yetkisi yoktur.
CREATE OR REPLACE FUNCTION identity.consent_record_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('travel.consent_retention', true) = 'on' AND OLD.created_at < now() - interval '3 years' THEN
    RETURN OLD;
  END IF;
  IF TG_OP <> 'UPDATE'
     OR (NEW.id, NEW.subject_type, NEW.subject_id, NEW.purpose, NEW.action, NEW.document_code, NEW.document_version,
         NEW.channel, NEW.created_at, NEW.decision_seq, NEW.decided_at, NEW.source_ref)
        IS DISTINCT FROM
        (OLD.id, OLD.subject_type, OLD.subject_id, OLD.purpose, OLD.action, OLD.document_code, OLD.document_version,
         OLD.channel, OLD.created_at, OLD.decision_seq, OLD.decided_at, OLD.source_ref) THEN
    RAISE EXCEPTION 'identity.% ekle-yalnızdır; % reddedildi', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.purpose <> 'marketing_email'
     OR OLD.iys_status NOT IN ('pending', 'failed')
     OR NEW.iys_status NOT IN ('synced', 'failed', 'not_applicable')
     OR (NEW.iys_status = 'synced') <> (NEW.iys_synced_at IS NOT NULL)
     OR (OLD.iys_synced_at IS NOT NULL) THEN
    RAISE EXCEPTION 'identity.consent_record: İYS durumu yalnız ileri gider' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;

CREATE INDEX report_personal_idx ON catalog.report (received_at)
  WHERE reporter_rate_key IS NOT NULL OR description IS NOT NULL OR resolution_note IS NOT NULL OR reporter_user_id IS NOT NULL OR reporter_member_id IS NOT NULL;

ALTER FUNCTION platform.retention_step(text, integer) RENAME TO retention_step_0083;
REVOKE ALL ON FUNCTION platform.retention_step_0083(text, integer) FROM PUBLIC, app_worker;
CREATE FUNCTION platform.retention_step(p_step text, p_batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET lock_timeout = '5s' AS $$
DECLARE
  n integer;
  v_ids uuid[];
BEGIN
  IF p_step IS NULL OR p_step NOT IN ('report_personal', 'consent_record', 'evidence_file', 'waitlist_stale',
                                          'place_contact', 'deletion_record', 'retention_record') THEN
    RETURN platform.retention_step_0083(p_step, p_batch);
  END IF;
  IF p_batch IS NULL OR p_batch < 1 OR p_batch > 5000 THEN
    RAISE EXCEPTION 'batch must be between 1 and 5000' USING ERRCODE = '22023';
  END IF;

  IF p_step = 'report_personal' THEN
    UPDATE catalog.report r
       SET reporter_rate_key = CASE WHEN r.received_at < now() - interval '30 days' THEN NULL ELSE r.reporter_rate_key END,
           description = CASE WHEN d.done THEN NULL ELSE r.description END,
           resolution_note = CASE WHEN d.done THEN NULL ELSE r.resolution_note END,
           reporter_user_id = CASE WHEN d.done THEN NULL ELSE r.reporter_user_id END,
           reporter_member_id = CASE WHEN d.done THEN NULL ELSE r.reporter_member_id END
      FROM (SELECT x.id, x.resolved_at IS NOT NULL
                         AND x.resolved_at < now() - CASE WHEN x.source = 'official_notice' THEN interval '10 years' ELSE interval '12 months' END AS done
              FROM catalog.report x
             WHERE (x.reporter_rate_key IS NOT NULL AND x.received_at < now() - interval '30 days')
                OR (x.resolved_at < now() - CASE WHEN x.source = 'official_notice' THEN interval '10 years' ELSE interval '12 months' END
                    AND (x.description IS NOT NULL OR x.resolution_note IS NOT NULL OR x.reporter_user_id IS NOT NULL OR x.reporter_member_id IS NOT NULL))
             ORDER BY x.received_at LIMIT p_batch FOR UPDATE SKIP LOCKED) d
     WHERE r.id = d.id;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
  END IF;

  IF p_step = 'waitlist_stale' THEN
    DELETE FROM identity.waitlist_entry w
     USING (SELECT x.id FROM identity.waitlist_entry x
             WHERE x.status = 'waiting' AND x.created_at < now() - interval '24 months'
             ORDER BY x.created_at LIMIT p_batch FOR UPDATE SKIP LOCKED) d
     WHERE w.id = d.id;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
  END IF;

  IF p_step = 'place_contact' THEN
    DELETE FROM catalog.contact_channel c
     USING (SELECT x.id FROM catalog.contact_channel x JOIN catalog.place p ON p.id = x.place_id
             WHERE p.status = 'archived' AND p.archived_at < now() - interval '12 months'
             ORDER BY p.archived_at LIMIT p_batch FOR UPDATE OF x SKIP LOCKED) d
     WHERE c.id = d.id;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
  END IF;

  IF p_step = 'deletion_record' THEN
    DELETE FROM identity.deletion_request q
     USING (SELECT x.id FROM identity.deletion_request x
             WHERE coalesce(x.purged_at, x.cancelled_at) < now() - interval '3 years'
             ORDER BY x.requested_at LIMIT p_batch FOR UPDATE SKIP LOCKED) d
     WHERE q.id = d.id;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
  END IF;

  IF p_step = 'retention_record' THEN
    DELETE FROM platform.retention_run r
     USING (SELECT x.id FROM platform.retention_run x
             WHERE x.finished_at < now() - interval '3 years' LIMIT p_batch FOR UPDATE SKIP LOCKED) d
     WHERE r.id = d.id;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
  END IF;

  IF p_step = 'evidence_file' THEN
    SELECT array_agg(d.id) INTO v_ids FROM (
      SELECT x.id FROM media.media x
       WHERE x.kind <> 'place_photo' AND x.state = 'clean' AND x.deleted_at IS NULL AND x.created_at < now() - interval '24 months'
         AND NOT media.document_in_use(x.id)
         AND NOT EXISTS (SELECT 1 FROM catalog.license l WHERE l.evidence_media_id = x.id AND l.superseded_at > now() - interval '24 months')
         AND NOT EXISTS (SELECT 1 FROM catalog.report r WHERE r.official_evidence_media_id = x.id AND r.resolved_at > now() - interval '10 years')
         AND NOT EXISTS (SELECT 1 FROM media.media p WHERE p.rights_document_media_id = x.id AND p.deleted_at > now() - interval '24 months')
       ORDER BY x.created_at LIMIT p_batch FOR UPDATE SKIP LOCKED) d;
    -- Satır kilitlendikten sonra yeniden sorulur: aynı anda onaylanan belge bu dosyaya bağlanmış olabilir.
    UPDATE media.media m SET deleted_at = now(), updated_at = now(), version = m.version + 1
     WHERE m.id = ANY (v_ids) AND NOT media.document_in_use(m.id);
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
  END IF;

  -- consent_record. Kayıtlı kişinin son kararı hiç silinmez. Silinmiş hesabın tarihi silme talebindedir; tarihi bilinmeyen (misafir, bekleme
  -- listesi) kişide kaydın kendi tarihi, tanıtım izninde iki yıl payla kullanılır: iznin geçerliliği silinene kadar sürmüştür.
  SELECT array_agg(x.id) INTO v_ids FROM (
    SELECT c.id FROM identity.consent_record c
     WHERE c.created_at < now() - interval '3 years'
       AND (EXISTS (SELECT 1 FROM identity.consent_record o
                     WHERE o.subject_type = c.subject_type AND o.subject_id = c.subject_id AND o.purpose = c.purpose
                       AND o.decision_seq > c.decision_seq AND o.created_at < now() - interval '3 years')
            OR (c.subject_type = 'user' AND NOT EXISTS (SELECT 1 FROM identity.app_user u WHERE u.id = c.subject_id)
                AND NOT EXISTS (SELECT 1 FROM identity.deletion_request q
                                 WHERE q.subject_type = 'user' AND q.subject_id = c.subject_id AND q.purged_at >= now() - interval '3 years'))
            OR (c.subject_type = 'guest_member' AND NOT EXISTS (SELECT 1 FROM trips.trip_member t WHERE t.id = c.subject_id))
            OR (c.subject_type = 'waitlist' AND NOT EXISTS (SELECT 1 FROM identity.waitlist_entry w WHERE w.id = c.subject_id)
                AND (c.purpose <> 'marketing_email' OR c.created_at < now() - interval '5 years')))
     ORDER BY c.decision_seq LIMIT p_batch FOR UPDATE OF c SKIP LOCKED) x;
  IF v_ids IS NULL THEN
    RETURN 0;
  END IF;
  DELETE FROM identity.iys_case i WHERE i.consent_id = ANY (v_ids);
  PERFORM set_config('travel.consent_retention', 'on', true);
  DELETE FROM identity.consent_record c WHERE c.id = ANY (v_ids);
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('travel.consent_retention', '', true);
  RETURN n;
END
$$;
REVOKE ALL ON FUNCTION platform.retention_step(text, integer) FROM PUBLIC;
CREATE OR REPLACE FUNCTION platform.retention_steps() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY[
    'otp_challenge', 'oidc_attempt', 'device_link_code', 'ledger_export', 'session', 'refresh_token_family',
    'data_export_request', 'waitlist_invited', 'notification', 'email_outbox_address', 'email_outbox_row',
    'idempotency_key', 'outbox', 'processed_event', 'travel_time_cache', 'ai_budget_counter',
    'outbound_click_anonymize', 'partitions', 'marketing_unsubscribe_token',
    'admin_oidc_attempt', 'admin_session', 'job_run', 'admin_password_attempt',
    'admin_password_reset', 'admin_registration', 'admin_phone_challenge', 'sms_outbox', 'admin_social_attempt', 'waitlist_removed', 'support_deletion', 'settlement_link',
    'report_personal', 'consent_record', 'evidence_file', 'waitlist_stale',
    'place_contact', 'deletion_record', 'retention_record']::text[]
$$;

-- ---- 5. Eski planlar ----
ALTER TABLE trips.scheduled_notice DROP CONSTRAINT scheduled_notice_kind_ck;
ALTER TABLE trips.scheduled_notice ADD CONSTRAINT scheduled_notice_kind_ck
  CHECK (kind IN ('poll_closing', 'weather', 'dates_passed', 'booking', 'nature', 'purge'));

-- Planın süresi ne zamandan sayılır. Kararı verilmiş plan sayılmaz: bitiş gününden sonra kendiliğinden tamamlanır.
CREATE FUNCTION trips.idle_since(p_trip uuid) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
           WHEN t.status IN ('completed', 'archived', 'cancelled') THEN coalesce(t.completed_at, t.cancelled_at, t.archived_at, t.updated_at)
           WHEN t.status IN ('draft', 'planning') THEN greatest(
             t.updated_at,
             (SELECT max(greatest(m.updated_at, m.joined_at, m.rsvp_updated_at)) FROM trips.trip_member m WHERE m.trip_id = t.id),
             (SELECT max(k.updated_at) FROM trips.member_constraint k WHERE k.trip_id = t.id),
             (SELECT max(p.updated_at) FROM trips.poll p WHERE p.trip_id = t.id),
             (SELECT max(o.created_at) FROM trips.poll_option o WHERE o.trip_id = t.id),
             (SELECT max(v.updated_at) FROM trips.vote v WHERE v.trip_id = t.id),
             (SELECT max(i.updated_at) FROM trips.itinerary_item i WHERE i.trip_id = t.id),
             (SELECT max(c.updated_at) FROM trips.checklist_item c WHERE c.trip_id = t.id),
             (SELECT max(e.updated_at) FROM ledger.expense e WHERE e.trip_id = t.id),
             (SELECT max(x.updated_at) FROM ledger.transfer x WHERE x.trip_id = t.id))
         END
    FROM trips.trip t WHERE t.id = p_trip
$$;
REVOKE ALL ON FUNCTION trips.idle_since(uuid) FROM PUBLIC;

CREATE FUNCTION trips.schedule_idle_purges(p_batch integer)
RETURNS TABLE (trip_id uuid, purge_on date)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_batch integer := least(greatest(coalesce(p_batch, 1), 1), 1000);
  v_at timestamptz := now() + interval '30 days';
BEGIN
  -- Haberden sonra yeniden kullanılan plan silinmez.
  WITH back AS (
    DELETE FROM trips.scheduled_notice s USING trips.trip t
     WHERE s.kind = 'purge' AND t.id = s.trip_id AND t.deleted_at IS NULL
       AND coalesce(trips.idle_since(t.id) > s.created_at, true)
    RETURNING s.trip_id
  )
  UPDATE trips.trip t SET purge_after = NULL FROM back
   WHERE t.id = back.trip_id AND t.deleted_at IS NULL
     AND EXISTS (SELECT 1 FROM trips.trip_member o WHERE o.trip_id = t.id AND o.role = 'organizer' AND o.removed_at IS NULL);

  RETURN QUERY
    WITH due AS (
      SELECT t.id FROM trips.trip t
       WHERE t.deleted_at IS NULL AND t.purge_after IS NULL
         AND t.created_at <= now() - interval '23 months'
         AND trips.idle_since(t.id) <= now() - interval '23 months'
       ORDER BY t.created_at, t.id
       LIMIT v_batch
       FOR UPDATE SKIP LOCKED
    ), done AS (
      UPDATE trips.trip t SET purge_after = v_at FROM due WHERE t.id = due.id RETURNING t.id
    ), marked AS (
      INSERT INTO trips.scheduled_notice (trip_id, kind, ref) SELECT done.id, 'purge', 'idle' FROM done
      ON CONFLICT ON CONSTRAINT scheduled_notice_pk DO UPDATE SET created_at = now()
      RETURNING scheduled_notice.trip_id
    )
    SELECT marked.trip_id, (v_at AT TIME ZONE 'Europe/Istanbul')::date FROM marked;
END
$$;
REVOKE ALL ON FUNCTION trips.schedule_idle_purges(integer) FROM PUBLIC;

-- Silme işi: eski planı da kapsar.
CREATE OR REPLACE FUNCTION trips.purge_due_trips(p_batch integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $$
DECLARE
  v_trip record;
  v_members uuid[];
  v_count integer := 0;
BEGIN
  DELETE FROM trips.deleted_trip_recipient r WHERE r.created_at < now() - interval '30 days';
  FOR v_trip IN
    SELECT t.id, t.purge_after FROM trips.trip t
     WHERE t.purge_after IS NOT NULL AND t.purge_after <= now()
       AND (t.deleted_at IS NOT NULL
            OR NOT EXISTS (SELECT 1 FROM trips.trip_member o
                            WHERE o.trip_id = t.id AND o.role = 'organizer' AND o.removed_at IS NULL)
            -- Eski plan (0093): haber verilmiş ve o günden beri kullanılmamış.
            OR EXISTS (SELECT 1 FROM trips.scheduled_notice s
                        WHERE s.trip_id = t.id AND s.kind = 'purge' AND trips.idle_since(t.id) <= s.created_at))
     ORDER BY t.purge_after, t.id
     LIMIT least(greatest(coalesce(p_batch, 1), 1), 100)
     FOR UPDATE SKIP LOCKED
  LOOP
    SELECT coalesce(array_agg(m.id), '{}') INTO v_members FROM trips.trip_member m WHERE m.trip_id = v_trip.id;
    -- ledger: plan silinmeden önce (FK RESTRICT). Paylar ve değişiklik kayıtları harcamayla CASCADE.
    DELETE FROM ledger.transfer x WHERE x.trip_id = v_trip.id;
    DELETE FROM ledger.expense e WHERE e.trip_id = v_trip.id;
    -- Planın misafir verisi (NFR-10): oturumlar (cihaz kodları CASCADE), giriş kodları, idempotency yanıtları.
    DELETE FROM identity.device_link_code d WHERE d.trip_id = v_trip.id;
    DELETE FROM identity.session s WHERE s.guest_trip_id = v_trip.id;
    DELETE FROM identity.otp_challenge o WHERE o.trip_member_id = ANY (v_members);
    DELETE FROM platform.idempotency_key k WHERE k.actor_kind = 'guest' AND k.actor_id = ANY (v_members);
    DELETE FROM notifications.notification n WHERE n.trip_id = v_trip.id OR n.recipient_member_id = ANY (v_members);
    DELETE FROM radar.radar_search s WHERE s.trip_id = v_trip.id;
    UPDATE catalog.report r SET reporter_member_id = NULL WHERE r.reporter_member_id = ANY (v_members);
    DELETE FROM trips.trip t WHERE t.id = v_trip.id;
    UPDATE identity.deletion_request r SET status = 'purged', purged_at = now(),
           steps = jsonb_build_object('ledger', now(), 'identity', now(), 'notifications', now(), 'radar', now(),
                                      'catalog', now(), 'trips', now())
     WHERE r.subject_type = 'trip' AND r.subject_id = v_trip.id AND r.status = 'scheduled';
    IF NOT FOUND THEN
      INSERT INTO identity.deletion_request (subject_type, subject_id, status, requested_at, effective_at, purged_at, steps)
      VALUES ('trip', v_trip.id, 'purged', least(v_trip.purge_after, now()), v_trip.purge_after, now(),
              jsonb_build_object('trips', now()));
    END IF;
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END
$$;

-- migrate:down
CREATE OR REPLACE FUNCTION trips.purge_due_trips(p_batch integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $$
DECLARE
  v_trip record;
  v_members uuid[];
  v_count integer := 0;
BEGIN
  DELETE FROM trips.deleted_trip_recipient r WHERE r.created_at < now() - interval '30 days';
  FOR v_trip IN
    SELECT t.id, t.purge_after FROM trips.trip t
     WHERE t.purge_after IS NOT NULL AND t.purge_after <= now()
       AND (t.deleted_at IS NOT NULL
            OR NOT EXISTS (SELECT 1 FROM trips.trip_member o
                            WHERE o.trip_id = t.id AND o.role = 'organizer' AND o.removed_at IS NULL))
     ORDER BY t.purge_after, t.id
     LIMIT least(greatest(coalesce(p_batch, 1), 1), 100)
     FOR UPDATE SKIP LOCKED
  LOOP
    SELECT coalesce(array_agg(m.id), '{}') INTO v_members FROM trips.trip_member m WHERE m.trip_id = v_trip.id;
    -- ledger: plan silinmeden önce (FK RESTRICT). Paylar ve değişiklik kayıtları harcamayla CASCADE.
    DELETE FROM ledger.transfer x WHERE x.trip_id = v_trip.id;
    DELETE FROM ledger.expense e WHERE e.trip_id = v_trip.id;
    -- Planın misafir verisi (NFR-10): oturumlar (cihaz kodları CASCADE), giriş kodları, idempotency yanıtları.
    DELETE FROM identity.device_link_code d WHERE d.trip_id = v_trip.id;
    DELETE FROM identity.session s WHERE s.guest_trip_id = v_trip.id;
    DELETE FROM identity.otp_challenge o WHERE o.trip_member_id = ANY (v_members);
    DELETE FROM platform.idempotency_key k WHERE k.actor_kind = 'guest' AND k.actor_id = ANY (v_members);
    DELETE FROM notifications.notification n WHERE n.trip_id = v_trip.id OR n.recipient_member_id = ANY (v_members);
    DELETE FROM radar.radar_search s WHERE s.trip_id = v_trip.id;
    UPDATE catalog.report r SET reporter_member_id = NULL WHERE r.reporter_member_id = ANY (v_members);
    DELETE FROM trips.trip t WHERE t.id = v_trip.id;
    UPDATE identity.deletion_request r SET status = 'purged', purged_at = now(),
           steps = jsonb_build_object('ledger', now(), 'identity', now(), 'notifications', now(), 'radar', now(),
                                      'catalog', now(), 'trips', now())
     WHERE r.subject_type = 'trip' AND r.subject_id = v_trip.id AND r.status = 'scheduled';
    IF NOT FOUND THEN
      INSERT INTO identity.deletion_request (subject_type, subject_id, status, requested_at, effective_at, purged_at, steps)
      VALUES ('trip', v_trip.id, 'purged', least(v_trip.purge_after, now()), v_trip.purge_after, now(),
              jsonb_build_object('trips', now()));
    END IF;
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END
$$;
DROP FUNCTION trips.schedule_idle_purges(integer);
DROP FUNCTION trips.idle_since(uuid);
UPDATE trips.trip t SET purge_after = NULL FROM trips.scheduled_notice s
 WHERE s.kind = 'purge' AND s.trip_id = t.id AND t.deleted_at IS NULL
   AND EXISTS (SELECT 1 FROM trips.trip_member o WHERE o.trip_id = t.id AND o.role = 'organizer' AND o.removed_at IS NULL);
DELETE FROM trips.scheduled_notice WHERE kind = 'purge';
ALTER TABLE trips.scheduled_notice DROP CONSTRAINT scheduled_notice_kind_ck;
ALTER TABLE trips.scheduled_notice ADD CONSTRAINT scheduled_notice_kind_ck
  CHECK (kind IN ('poll_closing', 'weather', 'dates_passed', 'booking', 'nature'));
CREATE OR REPLACE FUNCTION platform.retention_steps() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY[
    'otp_challenge', 'oidc_attempt', 'device_link_code', 'ledger_export', 'session', 'refresh_token_family',
    'data_export_request', 'waitlist_invited', 'notification', 'email_outbox_address', 'email_outbox_row',
    'idempotency_key', 'outbox', 'processed_event', 'travel_time_cache', 'ai_budget_counter',
    'outbound_click_anonymize', 'partitions', 'marketing_unsubscribe_token',
    'admin_oidc_attempt', 'admin_session', 'job_run', 'admin_password_attempt',
    'admin_password_reset', 'admin_registration', 'admin_phone_challenge', 'sms_outbox', 'admin_social_attempt', 'waitlist_removed', 'support_deletion', 'settlement_link']::text[]
$$;
DROP FUNCTION platform.retention_step(text, integer);
ALTER FUNCTION platform.retention_step_0083(text, integer) RENAME TO retention_step;
GRANT EXECUTE ON FUNCTION platform.retention_step(text, integer) TO app_worker;
DROP INDEX catalog.report_personal_idx;
CREATE OR REPLACE FUNCTION identity.consent_record_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP <> 'UPDATE'
     OR (NEW.id, NEW.subject_type, NEW.subject_id, NEW.purpose, NEW.action, NEW.document_code, NEW.document_version,
         NEW.channel, NEW.created_at, NEW.decision_seq, NEW.decided_at, NEW.source_ref)
        IS DISTINCT FROM
        (OLD.id, OLD.subject_type, OLD.subject_id, OLD.purpose, OLD.action, OLD.document_code, OLD.document_version,
         OLD.channel, OLD.created_at, OLD.decision_seq, OLD.decided_at, OLD.source_ref) THEN
    RAISE EXCEPTION 'identity.% ekle-yalnızdır; % reddedildi', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.purpose <> 'marketing_email'
     OR OLD.iys_status NOT IN ('pending', 'failed')
     OR NEW.iys_status NOT IN ('synced', 'failed', 'not_applicable')
     OR (NEW.iys_status = 'synced') <> (NEW.iys_synced_at IS NOT NULL)
     OR (OLD.iys_synced_at IS NOT NULL) THEN
    RAISE EXCEPTION 'identity.consent_record: İYS durumu yalnız ileri gider' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
DROP FUNCTION media.admin_erase_document(uuid, uuid, integer, text, text, inet);
DROP FUNCTION media.document_in_use(uuid);
CREATE OR REPLACE FUNCTION identity.admin_support_unmask(p_session_id uuid, p_user uuid, p_reason text, p_ticket text, p_request_id text, p_peer_ip inet)
RETURNS TABLE (email text, audit_log_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_reauthenticated(p_session_id, ARRAY['admin']);
  v_email text;
  v_audit uuid := uuidv7();
BEGIN
  SELECT u.email_normalized INTO v_email FROM identity.app_user u WHERE u.id = p_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO platform.audit_log (id, actor_kind, actor_id, actor_roles, action, object_type, object_id, outcome, reason, after, request_id,
                                  peer_ip, declared_ip)
  VALUES (v_audit, 'admin', v_actor, identity.admin_active_roles(v_actor), 'identity.user.support_unmask', 'user', p_user, 'success',
          left(platform.scrub_reason(p_reason), 500), jsonb_build_object('fields', jsonb_build_array('email'), 'ticketRef', platform.scrub_reason(p_ticket)),
          left(p_request_id, 64), p_peer_ip, nullif(current_setting('travel.declared_ip', true), '')::inet);
  RETURN QUERY SELECT v_email, v_audit;
END
$$;
DELETE FROM notifications.notification WHERE type = 'support_access';
ALTER TABLE notifications.notification DROP CONSTRAINT notification_type_ck;
ALTER TABLE notifications.notification ADD CONSTRAINT notification_type_ck CHECK (type IN (
  'member_joined', 'poll_opened', 'poll_closing_soon', 'poll_closed', 'decision_locked', 'decision_reopened', 'rsvp_confirmation_requested',
  'place_unpublished', 'place_relisted', 'expense_added', 'expense_updated', 'expense_deleted', 'transfer_marked_sent', 'transfer_confirmed',
  'transfer_disputed', 'transfer_cancelled', 'weather_alert', 'trip_reminder', 'member_removed', 'member_merge_requested', 'trip_deleted',
  'report_reviewed', 'booking_deadline', 'nature_alert'));
ALTER TABLE platform.config_version DISABLE TRIGGER config_version_immutable;
DELETE FROM platform.config_version WHERE key = 'legal.controller';
ALTER TABLE platform.config_version ENABLE TRIGGER config_version_immutable;
DELETE FROM platform.setting WHERE key = 'legal.controller';

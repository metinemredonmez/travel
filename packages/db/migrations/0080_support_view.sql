-- migrate:up
-- Destek görünümü (ADM-08, A-08; 25.12.2026). Kontroller: AZ-01, AZ-04, AZ-05, API-02, BUS-02, SES-04, LOG-01, LOG-02, DAT-01.
--
-- Panel (`app_admin`) kullanıcı, plan ve masraf tablolarını OKUYAMAZ. Yalnız aşağıdaki migrator sahipli fonksiyonlar açılır; her biri
-- aktörü ve rolünü oturumdan çözer, her okuma ve yazma aynı transaction'da denetim kaydına girer (kim, kime baktı).
--
-- 1. Kullanıcı: yalnız tam e-posta eşleşmesi ya da kimlik. E-posta maskeli döner; IBAN'ın yalnız var olup olmadığı. Kısmi arama ve
--    liste yok. Bulunamayan arama da kayda girer (maskeli adresle): toplu deneme görünür kalır.
-- 2. Maske kaldırma: yalnız `admin`, yeniden doğrulama, gerekçe ve destek kaydı numarası. Yalnız e-posta; IBAN hiçbir yoldan.
-- 3. Plan: üye adları maskeli; tutar, kısıt, oy ve IBAN yok. Silinmiş plan görünmez.
-- 4. Üye birleştirme: yalnız `support`, yeniden doğrulama. Kurallar istemciyle aynı fonksiyonda (0020 `apply_member_merge`). Adlar maskeli
--    göründüğü için iki kaydın adı destek kaydından yazılır ve burada karşılaştırılır: yanlış kişiye borç taşınmaz (geri alınamaz).
-- 5. Hesap silme: yalnız `support`, yeniden doğrulama. Kullanıcının kendi akışıyla aynı fonksiyon: 14 gün, oturumlar hemen biter
--    (ACC-05 AC3). Hesap sahibine e-postayı worker yazar (`account.deletion_scheduled` olayı). Analitik satırlarını anahtarı tek başına
--    bilen api süreci siler (`analytics_pending`); sonucu saklama kaydında (A-14).

-- ---- 1. Ortak yardımcılar ----
CREATE FUNCTION platform.mask_name(p_name text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN p_name IS NULL OR p_name = '' THEN NULL ELSE left(p_name, 1) || '***' END
$$;
REVOKE ALL ON FUNCTION platform.mask_name(text) FROM PUBLIC;

-- Ad karşılaştırması: büyük/küçük harf, Türkçe harf (İ/I/ı, ş/s) ve boşluk farkı sayılmaz; panelin aramasındaki sadeleştirmeyle aynı.
CREATE FUNCTION platform.fold_name(p_name text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT translate(lower(translate(btrim(regexp_replace(normalize(p_name, NFC), '\s+', ' ', 'g')), 'İIı', 'iii')),
                   'çğöşüâîûÇĞÖŞÜÂÎÛ', 'cgosuaiucgosuaiu')
$$;
REVOKE ALL ON FUNCTION platform.fold_name(text) FROM PUBLIC;

-- Rol ve son 5 dakikada yeniden doğrulama (`admin` dışındaki rollerin hassas işlemleri).
CREATE FUNCTION identity.admin_actor_reauthenticated(p_session_id uuid, p_roles text[]) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, p_roles);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM identity.admin_session s WHERE s.id = p_session_id AND s.last_reauth_at >= now() - interval '5 minutes') THEN
    RAISE EXCEPTION 'reauth-required' USING ERRCODE = '42501';
  END IF;
  RETURN v_actor;
END
$$;
REVOKE ALL ON FUNCTION identity.admin_actor_reauthenticated(uuid, text[]) FROM PUBLIC;

-- ---- 2. Kullanıcı ----
-- Etkin plan: üyesi olduğu, silinmemiş ve taslak, planlama ya da karar verildi durumundaki plan.
CREATE FUNCTION identity.support_user(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', u.id,
    'emailMasked', platform.mask_email(u.email_normalized),
    'displayName', u.display_name,
    'status', u.status,
    'authMethods', (SELECT coalesce(jsonb_agg(m.method ORDER BY m.method), '[]') FROM (
        SELECT 'email' AS method WHERE u.email_normalized IS NOT NULL
        UNION SELECT a.provider FROM identity.auth_identity a WHERE a.user_id = u.id) m),
    'hasPayoutInfo', EXISTS (SELECT 1 FROM ledger.payout_info p WHERE p.user_id = u.id),
    'activeTripCount', (SELECT count(*) FROM trips.trip_member m JOIN trips.trip t ON t.id = m.trip_id
        WHERE m.user_id = u.id AND m.removed_at IS NULL AND t.deleted_at IS NULL AND t.status IN ('draft', 'planning', 'decided')),
    'createdAt', u.created_at,
    'lastLoginAt', u.last_login_at,
    'deletionScheduledAt', u.deletion_effective_at)
    FROM identity.app_user u WHERE u.id = p_user
$$;
REVOKE ALL ON FUNCTION identity.support_user(uuid) FROM PUBLIC;

CREATE FUNCTION identity.admin_support_find_user(p_session_id uuid, p_email text, p_request_id text, p_peer_ip inet) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['support', 'admin']);
  v_user uuid;
BEGIN
  SELECT u.id INTO v_user FROM identity.app_user u WHERE u.email_normalized = p_email;
  PERFORM identity.admin_audit(v_actor, 'identity.user.support_search', 'user', v_user, 'success', NULL, NULL,
    jsonb_build_object('emailMasked', platform.mask_email(p_email), 'found', v_user IS NOT NULL), p_request_id, p_peer_ip);
  RETURN identity.support_user(v_user);
END
$$;
REVOKE ALL ON FUNCTION identity.admin_support_find_user(uuid, text, text, inet) FROM PUBLIC;

-- Kart: kullanıcının etkin üyelikleri (en yeni 50 plan; ad ve durum), desteğin planı kimlik sormadan açabilmesi için.
CREATE FUNCTION identity.admin_support_get_user(p_session_id uuid, p_user uuid, p_request_id text, p_peer_ip inet) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['support', 'admin']);
  v_out jsonb := identity.support_user(p_user);
BEGIN
  IF v_out IS NULL THEN
    RAISE EXCEPTION 'user not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM identity.admin_audit(v_actor, 'identity.user.support_view', 'user', p_user, 'success', NULL, NULL, NULL, p_request_id, p_peer_ip);
  RETURN v_out || jsonb_build_object('trips', (
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'status', x.status, 'role', x.role,
                                                 'memberCount', x.active_member_count, 'joinedAt', x.joined_at) ORDER BY x.joined_at DESC, x.id), '[]')
      FROM (SELECT t.id, t.title, t.status, m.role, t.active_member_count, m.joined_at
              FROM trips.trip_member m JOIN trips.trip t ON t.id = m.trip_id
             WHERE m.user_id = p_user AND m.removed_at IS NULL AND t.deleted_at IS NULL
             ORDER BY m.joined_at DESC, t.id LIMIT 50) x));
END
$$;
REVOKE ALL ON FUNCTION identity.admin_support_get_user(uuid, uuid, text, inet) FROM PUBLIC;

-- Maskesiz e-posta. Denetim kaydının kimliği döner: kayıt yazılamazsa adres de dönmez (aynı transaction).
CREATE FUNCTION identity.admin_support_unmask(p_session_id uuid, p_user uuid, p_reason text, p_ticket text, p_request_id text, p_peer_ip inet)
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
REVOKE ALL ON FUNCTION identity.admin_support_unmask(uuid, uuid, text, text, text, inet) FROM PUBLIC;

-- ---- 3. Plan ----
CREATE FUNCTION trips.admin_support_trip(p_session_id uuid, p_trip uuid, p_request_id text, p_peer_ip inet) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['support', 'admin']);
  v_out jsonb;
BEGIN
  SELECT jsonb_build_object('id', t.id, 'title', t.title, 'status', t.status, 'createdAt', t.created_at, 'version', t.version,
      'expenseCount', (SELECT count(*) FROM ledger.expense e WHERE e.trip_id = t.id AND e.deleted_at IS NULL),
      'members', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'displayNameMasked', platform.mask_name(m.display_name), 'role', m.role,
          'isGuest', m.role = 'guest', 'rsvp', m.rsvp, 'joinedAt', m.joined_at) ORDER BY m.joined_at, m.id), '[]')
          FROM trips.trip_member m WHERE m.trip_id = t.id AND m.removed_at IS NULL))
    INTO v_out FROM trips.trip t WHERE t.id = p_trip AND t.deleted_at IS NULL;
  IF v_out IS NULL THEN
    RAISE EXCEPTION 'trip not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM identity.admin_audit(v_actor, 'trips.trip.support_view', 'trip', p_trip, 'success', NULL, NULL, NULL, p_request_id, p_peer_ip);
  RETURN v_out;
END
$$;
REVOKE ALL ON FUNCTION trips.admin_support_trip(uuid, uuid, text, inet) FROM PUBLIC;

-- Sıra istemciyle aynı: plan (404) → durum (409) → sürüm (409) → alan kuralları (422) → yazma. Kaynağın misafir oturumları aynı
-- transaction'da kapanır (SES-04); bekleyen önerileri `apply_member_merge` iptal eder.
CREATE FUNCTION trips.admin_support_merge_members(p_session_id uuid, p_trip uuid, p_source uuid, p_target uuid, p_source_name text,
  p_target_name text, p_version integer, p_reason text, p_ticket text, p_request_id text, p_peer_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := identity.admin_actor_reauthenticated(p_session_id, ARRAY['support']);
  t trips.trip%ROWTYPE;
  s trips.trip_member%ROWTYPE;
  g trips.trip_member%ROWTYPE;
  v_sessions integer;
BEGIN
  SELECT * INTO t FROM trips.trip WHERE id = p_trip AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'trip not found' USING ERRCODE = 'P0002';
  END IF;
  IF t.status NOT IN ('draft', 'planning', 'decided', 'completed') THEN
    RAISE EXCEPTION 'invalid-state:trip_closed' USING ERRCODE = '55000';
  END IF;
  IF t.version IS DISTINCT FROM p_version THEN
    RAISE EXCEPTION 'version-conflict' USING ERRCODE = '55000';
  END IF;
  IF p_source = p_target THEN
    RAISE EXCEPTION 'precondition:same_member' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM trips.trip_member WHERE trip_id = p_trip AND id IN (p_source, p_target) ORDER BY id FOR UPDATE;
  SELECT * INTO s FROM trips.trip_member WHERE id = p_source AND trip_id = p_trip AND removed_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'precondition:source_unknown' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO g FROM trips.trip_member WHERE id = p_target AND trip_id = p_trip AND removed_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'precondition:target_unknown' USING ERRCODE = '22023';
  END IF;
  IF s.role <> 'guest' THEN
    RAISE EXCEPTION 'precondition:source_not_guest' USING ERRCODE = '22023';
  END IF;
  -- Hangi adın tutmadığı söylenmez: ad tahmini için ipucu vermez.
  IF platform.fold_name(s.display_name) IS DISTINCT FROM platform.fold_name(p_source_name)
     OR platform.fold_name(g.display_name) IS DISTINCT FROM platform.fold_name(p_target_name) THEN
    RAISE EXCEPTION 'precondition:name_mismatch' USING ERRCODE = '22023';
  END IF;
  PERFORM trips.apply_member_merge(p_trip, p_source, p_target, NULL);
  UPDATE identity.session x SET revoked_at = now(), revoke_reason = 'member_removed'
   WHERE x.kind = 'guest' AND x.guest_member_id = p_source AND x.revoked_at IS NULL;
  GET DIAGNOSTICS v_sessions = ROW_COUNT;
  PERFORM identity.admin_audit(v_actor, 'trips.member.support_merge', 'trip', p_trip, 'success', p_reason,
    jsonb_build_object('sourceMemberId', p_source, 'version', t.version),
    jsonb_build_object('targetMemberId', p_target, 'targetRole', g.role, 'revokedSessions', v_sessions, 'ticketRef', platform.scrub_reason(p_ticket)),
    p_request_id, p_peer_ip);
END
$$;
REVOKE ALL ON FUNCTION trips.admin_support_merge_members(uuid, uuid, uuid, uuid, text, text, integer, text, text, text, inet) FROM PUBLIC;

-- ---- 4. Hesap silme ----
-- `self`: kullanıcının kendi isteği. Diğerleri destek kanalı: isteği işleyen kişi ve kayıt numarası satırda kalır.
ALTER TABLE identity.deletion_request
  ADD COLUMN channel               text    NOT NULL DEFAULT 'self',
  ADD COLUMN requested_by_admin_id uuid    REFERENCES identity.admin_user (id),
  ADD COLUMN ticket_ref            text,
  ADD COLUMN analytics_pending     boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT deletion_request_channel_ck CHECK (channel IN ('self', 'email', 'in_app', 'written')),
  ADD CONSTRAINT deletion_request_support_ck CHECK (
    (channel = 'self') = (requested_by_admin_id IS NULL) AND (channel = 'self') = (ticket_ref IS NULL)
    AND (channel = 'self' OR subject_type = 'user') AND char_length(ticket_ref) BETWEEN 1 AND 64);
CREATE INDEX deletion_request_analytics_idx ON identity.deletion_request (requested_at) WHERE analytics_pending;

-- 0040 `request_account_deletion` gövdesi buraya taşındı: kullanıcı ve destek aynı kuralı çalıştırır. Mobil oturum aileleri de burada
-- kapanır (0044). Hiçbir uygulama rolü doğrudan çağıramaz.
CREATE FUNCTION identity.schedule_account_deletion(p_user uuid)
RETURNS TABLE (outcome text, scheduled_at timestamptz, request_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_user_row identity.app_user%ROWTYPE;
  v_at timestamptz := now() + interval '14 days';
  v_req uuid;
BEGIN
  SELECT * INTO v_user_row FROM identity.app_user u WHERE u.id = p_user FOR UPDATE;
  IF NOT FOUND OR v_user_row.status = 'suspended' THEN
    RETURN QUERY SELECT 'unavailable'::text, NULL::timestamptz, NULL::uuid;
    RETURN;
  END IF;
  -- AC3, SES-04: bütün web ve mobil oturumlar hemen iptal.
  UPDATE identity.session s SET revoked_at = now(), revoke_reason = 'account_deleted' WHERE s.user_id = p_user AND s.revoked_at IS NULL;
  UPDATE identity.refresh_token_family f SET revoked_at = now(), revoke_reason = 'account_deleted'
   WHERE f.user_id = p_user AND f.revoked_at IS NULL;
  IF v_user_row.status = 'pending_deletion' THEN
    SELECT r.id INTO v_req FROM identity.deletion_request r
     WHERE r.subject_type = 'user' AND r.subject_id = p_user AND r.status = 'scheduled';
    RETURN QUERY SELECT 'already'::text, v_user_row.deletion_effective_at, v_req;
    RETURN;
  END IF;
  UPDATE identity.app_user u
     SET status = 'pending_deletion', deletion_requested_at = now(), deletion_effective_at = v_at,
         updated_at = now(), version = u.version + 1
   WHERE u.id = p_user;
  INSERT INTO identity.deletion_request (subject_type, subject_id, effective_at) VALUES ('user', p_user, v_at) RETURNING id INTO v_req;
  RETURN QUERY SELECT 'scheduled'::text, v_at, v_req;
END
$$;
REVOKE ALL ON FUNCTION identity.schedule_account_deletion(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION identity.request_account_deletion()
RETURNS TABLE (outcome text, scheduled_at timestamptz, request_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_user uuid;
BEGIN
  IF current_setting('app.actor_kind', true) IS DISTINCT FROM 'user' THEN
    RAISE EXCEPTION 'user actor required' USING ERRCODE = '42501';
  END IF;
  v_user := nullif(current_setting('app.user_id', true), '')::uuid;
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'user actor required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT * FROM identity.schedule_account_deletion(v_user);
END
$$;

CREATE FUNCTION identity.admin_support_request_deletion(p_session_id uuid, p_user uuid, p_channel text, p_reason text, p_ticket text,
  p_request_id text, p_peer_ip inet)
RETURNS TABLE (id uuid, scheduled_at timestamptz, requested_by uuid, created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_actor uuid := identity.admin_actor_reauthenticated(p_session_id, ARRAY['support']);
  v record;
BEGIN
  IF p_channel IS NULL OR p_channel NOT IN ('email', 'in_app', 'written') THEN
    RAISE EXCEPTION 'precondition:channel' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v FROM identity.schedule_account_deletion(p_user);
  IF v.outcome = 'unavailable' THEN
    IF EXISTS (SELECT 1 FROM identity.app_user u WHERE u.id = p_user) THEN
      RAISE EXCEPTION 'invalid-state:user_suspended' USING ERRCODE = '55000';
    END IF;
    RAISE EXCEPTION 'precondition:user_unknown' USING ERRCODE = '22023';
  END IF;
  IF v.outcome <> 'scheduled' THEN
    RAISE EXCEPTION 'invalid-state:deletion_pending' USING ERRCODE = '55000';
  END IF;
  UPDATE identity.deletion_request r SET channel = p_channel, requested_by_admin_id = v_actor, ticket_ref = platform.scrub_reason(p_ticket),
      analytics_pending = true WHERE r.id = v.request_id;
  INSERT INTO platform.outbox (id, aggregate_type, aggregate_id, event_type, event_version, payload, metadata)
  VALUES (uuidv7(), 'deletion_request', v.request_id, 'account.deletion_scheduled', 1, jsonb_build_object('deletionRequestId', v.request_id),
          jsonb_strip_nulls(jsonb_build_object('requestId', p_request_id)));
  PERFORM identity.admin_audit(v_actor, 'identity.user.support_delete_request', 'user', p_user, 'success', p_reason, NULL,
    jsonb_build_object('deletionRequestId', v.request_id, 'channel', p_channel, 'effectiveAt', v.scheduled_at,
                       'ticketRef', platform.scrub_reason(p_ticket)), p_request_id, p_peer_ip);
  RETURN QUERY SELECT r.id, r.effective_at, r.requested_by_admin_id, r.requested_at FROM identity.deletion_request r WHERE r.id = v.request_id;
END
$$;
REVOKE ALL ON FUNCTION identity.admin_support_request_deletion(uuid, uuid, text, text, text, text, inet) FROM PUBLIC;

-- worker: bilgilendirme e-postasının alıcısı. Yalnız destekten gelen ve hâlâ bekleyen talep; adres yalnız bu iş için, tek satır.
CREATE FUNCTION identity.support_deletion_recipient(p_request uuid) RETURNS TABLE (email text, effective_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT u.email_normalized, r.effective_at
    FROM identity.deletion_request r JOIN identity.app_user u ON u.id = r.subject_id
   WHERE r.id = p_request AND r.subject_type = 'user' AND r.channel <> 'self' AND r.status = 'scheduled'
     AND u.status = 'pending_deletion' AND u.email_normalized IS NOT NULL
$$;
REVOKE ALL ON FUNCTION identity.support_deletion_recipient(uuid) FROM PUBLIC;

-- api: destekten silinen hesapların analitik satırları (PLT-01, DAT-01). Takma kimliği yalnız api üretebilir; panel ve worker bilmez.
CREATE FUNCTION identity.support_deletions_to_forget(p_limit integer) RETURNS TABLE (request_id uuid, user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT r.id, r.subject_id FROM identity.deletion_request r WHERE r.analytics_pending
   ORDER BY r.requested_at LIMIT least(greatest(coalesce(p_limit, 1), 1), 100)
$$;
REVOKE ALL ON FUNCTION identity.support_deletions_to_forget(integer) FROM PUBLIC;

CREATE FUNCTION identity.forget_support_deletion(p_request uuid, p_actor_ref bytea) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_user uuid;
BEGIN
  UPDATE identity.deletion_request r SET analytics_pending = false WHERE r.id = p_request AND r.analytics_pending RETURNING r.subject_id INTO v_user;
  IF v_user IS NOT NULL THEN
    PERFORM platform.record_retention_run('support_deletion', now(), platform.forget_analytics_actor(v_user, p_actor_ref), 'ok');
  END IF;
END
$$;
REVOKE ALL ON FUNCTION identity.forget_support_deletion(uuid, bytea) FROM PUBLIC;

-- Temizliğin sonucu panelde görünür (A-14 Saklama): başarı yukarıda imha kaydına yazılır. Api bir saat içinde temizlemediyse saatlik
-- saklama işinin bu adımı hata verir; adımın kendisi satır silmez.
ALTER FUNCTION platform.retention_step(text, integer) RENAME TO retention_step_0079;
REVOKE ALL ON FUNCTION platform.retention_step_0079(text, integer) FROM PUBLIC, app_worker;
CREATE FUNCTION platform.retention_step(p_step text, p_batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET lock_timeout = '5s' AS $$
BEGIN
  IF p_step IS DISTINCT FROM 'support_deletion' THEN
    RETURN platform.retention_step_0079(p_step, p_batch);
  END IF;
  IF EXISTS (SELECT 1 FROM identity.deletion_request r WHERE r.analytics_pending AND r.requested_at < now() - interval '1 hour') THEN
    RAISE EXCEPTION 'support deletion cleanup is late' USING ERRCODE = '55000';
  END IF;
  RETURN 0;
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
    'admin_password_reset', 'admin_registration', 'admin_phone_challenge', 'sms_outbox', 'admin_social_attempt', 'waitlist_removed', 'support_deletion']::text[]
$$;

-- migrate:down
CREATE OR REPLACE FUNCTION platform.retention_steps() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY[
    'otp_challenge', 'oidc_attempt', 'device_link_code', 'ledger_export', 'session', 'refresh_token_family',
    'data_export_request', 'waitlist_invited', 'notification', 'email_outbox_address', 'email_outbox_row',
    'idempotency_key', 'outbox', 'processed_event', 'travel_time_cache', 'ai_budget_counter',
    'outbound_click_anonymize', 'partitions', 'marketing_unsubscribe_token',
    'admin_oidc_attempt', 'admin_session', 'job_run', 'admin_password_attempt',
    'admin_password_reset', 'admin_registration', 'admin_phone_challenge', 'sms_outbox', 'admin_social_attempt', 'waitlist_removed']::text[]
$$;
DROP FUNCTION platform.retention_step(text, integer);
ALTER FUNCTION platform.retention_step_0079(text, integer) RENAME TO retention_step;
GRANT EXECUTE ON FUNCTION platform.retention_step(text, integer) TO app_worker;
DELETE FROM platform.outbox WHERE event_type = 'account.deletion_scheduled';
DROP FUNCTION identity.forget_support_deletion(uuid, bytea);
DROP FUNCTION identity.support_deletions_to_forget(integer);
DROP FUNCTION identity.support_deletion_recipient(uuid);
DROP FUNCTION identity.admin_support_request_deletion(uuid, uuid, text, text, text, text, inet);
CREATE OR REPLACE FUNCTION identity.request_account_deletion()
RETURNS TABLE (outcome text, scheduled_at timestamptz, request_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_user uuid;
  v_user_row identity.app_user%ROWTYPE;
  v_at timestamptz := now() + interval '14 days';
  v_req uuid;
BEGIN
  IF current_setting('app.actor_kind', true) IS DISTINCT FROM 'user' THEN
    RAISE EXCEPTION 'user actor required' USING ERRCODE = '42501';
  END IF;
  v_user := nullif(current_setting('app.user_id', true), '')::uuid;
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'user actor required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_user_row FROM identity.app_user u WHERE u.id = v_user FOR UPDATE;
  IF NOT FOUND OR v_user_row.status = 'suspended' THEN
    RETURN QUERY SELECT 'unavailable'::text, NULL::timestamptz, NULL::uuid;
    RETURN;
  END IF;
  -- AC3, SES-04: bütün oturumlar hemen iptal (bu istekteki oturum dahil).
  UPDATE identity.session s SET revoked_at = now(), revoke_reason = 'account_deleted'
   WHERE s.user_id = v_user AND s.revoked_at IS NULL;
  IF v_user_row.status = 'pending_deletion' THEN
    SELECT r.id INTO v_req FROM identity.deletion_request r
     WHERE r.subject_type = 'user' AND r.subject_id = v_user AND r.status = 'scheduled';
    RETURN QUERY SELECT 'already'::text, v_user_row.deletion_effective_at, v_req;
    RETURN;
  END IF;
  UPDATE identity.app_user u
     SET status = 'pending_deletion', deletion_requested_at = now(), deletion_effective_at = v_at,
         updated_at = now(), version = u.version + 1
   WHERE u.id = v_user;
  INSERT INTO identity.deletion_request (subject_type, subject_id, effective_at)
  VALUES ('user', v_user, v_at)
  RETURNING id INTO v_req;
  RETURN QUERY SELECT 'scheduled'::text, v_at, v_req;
END
$$;
DROP FUNCTION identity.schedule_account_deletion(uuid);
DROP INDEX identity.deletion_request_analytics_idx;
ALTER TABLE identity.deletion_request
  DROP CONSTRAINT deletion_request_support_ck,
  DROP CONSTRAINT deletion_request_channel_ck,
  DROP COLUMN analytics_pending,
  DROP COLUMN ticket_ref,
  DROP COLUMN requested_by_admin_id,
  DROP COLUMN channel;
DROP FUNCTION trips.admin_support_merge_members(uuid, uuid, uuid, uuid, text, text, integer, text, text, text, inet);
DROP FUNCTION trips.admin_support_trip(uuid, uuid, text, inet);
DROP FUNCTION identity.admin_support_unmask(uuid, uuid, text, text, text, inet);
DROP FUNCTION identity.admin_support_get_user(uuid, uuid, text, inet);
DROP FUNCTION identity.admin_support_find_user(uuid, text, text, inet);
DROP FUNCTION identity.support_user(uuid);
DROP FUNCTION identity.admin_actor_reauthenticated(uuid, text[]);
DROP FUNCTION platform.fold_name(text);
DROP FUNCTION platform.mask_name(text);

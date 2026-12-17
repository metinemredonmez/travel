-- migrate:up
-- Veri dışa aktarma (ACC-07 AC1; KVKK md. 11; 41 §3 `identity.data_export_request`; DAT-02, FIL-04, AZ-01, AZ-03, SES-04).
-- - Talep (`identity.request_data_export`): kullanıcı aktör bağlamından; 24 saat geçerli bir dışa aktarma kaydı açar.
--   Dosya saklanmaz ve kuyrukta üretilmez (nesne deposu yok; LED-05 ile aynı yol): kayıt hemen `ready` olur, belge
--   indirme anında üretilir.
-- - Bağlantı (`identity.issue_data_export_link`): yalnız kaydın sahibi, geçerli oturumuyla. Her çağrı yeni bir 256 bit
--   token'ın özetini yazar (önceki bağlantı geçersiz olur); bağlantı 15 dakika, en çok kaydın süresi kadar geçerli.
-- - İndirme (`identity.consume_data_export`): kimliksiz; bağlantıyı tek seferde tüketir. Hesap etkin değilse ya da
--   bağlantıyı alan oturum bittiyse (çıkış, hesap silme talebi) belge verilmez.
-- - Uygulama rollerinin tabloya yetkisi yok; yalnız bu fonksiyonlar. Belgeyi üreten fonksiyon yalnız sahibindir.
CREATE TABLE identity.data_export_request (
  id                   uuid        NOT NULL DEFAULT uuidv7(),
  user_id              uuid        NOT NULL REFERENCES identity.app_user (id) ON DELETE CASCADE,
  status               text        NOT NULL DEFAULT 'requested',
  download_token_hash  bytea,
  link_session_id      uuid,
  link_expires_at      timestamptz,
  ready_at             timestamptz,
  expires_at           timestamptz,
  downloaded_at        timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT data_export_request_pk PRIMARY KEY (id),
  CONSTRAINT data_export_request_token_uq UNIQUE (download_token_hash),
  CONSTRAINT data_export_request_status_ck
    CHECK (status IN ('requested', 'building', 'ready', 'downloaded', 'expired', 'failed')),
  CONSTRAINT data_export_request_token_ck CHECK (download_token_hash IS NULL OR octet_length(download_token_hash) = 32),
  CONSTRAINT data_export_request_link_ck
    CHECK ((download_token_hash IS NULL) = (link_expires_at IS NULL) AND (download_token_hash IS NULL) = (link_session_id IS NULL)),
  CONSTRAINT data_export_request_expiry_ck CHECK (expires_at IS NULL OR expires_at <= ready_at + interval '24 hours'),
  CONSTRAINT data_export_request_link_expiry_ck CHECK (link_expires_at IS NULL OR link_expires_at <= expires_at),
  CONSTRAINT data_export_request_ready_ck
    CHECK ((status IN ('requested', 'building', 'failed')) = (ready_at IS NULL) AND (ready_at IS NULL) = (expires_at IS NULL)),
  CONSTRAINT data_export_request_downloaded_ck CHECK ((status = 'downloaded') = (downloaded_at IS NOT NULL))
);
-- Hesap başına tek geçerli dışa aktarma.
CREATE UNIQUE INDEX data_export_request_active_uq ON identity.data_export_request (user_id)
  WHERE status IN ('requested', 'building', 'ready');
CREATE INDEX data_export_request_user_idx ON identity.data_export_request (user_id, created_at DESC);
ALTER TABLE identity.data_export_request ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION identity.actor_user() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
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
  RETURN v_user;
END
$$;
REVOKE ALL ON FUNCTION identity.actor_user() FROM PUBLIC;

-- requestDataExport: geçerli bir kayıt varsa onu döner; yoksa 24 saatlik yeni kayıt açar. Süresi geçmiş kayıt
-- `expired` olur. Etkin olmayan hesapta boş döner.
CREATE FUNCTION identity.request_data_export()
RETURNS TABLE (id uuid, status text, created_at timestamptz, expires_at timestamptz, created boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_user uuid := identity.actor_user();
BEGIN
  PERFORM 1 FROM identity.app_user u WHERE u.id = v_user AND u.status = 'active' FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  UPDATE identity.data_export_request r SET status = 'expired', download_token_hash = NULL, link_session_id = NULL,
         link_expires_at = NULL
   WHERE r.user_id = v_user AND r.status = 'ready' AND r.expires_at <= now();
  RETURN QUERY
    SELECT r.id, r.status, r.created_at, r.expires_at, false FROM identity.data_export_request r
     WHERE r.user_id = v_user AND r.status IN ('requested', 'building', 'ready');
  IF FOUND THEN
    RETURN;
  END IF;
  RETURN QUERY
    INSERT INTO identity.data_export_request AS r (user_id, status, ready_at, expires_at)
    VALUES (v_user, 'ready', now(), now() + interval '24 hours')
    RETURNING r.id, r.status, r.created_at, r.expires_at, true;
END
$$;
REVOKE ALL ON FUNCTION identity.request_data_export() FROM PUBLIC;

-- getDataExport: yalnız sahibine. `p_hash` verilirse ve kayıt hazırsa yeni bağlantının özeti yazılır (önceki geçersiz).
-- Oturum, aktörün geçerli oturumu olmalı. Kayıt yoksa ya da başkasınınsa boş.
CREATE FUNCTION identity.issue_data_export_link(p_export uuid, p_session uuid, p_hash bytea)
RETURNS TABLE (id uuid, status text, created_at timestamptz, expires_at timestamptz, link_expires_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_user uuid := identity.actor_user();
BEGIN
  PERFORM 1 FROM identity.session s
   WHERE s.id = p_session AND s.user_id = v_user AND s.kind = 'user' AND s.revoked_at IS NULL
     AND s.absolute_expires_at > now() AND s.idle_expires_at > now();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'valid session required' USING ERRCODE = '42501';
  END IF;
  UPDATE identity.data_export_request r SET status = 'expired', download_token_hash = NULL, link_session_id = NULL,
         link_expires_at = NULL
   WHERE r.id = p_export AND r.user_id = v_user AND r.status = 'ready' AND r.expires_at <= now();
  IF p_hash IS NOT NULL THEN
    UPDATE identity.data_export_request r
       SET download_token_hash = p_hash, link_session_id = p_session,
           link_expires_at = least(now() + interval '15 minutes', r.expires_at)
     WHERE r.id = p_export AND r.user_id = v_user AND r.status = 'ready';
  END IF;
  RETURN QUERY
    SELECT r.id, r.status, r.created_at, r.expires_at, r.link_expires_at FROM identity.data_export_request r
     WHERE r.id = p_export AND r.user_id = v_user;
END
$$;
REVOKE ALL ON FUNCTION identity.issue_data_export_link(uuid, uuid, bytea) FROM PUBLIC;

-- Kullanıcının verisi (profil, rızalar, cihazlar, planlar ve plandaki kendi kayıtları, bildirimler, aramalar). Başka
-- üyelerin adları ve iletişim bilgileri girmez; IBAN'ın yalnız son dört hanesi (tam IBAN uygulama düzeyinde şifreli).
-- Token, token özeti ve iç sayaçlar girmez. Zamanlar UTC.
CREATE FUNCTION identity.data_export_document(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog SET "TimeZone" = 'UTC' AS $$
  SELECT jsonb_build_object(
    'format', 'travel.data-export',
    'version', 1,
    'generatedAt', now(),
    'account', (
      SELECT jsonb_build_object('id', u.id, 'email', u.email_normalized, 'emailVerifiedAt', u.email_verified_at,
               'displayName', u.display_name, 'locale', u.locale, 'status', u.status, 'signupVia', u.signup_via,
               'createdAt', u.created_at, 'lastLoginAt', u.last_login_at)
        FROM identity.app_user u WHERE u.id = p_user),
    'savedOrigins', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('label', o.label, 'originCellId', o.origin_cell_id::text,
               'districtId', o.district_id, 'createdAt', o.created_at) ORDER BY o.created_at, o.id)
        FROM identity.saved_origin o WHERE o.user_id = p_user), '[]'::jsonb),
    'consents', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('purpose', c.purpose, 'action', c.action, 'documentCode', c.document_code,
               'documentVersion', c.document_version, 'channel', c.channel, 'createdAt', c.created_at)
               ORDER BY c.created_at, c.id)
        FROM identity.consent_record c WHERE c.subject_type = 'user' AND c.subject_id = p_user), '[]'::jsonb),
    'sessions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('createdAt', s.created_at, 'lastSeenAt', s.last_seen_at,
               'userAgentFamily', s.user_agent_family, 'revokedAt', s.revoked_at) ORDER BY s.created_at, s.id)
        FROM identity.session s WHERE s.user_id = p_user AND s.absolute_expires_at > now()), '[]'::jsonb),
    'devices', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('platform', d.platform, 'appVersion', d.app_version, 'createdAt', d.created_at,
               'lastSeenAt', d.last_seen_at, 'revokedAt', d.revoked_at) ORDER BY d.created_at, d.id)
        FROM notifications.device_token d WHERE d.user_id = p_user), '[]'::jsonb),
    'payoutInfo', (
      SELECT jsonb_build_object('ibanLast4', p.iban_last4, 'createdAt', p.created_at, 'updatedAt', p.updated_at)
        FROM ledger.payout_info p WHERE p.user_id = p_user),
    'trips', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'tripId', t.id, 'title', t.title, 'description', t.description, 'status', t.status,
               'dateStart', lower(t.date_window), 'dateEnd', upper(t.date_window) - 1,
               'createdByMe', t.created_by_user_id IS NOT DISTINCT FROM p_user, 'createdAt', t.created_at,
               'decidedAt', t.decided_at, 'completedAt', t.completed_at, 'archivedAt', t.archived_at,
               'cancelledAt', t.cancelled_at,
               'membership', jsonb_build_object('memberId', m.id, 'displayName', m.display_name, 'role', m.role,
                 'rsvp', m.rsvp, 'petsCount', m.pets_count, 'petsSize', m.pets_size, 'carSeats', m.car_seats,
                 'joinedAt', m.joined_at, 'removedAt', m.removed_at, 'removalKind', m.removal_kind),
               'constraints', (
                 SELECT jsonb_build_object('originCellId', mc.origin_cell_id::text, 'districtName', mc.district_name,
                          'maxDriveMinutes', mc.max_drive_minutes, 'budgetPerPersonMaxKurus', mc.budget_pp_max_kurus,
                          'budgetMode', mc.budget_mode, 'requiredTags', to_jsonb(mc.required_tags),
                          'preferredTags', to_jsonb(mc.preferred_tags), 'updatedAt', mc.updated_at)
                   FROM trips.member_constraint mc WHERE mc.member_id = m.id AND mc.trip_id = t.id),
               'votes', COALESCE((
                 SELECT jsonb_agg(jsonb_build_object('pollType', v.poll_type, 'optionId', v.option_id,
                          'startDate', po.start_date, 'endDate', po.end_date, 'placeId', po.place_id,
                          'dateValue', v.date_value, 'planRank', v.plan_rank, 'createdAt', v.created_at,
                          'updatedAt', v.updated_at) ORDER BY v.created_at, v.option_id)
                   FROM trips.vote v JOIN trips.poll_option po ON po.id = v.option_id
                  WHERE v.member_id = m.id AND v.trip_id = t.id), '[]'::jsonb),
               'expensesPaid', COALESCE((
                 SELECT jsonb_agg(jsonb_build_object('expenseId', e.id, 'amountKurus', e.amount_kurus,
                          'currency', e.currency, 'description', e.description, 'category', e.category,
                          'spentOn', e.spent_on, 'splitType', e.split_type, 'createdAt', e.created_at,
                          'deletedAt', e.deleted_at) ORDER BY e.spent_on, e.id)
                   FROM ledger.expense e WHERE e.trip_id = t.id AND e.payer_member_id = m.id), '[]'::jsonb),
               'expenseShares', COALESCE((
                 SELECT jsonb_agg(jsonb_build_object('expenseId', e.id, 'description', e.description,
                          'spentOn', e.spent_on, 'expenseAmountKurus', e.amount_kurus, 'shareKurus', s.amount_kurus,
                          'paidByMe', e.payer_member_id = m.id) ORDER BY e.spent_on, e.id)
                   FROM ledger.expense_share s JOIN ledger.expense e ON e.id = s.expense_id
                  WHERE s.trip_id = t.id AND s.member_id = m.id AND e.deleted_at IS NULL), '[]'::jsonb),
               'transfers', COALESCE((
                 SELECT jsonb_agg(jsonb_build_object('transferId', x.id,
                          'direction', CASE WHEN x.from_member_id = m.id THEN 'sent' ELSE 'received' END,
                          'amountKurus', x.amount_kurus, 'currency', x.currency, 'status', x.status,
                          'note', CASE WHEN x.created_by_member_id = m.id THEN x.note END,
                          'markedSentAt', x.marked_sent_at, 'confirmedAt', x.confirmed_at,
                          'cancelledAt', x.cancelled_at, 'voidedAt', x.voided_at) ORDER BY x.marked_sent_at, x.id)
                   FROM ledger.transfer x
                  WHERE x.trip_id = t.id AND (x.from_member_id = m.id OR x.to_member_id = m.id)), '[]'::jsonb),
               'checklistItems', COALESCE((
                 SELECT jsonb_agg(jsonb_build_object('name', ci.name, 'quantity', ci.quantity, 'done', ci.done,
                          'assignedToMe', ci.assignee_member_id IS NOT DISTINCT FROM m.id,
                          'createdByMe', ci.created_by_member_id = m.id, 'createdAt', ci.created_at)
                          ORDER BY ci.created_at, ci.id)
                   FROM trips.checklist_item ci
                  WHERE ci.trip_id = t.id AND ci.deleted_at IS NULL
                    AND (ci.assignee_member_id = m.id OR ci.created_by_member_id = m.id)), '[]'::jsonb),
               'itineraryItems', COALESCE((
                 SELECT jsonb_agg(jsonb_build_object('day', ii.day, 'startTime', ii.start_time, 'title', ii.title,
                          'note', ii.note, 'createdAt', ii.created_at) ORDER BY ii.day, ii.start_time, ii.id)
                   FROM trips.itinerary_item ii
                  WHERE ii.trip_id = t.id AND ii.deleted_at IS NULL AND ii.created_by_member_id = m.id), '[]'::jsonb)
             ) ORDER BY m.joined_at, m.id)
        FROM trips.trip_member m JOIN trips.trip t ON t.id = m.trip_id
       WHERE m.user_id = p_user AND t.deleted_at IS NULL), '[]'::jsonb),
    'notifications', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('type', n.type, 'tripId', n.trip_id, 'title', n.title, 'body', n.body,
               'createdAt', n.created_at, 'readAt', n.read_at) ORDER BY n.created_at, n.id)
        FROM notifications.notification n WHERE n.recipient_user_id = p_user AND n.expires_at > now()), '[]'::jsonb),
    'radarSearches', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('createdAt', r.created_at, 'source', r.source, 'tripId', r.trip_id,
               'from', lower(r.time_window), 'to', upper(r.time_window), 'stayType', r.stay_type,
               'stayNights', r.stay_nights, 'maxDriveMinutes', r.max_drive_minutes, 'adults', r.adults,
               'children', r.children, 'petsCount', r.pets_count, 'budgetPerPersonMaxKurus', r.budget_pp_max_kurus,
               'budgetMode', r.budget_mode, 'accommodationTypes', to_jsonb(r.accommodation_types),
               'vibeTags', r.vibe_tags, 'resultCount', r.result_count) ORDER BY r.created_at, r.id)
        FROM radar.radar_search r WHERE r.user_id = p_user), '[]'::jsonb),
    'outboundClicks', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('clickedAt', k.clicked_at, 'linkId', k.link_id, 'surface', k.surface,
               'tripId', k.trip_id) ORDER BY k.clicked_at, k.id)
        FROM outbound.outbound_click k WHERE k.user_id = p_user), '[]'::jsonb)
  )
$$;
REVOKE ALL ON FUNCTION identity.data_export_document(uuid) FROM PUBLIC;

-- downloadDataExport: kimliksiz. Bağlantıyı tek seferde tüketir; hesap etkin ve bağlantıyı alan oturum geçerliyse
-- belgeyi ve hesap kimliğini döner, değilse boş. Ayırt edici bilgi dönmez (tek tip 404).
CREATE FUNCTION identity.consume_data_export(p_hash bytea)
RETURNS TABLE (user_id uuid, document jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_user uuid;
BEGIN
  UPDATE identity.data_export_request r
     SET status = 'downloaded', downloaded_at = now(), download_token_hash = NULL, link_session_id = NULL,
         link_expires_at = NULL
   WHERE r.download_token_hash = p_hash AND r.status = 'ready' AND r.link_expires_at > now() AND r.expires_at > now()
     AND EXISTS (SELECT 1 FROM identity.app_user u WHERE u.id = r.user_id AND u.status = 'active')
     AND EXISTS (SELECT 1 FROM identity.session s
                  WHERE s.id = r.link_session_id AND s.user_id = r.user_id AND s.revoked_at IS NULL
                    AND s.absolute_expires_at > now() AND s.idle_expires_at > now())
  RETURNING r.user_id INTO v_user;
  IF v_user IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY SELECT v_user, identity.data_export_document(v_user);
END
$$;
REVOKE ALL ON FUNCTION identity.consume_data_export(bytea) FROM PUBLIC;

-- migrate:down
DROP FUNCTION identity.consume_data_export(bytea);
DROP FUNCTION identity.data_export_document(uuid);
DROP FUNCTION identity.issue_data_export_link(uuid, uuid, bytea);
DROP FUNCTION identity.request_data_export();
DROP FUNCTION identity.actor_user();
DROP TABLE identity.data_export_request;

-- Birden fazla ödeyenli masraf (LED-06) ve uygulamasız üyenin borç bağlantısı (LED-07); docs/30 §7, 41 §3.7.
-- Kontroller: AZ-01, AZ-02, AZ-04, BUS-01, BUS-02, DAT-02, KEY-01, LOG-01, RES-01, TOK.
--
-- 1. ledger.expense_payer: harcamayı ödeyenler ve kuruş tutarları. Tutarların toplamı harcama tutarına eşittir; commit anında
--    denetlenir. `expense.payer_member_id` en çok ödeyendir (eşitlikte küçük üye kimliği) ve tek ödeyen gösteren ekranlar için
--    kalır; kısıt ikisinin ayrışmasını engeller. Borç durumu yalnız bu tablodan hesaplanır.
-- 2. ledger.settlement_link: bir üyenin kendi borç durumunu uygulamasız görüp "Gönderdim / Aldım" işaretlemesi için süreli
--    bağlantı. Token 256 bit; kayıtta yalnız SHA-256'sı var ve api onu okuyamaz. 14 gün geçerli; üye başına en çok 5 etkin
--    bağlantı. Bağlantı yalnız o üyenin o plandaki defterine yetki verir; üyelik bitince, plan silinince, hesap silinmeye
--    alınınca, bağlantıyı açan plandan ayrılınca ve bağlantı kapatılınca çalışmaz. Açanın gönderdiği transfer o bağlantıdan
--    onaylanamaz: aksi halde borçlu, alacaklının yerine "Aldım" diyebilirdi (kural serviste; açan üye bu yüzden döner).
-- 3. Misafir birleştirmesi, bildirim alıcıları, veri kopyası, destek görünümü ve saklama işi yeni tabloları bilir.

-- migrate:up
-- ---- 1. Birden fazla ödeyen ----
CREATE TABLE ledger.expense_payer (
  expense_id    uuid    NOT NULL,
  trip_id       uuid    NOT NULL,
  member_id     uuid    NOT NULL,
  amount_kurus  bigint  NOT NULL,
  CONSTRAINT expense_payer_pk PRIMARY KEY (expense_id, member_id),
  CONSTRAINT expense_payer_expense_fk FOREIGN KEY (trip_id, expense_id)
    REFERENCES ledger.expense (trip_id, id) ON DELETE CASCADE,
  CONSTRAINT expense_payer_member_fk FOREIGN KEY (trip_id, member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT expense_payer_amount_ck CHECK (amount_kurus BETWEEN 1 AND 100000000)
);
CREATE INDEX expense_payer_member_idx ON ledger.expense_payer (trip_id, member_id);

INSERT INTO ledger.expense_payer (expense_id, trip_id, member_id, amount_kurus)
SELECT e.id, e.trip_id, e.payer_member_id, e.amount_kurus FROM ledger.expense e;
-- Ertelenmiş yabancı anahtar olayları şimdi işlenir; bekleyen olay varken aşağıdaki ALTER TABLE reddedilir (55006).
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;

-- §4.4: paylar toplamı = tutar, ödenenler toplamı = tutar ve `payer_member_id` en çok ödeyen.
CREATE OR REPLACE FUNCTION ledger.assert_expense_balanced(p_expense uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_amount bigint;
  v_deleted timestamptz;
  v_split text;
  v_payer uuid;
  v_sum numeric;
  v_count integer;
  v_bad integer;
  v_top uuid;
BEGIN
  SELECT e.amount_kurus, e.deleted_at, e.split_type, e.payer_member_id INTO v_amount, v_deleted, v_split, v_payer
    FROM ledger.expense e WHERE e.id = p_expense;
  IF NOT FOUND OR v_deleted IS NOT NULL THEN
    RETURN;
  END IF;
  SELECT coalesce(sum(s.amount_kurus), 0), count(*), count(*) FILTER (WHERE (v_split = 'shares') <> (s.weight IS NOT NULL))
    INTO v_sum, v_count, v_bad
    FROM ledger.expense_share s WHERE s.expense_id = p_expense;
  IF v_count = 0 OR v_sum <> v_amount OR v_bad > 0 THEN
    RAISE EXCEPTION 'expense shares do not balance' USING ERRCODE = '23514', CONSTRAINT = 'expense_shares_balanced_ck';
  END IF;
  SELECT coalesce(sum(p.amount_kurus), 0), (array_agg(p.member_id ORDER BY p.amount_kurus DESC, p.member_id))[1]
    INTO v_sum, v_top
    FROM ledger.expense_payer p WHERE p.expense_id = p_expense;
  IF v_sum <> v_amount OR v_top IS DISTINCT FROM v_payer THEN
    RAISE EXCEPTION 'expense payers do not balance' USING ERRCODE = '23514', CONSTRAINT = 'expense_payers_balanced_ck';
  END IF;
END
$$;
CREATE CONSTRAINT TRIGGER expense_payer_balanced AFTER INSERT OR UPDATE OR DELETE ON ledger.expense_payer
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger.expense_balanced_check();

-- Misafir birleştirmesi: kaynağın ödediği de hedefe geçer; ikisi aynı harcamayı ödediyse tutarlar toplanır ve en çok ödeyen
-- yeniden bulunur.
CREATE OR REPLACE FUNCTION ledger.trip_member_expenses_on_merge() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_expense record;
  v_source ledger.expense_share%ROWTYPE;
  v_paid bigint;
BEGIN
  FOR v_expense IN
    SELECT e.id, e.version FROM ledger.expense e
     WHERE e.trip_id = NEW.trip_id AND e.deleted_at IS NULL
       AND (e.created_by_member_id = NEW.id
            OR EXISTS (SELECT 1 FROM ledger.expense_payer p WHERE p.expense_id = e.id AND p.member_id = NEW.id)
            OR EXISTS (SELECT 1 FROM ledger.expense_share s WHERE s.expense_id = e.id AND s.member_id = NEW.id))
     ORDER BY e.id
     FOR UPDATE
  LOOP
    SELECT * INTO v_source FROM ledger.expense_share s WHERE s.expense_id = v_expense.id AND s.member_id = NEW.id;
    IF FOUND THEN
      IF EXISTS (SELECT 1 FROM ledger.expense_share s
                  WHERE s.expense_id = v_expense.id AND s.member_id = NEW.merged_into_member_id) THEN
        UPDATE ledger.expense_share s
           SET amount_kurus = s.amount_kurus + v_source.amount_kurus,
               weight = CASE WHEN s.weight IS NULL THEN NULL ELSE s.weight + v_source.weight END
         WHERE s.expense_id = v_expense.id AND s.member_id = NEW.merged_into_member_id;
        DELETE FROM ledger.expense_share s WHERE s.expense_id = v_expense.id AND s.member_id = NEW.id;
      ELSE
        UPDATE ledger.expense_share s SET member_id = NEW.merged_into_member_id
         WHERE s.expense_id = v_expense.id AND s.member_id = NEW.id;
      END IF;
    END IF;
    DELETE FROM ledger.expense_payer p WHERE p.expense_id = v_expense.id AND p.member_id = NEW.id
    RETURNING p.amount_kurus INTO v_paid;
    IF FOUND THEN
      INSERT INTO ledger.expense_payer AS p (expense_id, trip_id, member_id, amount_kurus)
      VALUES (v_expense.id, NEW.trip_id, NEW.merged_into_member_id, v_paid)
      ON CONFLICT (expense_id, member_id) DO UPDATE SET amount_kurus = p.amount_kurus + excluded.amount_kurus;
    END IF;
    UPDATE ledger.expense e
       SET payer_member_id = (SELECT p.member_id FROM ledger.expense_payer p WHERE p.expense_id = e.id
                               ORDER BY p.amount_kurus DESC, p.member_id LIMIT 1),
           created_by_member_id = CASE WHEN e.created_by_member_id = NEW.id THEN NEW.merged_into_member_id
                                       ELSE e.created_by_member_id END,
           version = e.version + 1
     WHERE e.id = v_expense.id;
    INSERT INTO ledger.expense_revision (expense_id, trip_id, revision_no, change_type, changed_by_member_id)
    VALUES (v_expense.id, NEW.trip_id, v_expense.version + 1, 'merge', NEW.merged_into_member_id);
  END LOOP;
  RETURN NULL;
END
$$;

ALTER TABLE ledger.expense_payer ENABLE ROW LEVEL SECURITY;
CREATE POLICY expense_payer_read ON ledger.expense_payer FOR SELECT TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]));
-- Ödeyen yalnız aktörün düzenleyebildiği etkin harcamaya yazılır ve silinir (paylarla aynı kural, 0032).
CREATE POLICY expense_payer_insert ON ledger.expense_payer FOR INSERT TO app_api
  WITH CHECK (EXISTS (SELECT 1 FROM ledger.expense e
                       WHERE e.id = expense_payer.expense_id AND e.trip_id = expense_payer.trip_id AND e.deleted_at IS NULL
                         AND (e.created_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[])
                              OR e.trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[]))));
CREATE POLICY expense_payer_delete ON ledger.expense_payer FOR DELETE TO app_api
  USING (EXISTS (SELECT 1 FROM ledger.expense e
                  WHERE e.id = expense_payer.expense_id AND e.trip_id = expense_payer.trip_id AND e.deleted_at IS NULL
                    AND (e.created_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[])
                         OR e.trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[]))));

-- Harcama bildirimi bölüşümdeki üyelere ve ödeyen olarak yazılan üyelere gider.
CREATE OR REPLACE FUNCTION ledger.notice_expense(p_expense uuid, p_kind text)
 RETURNS TABLE(member_id uuid, user_id uuid, trip_id uuid, trip_title text, description text, amount_kurus bigint, actor_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_kind NOT IN ('added', 'updated', 'deleted') THEN
    RAISE EXCEPTION 'unknown expense notice' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    WITH e AS (
      SELECT x.*, CASE p_kind WHEN 'added' THEN x.created_by_member_id WHEN 'updated' THEN x.updated_by_member_id
                              ELSE x.deleted_by_member_id END AS actor_id
        FROM ledger.expense x WHERE x.id = p_expense)
    SELECT m.id, m.user_id, e.trip_id, t.title, e.description, e.amount_kurus,
           CASE WHEN a.removed_at IS NULL THEN a.display_name ELSE 'Ayrılan üye' END
      FROM e
      JOIN trips.trip t ON t.id = e.trip_id AND t.deleted_at IS NULL
      JOIN trips.trip_member m ON m.trip_id = e.trip_id AND m.removed_at IS NULL
       AND (EXISTS (SELECT 1 FROM ledger.expense_share s WHERE s.expense_id = e.id AND s.member_id = m.id)
            OR EXISTS (SELECT 1 FROM ledger.expense_payer p WHERE p.expense_id = e.id AND p.member_id = m.id))
      LEFT JOIN trips.trip_member a ON a.id = e.actor_id
     WHERE m.id IS DISTINCT FROM e.actor_id
     ORDER BY m.id;
END
$function$;

-- Veri kopyası: kişinin her harcamada ödediği tutar.
CREATE OR REPLACE FUNCTION identity.data_export_document_v1(p_user uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET "TimeZone" TO 'UTC'
AS $function$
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
                 SELECT jsonb_agg(jsonb_build_object('expenseId', e.id, 'amountKurus', e.amount_kurus, 'paidKurus', p.amount_kurus,
                          'currency', e.currency, 'description', e.description, 'category', e.category,
                          'spentOn', e.spent_on, 'splitType', e.split_type, 'createdAt', e.created_at,
                          'deletedAt', e.deleted_at) ORDER BY e.spent_on, e.id)
                   FROM ledger.expense_payer p JOIN ledger.expense e ON e.id = p.expense_id
                  WHERE p.trip_id = t.id AND p.member_id = m.id), '[]'::jsonb),
               'expenseShares', COALESCE((
                 SELECT jsonb_agg(jsonb_build_object('expenseId', e.id, 'description', e.description,
                          'spentOn', e.spent_on, 'expenseAmountKurus', e.amount_kurus, 'shareKurus', s.amount_kurus,
                          'paidByMe', EXISTS (SELECT 1 FROM ledger.expense_payer p WHERE p.expense_id = e.id AND p.member_id = m.id)) ORDER BY e.spent_on, e.id)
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
$function$;

-- ---- 2. Borç bağlantısı ----
INSERT INTO platform.feature_flag (key, enabled, description, reason) VALUES
  ('ledger.settlement_link.enabled', true,
   'Üye borç durumunu uygulamasız bağlantıdan görür ve "Gönderdim" işaretler (LED-07). Kapatılınca açık bağlantılar da çalışmaz.',
   'Başlangıç değeri: açık (LED-07).');
INSERT INTO platform.config_version (kind, key, version, value, reason, changed_by_admin_id, changed_at)
SELECT 'flag', key, version, to_jsonb(enabled), reason, updated_by_admin_id, updated_at FROM platform.feature_flag
 WHERE key = 'ledger.settlement_link.enabled';

CREATE TABLE ledger.settlement_link (
  id                    uuid        NOT NULL DEFAULT uuidv7(),
  trip_id               uuid        NOT NULL REFERENCES trips.trip (id) ON DELETE CASCADE,
  member_id             uuid        NOT NULL,
  created_by_member_id  uuid        NOT NULL,
  token_hash            bytea       NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  expires_at            timestamptz NOT NULL DEFAULT now() + interval '14 days',
  last_used_at          timestamptz,
  revoked_at            timestamptz,
  revoked_by_member_id  uuid,
  CONSTRAINT settlement_link_pk PRIMARY KEY (id),
  CONSTRAINT settlement_link_token_uq UNIQUE (token_hash),
  CONSTRAINT settlement_link_member_fk FOREIGN KEY (trip_id, member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT settlement_link_creator_fk FOREIGN KEY (trip_id, created_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT settlement_link_revoker_fk FOREIGN KEY (trip_id, revoked_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT settlement_link_token_ck CHECK (octet_length(token_hash) = 32),
  CONSTRAINT settlement_link_expiry_ck CHECK (expires_at = created_at + interval '14 days'),
  CONSTRAINT settlement_link_revoked_ck CHECK ((revoked_at IS NULL) = (revoked_by_member_id IS NULL))
);
CREATE INDEX settlement_link_trip_idx ON ledger.settlement_link (trip_id, member_id, expires_at);
CREATE INDEX settlement_link_expires_idx ON ledger.settlement_link (expires_at);

-- Zamanlar veritabanı saatidir; satır yalnız kapatılır ya da kullanım anı yazılır. Üye başına en çok 5 etkin bağlantı.
CREATE FUNCTION ledger.settlement_link_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.revoked_at IS NOT NULL OR NEW.last_used_at IS NOT NULL THEN
      RAISE EXCEPTION 'new settlement link starts clean' USING ERRCODE = '23514', CONSTRAINT = 'settlement_link_insert_ck';
    END IF;
    NEW.created_at := now();
    NEW.expires_at := NEW.created_at + interval '14 days';
    PERFORM 1 FROM trips.trip t WHERE t.id = NEW.trip_id FOR NO KEY UPDATE;
    IF NOT EXISTS (SELECT 1 FROM trips.trip_member m WHERE m.id = NEW.member_id AND m.trip_id = NEW.trip_id AND m.removed_at IS NULL) THEN
      RAISE EXCEPTION 'settlement link needs an active member' USING ERRCODE = '23514', CONSTRAINT = 'settlement_link_active_member_ck';
    END IF;
    IF (SELECT count(*) FROM ledger.settlement_link x
         WHERE x.member_id = NEW.member_id AND x.trip_id = NEW.trip_id AND x.revoked_at IS NULL AND x.expires_at > now()) >= 5 THEN
      RAISE EXCEPTION 'settlement link limit reached' USING ERRCODE = '23514', CONSTRAINT = 'settlement_link_limit_ck';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.trip_id, NEW.member_id, NEW.created_by_member_id, NEW.token_hash, NEW.created_at, NEW.expires_at)
       IS DISTINCT FROM (OLD.id, OLD.trip_id, OLD.member_id, OLD.created_by_member_id, OLD.token_hash, OLD.created_at, OLD.expires_at)
     OR OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'settlement link is immutable' USING ERRCODE = '23514', CONSTRAINT = 'settlement_link_immutable_ck';
  END IF;
  IF NEW.revoked_at IS NOT NULL THEN
    NEW.revoked_at := now();
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION ledger.settlement_link_guard() FROM PUBLIC;
CREATE TRIGGER settlement_link_guard BEFORE INSERT OR UPDATE ON ledger.settlement_link
  FOR EACH ROW EXECUTE FUNCTION ledger.settlement_link_guard();

-- Kimliksiz ucun tek okuma yolu: token özeti → plan, üye ve üyenin hesabı. Geçersizlik nedeni dönmez (tek tip 404).
CREATE FUNCTION ledger.use_settlement_link(p_hash bytea)
RETURNS TABLE (link_id uuid, trip_id uuid, member_id uuid, user_id uuid, created_by_member_id uuid, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  RETURN QUERY
    UPDATE ledger.settlement_link l SET last_used_at = now()
      FROM trips.trip_member m
      JOIN trips.trip t ON t.id = m.trip_id AND t.deleted_at IS NULL
      LEFT JOIN identity.app_user u ON u.id = m.user_id
     WHERE l.token_hash = p_hash AND l.revoked_at IS NULL AND l.expires_at > now()
       AND m.id = l.member_id AND m.trip_id = l.trip_id AND m.removed_at IS NULL
       AND (m.user_id IS NULL OR u.status = 'active')
       AND EXISTS (SELECT 1 FROM trips.trip_member c WHERE c.id = l.created_by_member_id AND c.removed_at IS NULL)
    RETURNING l.id, l.trip_id, l.member_id, m.user_id, l.created_by_member_id, l.expires_at;
END
$$;
REVOKE ALL ON FUNCTION ledger.use_settlement_link(bytea) FROM PUBLIC;

ALTER TABLE ledger.settlement_link ENABLE ROW LEVEL SECURITY;
-- Organizatörler bütün bağlantıları, üye kendi açtığını ve kendisi için açılanı görür ve kapatır.
CREATE POLICY settlement_link_read ON ledger.settlement_link FOR SELECT TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[])
         OR (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[])
             AND (created_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[])
                  OR member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]))));
CREATE POLICY settlement_link_insert ON ledger.settlement_link FOR INSERT TO app_api
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[])
              AND created_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]));
CREATE POLICY settlement_link_revoke ON ledger.settlement_link FOR UPDATE TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[])
         OR (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[])
             AND (created_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[])
                  OR member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]))))
  WITH CHECK (revoked_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]));

-- Destek ekranı: planın etkin borç bağlantısı sayısı.
CREATE OR REPLACE FUNCTION trips.admin_support_trip(p_session_id uuid, p_trip uuid, p_request_id text, p_peer_ip inet)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid := identity.admin_actor_with_role(p_session_id, ARRAY['support', 'admin']);
  v_out jsonb;
BEGIN
  SELECT jsonb_build_object('id', t.id, 'title', t.title, 'status', t.status, 'createdAt', t.created_at, 'version', t.version,
      'expenseCount', (SELECT count(*) FROM ledger.expense e WHERE e.trip_id = t.id AND e.deleted_at IS NULL),
      'settlementLinkCount', (SELECT count(*) FROM ledger.settlement_link l WHERE l.trip_id = t.id AND l.revoked_at IS NULL AND l.expires_at > now()),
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
$function$;

-- Saklama: süresi biten bağlantı 30 gün sonra silinir (Varsayım; 41 §15).
ALTER FUNCTION platform.retention_step(text, integer) RENAME TO retention_step_0080;
REVOKE ALL ON FUNCTION platform.retention_step_0080(text, integer) FROM PUBLIC, app_worker;
CREATE FUNCTION platform.retention_step(p_step text, p_batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET lock_timeout = '5s' AS $$
DECLARE
  n integer;
BEGIN
  IF p_step IS DISTINCT FROM 'settlement_link' THEN
    RETURN platform.retention_step_0080(p_step, p_batch);
  END IF;
  IF p_batch IS NULL OR p_batch < 1 OR p_batch > 5000 THEN
    RAISE EXCEPTION 'batch must be between 1 and 5000' USING ERRCODE = '22023';
  END IF;
  DELETE FROM ledger.settlement_link l
   WHERE l.id IN (SELECT x.id FROM ledger.settlement_link x
                   WHERE x.expires_at < now() - interval '30 days'
                   ORDER BY x.expires_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$$;
REVOKE ALL ON FUNCTION platform.retention_step(text, integer) FROM PUBLIC;
CREATE OR REPLACE FUNCTION platform.retention_steps()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT ARRAY[
    'otp_challenge', 'oidc_attempt', 'device_link_code', 'ledger_export', 'session', 'refresh_token_family',
    'data_export_request', 'waitlist_invited', 'notification', 'email_outbox_address', 'email_outbox_row',
    'idempotency_key', 'outbox', 'processed_event', 'travel_time_cache', 'ai_budget_counter',
    'outbound_click_anonymize', 'partitions', 'marketing_unsubscribe_token',
    'admin_oidc_attempt', 'admin_session', 'job_run', 'admin_password_attempt',
    'admin_password_reset', 'admin_registration', 'admin_phone_challenge', 'sms_outbox', 'admin_social_attempt', 'waitlist_removed', 'support_deletion', 'settlement_link']::text[]
$function$;

-- migrate:down
CREATE OR REPLACE FUNCTION platform.retention_steps()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT ARRAY[
    'otp_challenge', 'oidc_attempt', 'device_link_code', 'ledger_export', 'session', 'refresh_token_family',
    'data_export_request', 'waitlist_invited', 'notification', 'email_outbox_address', 'email_outbox_row',
    'idempotency_key', 'outbox', 'processed_event', 'travel_time_cache', 'ai_budget_counter',
    'outbound_click_anonymize', 'partitions', 'marketing_unsubscribe_token',
    'admin_oidc_attempt', 'admin_session', 'job_run', 'admin_password_attempt',
    'admin_password_reset', 'admin_registration', 'admin_phone_challenge', 'sms_outbox', 'admin_social_attempt', 'waitlist_removed', 'support_deletion']::text[]
$function$;
DROP FUNCTION platform.retention_step(text, integer);
ALTER FUNCTION platform.retention_step_0080(text, integer) RENAME TO retention_step;
GRANT EXECUTE ON FUNCTION platform.retention_step(text, integer) TO app_worker;
CREATE OR REPLACE FUNCTION trips.admin_support_trip(p_session_id uuid, p_trip uuid, p_request_id text, p_peer_ip inet)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
$function$;
DROP FUNCTION ledger.use_settlement_link(bytea);
DROP TABLE ledger.settlement_link;
DROP FUNCTION ledger.settlement_link_guard();
ALTER TABLE platform.config_version DISABLE TRIGGER config_version_immutable;
DELETE FROM platform.config_version WHERE key = 'ledger.settlement_link.enabled';
ALTER TABLE platform.config_version ENABLE TRIGGER config_version_immutable;
DELETE FROM platform.feature_flag WHERE key = 'ledger.settlement_link.enabled';
CREATE OR REPLACE FUNCTION identity.data_export_document_v1(p_user uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET "TimeZone" TO 'UTC'
AS $function$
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
$function$;
CREATE OR REPLACE FUNCTION ledger.notice_expense(p_expense uuid, p_kind text)
 RETURNS TABLE(member_id uuid, user_id uuid, trip_id uuid, trip_title text, description text, amount_kurus bigint, actor_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_kind NOT IN ('added', 'updated', 'deleted') THEN
    RAISE EXCEPTION 'unknown expense notice' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    WITH e AS (
      SELECT x.*, CASE p_kind WHEN 'added' THEN x.created_by_member_id WHEN 'updated' THEN x.updated_by_member_id
                              ELSE x.deleted_by_member_id END AS actor_id
        FROM ledger.expense x WHERE x.id = p_expense)
    SELECT m.id, m.user_id, e.trip_id, t.title, e.description, e.amount_kurus,
           CASE WHEN a.removed_at IS NULL THEN a.display_name ELSE 'Ayrılan üye' END
      FROM e
      JOIN trips.trip t ON t.id = e.trip_id AND t.deleted_at IS NULL
      JOIN ledger.expense_share s ON s.expense_id = e.id
      JOIN trips.trip_member m ON m.id = s.member_id AND m.removed_at IS NULL
      LEFT JOIN trips.trip_member a ON a.id = e.actor_id
     WHERE m.id IS DISTINCT FROM e.actor_id
     ORDER BY m.id;
END
$function$;
CREATE OR REPLACE FUNCTION ledger.trip_member_expenses_on_merge()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_expense record;
  v_source ledger.expense_share%ROWTYPE;
BEGIN
  FOR v_expense IN
    SELECT e.id, e.version FROM ledger.expense e
     WHERE e.trip_id = NEW.trip_id AND e.deleted_at IS NULL
       AND (e.payer_member_id = NEW.id OR e.created_by_member_id = NEW.id
            OR EXISTS (SELECT 1 FROM ledger.expense_share s WHERE s.expense_id = e.id AND s.member_id = NEW.id))
     ORDER BY e.id
     FOR UPDATE
  LOOP
    SELECT * INTO v_source FROM ledger.expense_share s WHERE s.expense_id = v_expense.id AND s.member_id = NEW.id;
    IF FOUND THEN
      IF EXISTS (SELECT 1 FROM ledger.expense_share s
                  WHERE s.expense_id = v_expense.id AND s.member_id = NEW.merged_into_member_id) THEN
        UPDATE ledger.expense_share s
           SET amount_kurus = s.amount_kurus + v_source.amount_kurus,
               weight = CASE WHEN s.weight IS NULL THEN NULL ELSE s.weight + v_source.weight END
         WHERE s.expense_id = v_expense.id AND s.member_id = NEW.merged_into_member_id;
        DELETE FROM ledger.expense_share s WHERE s.expense_id = v_expense.id AND s.member_id = NEW.id;
      ELSE
        UPDATE ledger.expense_share s SET member_id = NEW.merged_into_member_id
         WHERE s.expense_id = v_expense.id AND s.member_id = NEW.id;
      END IF;
    END IF;
    UPDATE ledger.expense e
       SET payer_member_id = CASE WHEN e.payer_member_id = NEW.id THEN NEW.merged_into_member_id ELSE e.payer_member_id END,
           created_by_member_id = CASE WHEN e.created_by_member_id = NEW.id THEN NEW.merged_into_member_id
                                       ELSE e.created_by_member_id END,
           version = e.version + 1
     WHERE e.id = v_expense.id;
    INSERT INTO ledger.expense_revision (expense_id, trip_id, revision_no, change_type, changed_by_member_id)
    VALUES (v_expense.id, NEW.trip_id, v_expense.version + 1, 'merge', NEW.merged_into_member_id);
  END LOOP;
  RETURN NULL;
END
$function$;
CREATE OR REPLACE FUNCTION ledger.assert_expense_balanced(p_expense uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_amount bigint;
  v_deleted timestamptz;
  v_split text;
  v_sum numeric;
  v_count integer;
  v_bad integer;
BEGIN
  SELECT e.amount_kurus, e.deleted_at, e.split_type INTO v_amount, v_deleted, v_split
    FROM ledger.expense e WHERE e.id = p_expense;
  IF NOT FOUND OR v_deleted IS NOT NULL THEN
    RETURN;
  END IF;
  SELECT coalesce(sum(s.amount_kurus), 0), count(*), count(*) FILTER (WHERE (v_split = 'shares') <> (s.weight IS NOT NULL))
    INTO v_sum, v_count, v_bad
    FROM ledger.expense_share s WHERE s.expense_id = p_expense;
  IF v_count = 0 OR v_sum <> v_amount OR v_bad > 0 THEN
    RAISE EXCEPTION 'expense shares do not balance' USING ERRCODE = '23514', CONSTRAINT = 'expense_shares_balanced_ck';
  END IF;
END
$function$;
DROP TABLE ledger.expense_payer;

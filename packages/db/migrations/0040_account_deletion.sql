-- migrate:up
-- Hesap silme (ACC-05; PRD §6.5; 41 §15.2 hesap silme akışı, §3 `identity.deletion_request`; SES-04, DAT, AZ-01).
-- - Talep: hesap `pending_deletion` olur, kalıcı silme 14 gün sonraya planlanır, bütün oturumlar hemen biter. Kimlik
--   parametreyle gelmez; aktör bağlamından (`app.actor_kind = 'user'`, `app.user_id`) okunur.
-- - Geri alma: 14 gün dolmadan, yeniden giriş yapan kullanıcı. Süre dolduktan sonra geri alınmaz.
-- - Kalıcı silme (worker): tek transaction. Bir adım başarısız olursa hiçbir şey silinmez, iş sonraki çalışmada
--   baştan dener (yarım silme yok). Sıra FK'lerden gelir: üyelikler anonimleşmeden ve IBAN silinmeden hesap satırı
--   silinemez (RESTRICT).
-- - Plan üyelikleri "Silinmiş üye" adıyla kalır, hesap bağı kopar; harcama ve transferler üye kimliği üzerinden
--   bozulmadan kalır. Etkin üyelik ayrılmayla aynı kuralla biter (oylar silinir, GRP-14 AC3; kısıt kaydı silinir).
-- - Organizatörlük (PRD §6.5): ortak organizatöre, yoksa en eski kayıtlı üyeye geçer. Kayıtlı üye yoksa plan 30 gün
--   sonra silinmek üzere işaretlenir; plan silme işi (`trips.purge_due_trips`) de bu migration'da.
-- - Silme kaydı yalnız kimlik taşır ve en az 3 yıl kalır (Yönetmelik md. 7(3); 41 §15).

CREATE TABLE identity.deletion_request (
  id            uuid        NOT NULL DEFAULT uuidv7(),
  subject_type  text        NOT NULL,
  subject_id    uuid        NOT NULL,
  status        text        NOT NULL DEFAULT 'scheduled',
  requested_at  timestamptz NOT NULL DEFAULT now(),
  effective_at  timestamptz NOT NULL,
  steps         jsonb       NOT NULL DEFAULT '{}',
  purged_at     timestamptz,
  cancelled_at  timestamptz,
  CONSTRAINT deletion_request_pk PRIMARY KEY (id),
  CONSTRAINT deletion_request_subject_ck CHECK (subject_type IN ('user', 'trip')),
  CONSTRAINT deletion_request_status_ck CHECK (status IN ('scheduled', 'cancelled', 'purging', 'purged', 'failed')),
  CONSTRAINT deletion_request_effective_ck CHECK (effective_at >= requested_at),
  CONSTRAINT deletion_request_steps_ck CHECK (jsonb_typeof(steps) = 'object' AND pg_column_size(steps) <= 2048),
  CONSTRAINT deletion_request_purged_ck CHECK ((status = 'purged') = (purged_at IS NOT NULL)),
  CONSTRAINT deletion_request_cancelled_ck CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);
-- Konu başına tek açık talep.
CREATE UNIQUE INDEX deletion_request_open_uq ON identity.deletion_request (subject_type, subject_id)
  WHERE status IN ('scheduled', 'purging');
CREATE INDEX deletion_request_subject_idx ON identity.deletion_request (subject_type, subject_id, requested_at DESC);
-- Uygulama rollerinin tabloya yetkisi yok; yalnız aşağıdaki fonksiyonlar yazar.
ALTER TABLE identity.deletion_request ENABLE ROW LEVEL SECURITY;

-- Hesap silmede tıklama kayıtlarındaki hesap bağı kopar; bölümlü tabloda tarama yerine indeks.
CREATE INDEX outbound_click_user_idx ON outbound.outbound_click (user_id) WHERE user_id IS NOT NULL;

-- deleteMe (AC1, AC3): silme 14 gün sonraya planlanır, oturumlar hemen biter. Bekleyen hesapta tekrar çağrı aynı
-- tarihi döner (`already`); oturumlar yine biter (yanıt çerezleri siler). Askıdaki ya da olmayan hesap `unavailable`.
CREATE FUNCTION identity.request_account_deletion()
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
REVOKE ALL ON FUNCTION identity.request_account_deletion() FROM PUBLIC;

-- restoreMe (AC1): bekleme süresi dolmadıysa hesap etkin olur, talep iptal edilir. `not_pending` ya da `expired`.
CREATE FUNCTION identity.restore_account() RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_user uuid;
  v_user_row identity.app_user%ROWTYPE;
BEGIN
  IF current_setting('app.actor_kind', true) IS DISTINCT FROM 'user' THEN
    RAISE EXCEPTION 'user actor required' USING ERRCODE = '42501';
  END IF;
  v_user := nullif(current_setting('app.user_id', true), '')::uuid;
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'user actor required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_user_row FROM identity.app_user u WHERE u.id = v_user FOR UPDATE;
  IF NOT FOUND OR v_user_row.status <> 'pending_deletion' THEN
    RETURN 'not_pending';
  END IF;
  IF v_user_row.deletion_effective_at <= now() THEN
    RETURN 'expired';
  END IF;
  UPDATE identity.deletion_request r SET status = 'cancelled', cancelled_at = now()
   WHERE r.subject_type = 'user' AND r.subject_id = v_user AND r.status = 'scheduled';
  UPDATE identity.app_user u
     SET status = 'active', deletion_requested_at = NULL, deletion_effective_at = NULL,
         updated_at = now(), version = u.version + 1
   WHERE u.id = v_user;
  RETURN 'restored';
END
$$;
REVOKE ALL ON FUNCTION identity.restore_account() FROM PUBLIC;

-- worker: silme zamanı gelen hesaplar (en eski önce, en çok 100).
CREATE FUNCTION identity.due_account_deletions(p_limit integer) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT u.id FROM identity.app_user u
   WHERE u.status = 'pending_deletion' AND u.deletion_effective_at <= now()
   ORDER BY u.deletion_effective_at, u.id
   LIMIT least(greatest(coalesce(p_limit, 1), 1), 100);
$$;
REVOKE ALL ON FUNCTION identity.due_account_deletions(integer) FROM PUBLIC;

-- worker: kalıcı silme (41 §15.2). Zamanı gelmemiş, geri alınmış ya da silinmiş hesapta satır dönmez (idempotent).
-- Dönen satırlar: talep kimliği ve organizatörlüğü el değiştiren ya da silinmek üzere işaretlenen planlar, silinecekse
-- silme anı (yoksa plan sütunları boş tek satır).
CREATE FUNCTION identity.purge_account(p_user uuid)
RETURNS TABLE (request_id uuid, trip_id uuid, trip_outcome text, trip_purge_after timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_user_row identity.app_user%ROWTYPE;
  v_req uuid;
  v_m record;
  v_next uuid;
  v_next_role text;
  v_trips uuid[] := '{}';
  v_kinds text[] := '{}';
  v_purges timestamptz[] := '{}';
  v_purge timestamptz;
BEGIN
  SELECT * INTO v_user_row FROM identity.app_user u WHERE u.id = p_user FOR UPDATE;
  IF NOT FOUND OR v_user_row.status <> 'pending_deletion' OR v_user_row.deletion_effective_at > now() THEN
    RETURN;
  END IF;
  SELECT r.id INTO v_req FROM identity.deletion_request r
   WHERE r.subject_type = 'user' AND r.subject_id = p_user AND r.status = 'scheduled' FOR UPDATE;
  IF v_req IS NULL THEN
    -- Talep kaydı olmadan bekleyen hesap (elle değişiklik): silme yine kayıt altına alınır (md. 7(3)).
    INSERT INTO identity.deletion_request (subject_type, subject_id, requested_at, effective_at)
    VALUES ('user', p_user, least(v_user_row.deletion_requested_at, v_user_row.deletion_effective_at),
            v_user_row.deletion_effective_at)
    RETURNING id INTO v_req;
  END IF;

  -- trips: etkin üyelikler. Kilit sırası end_membership ile aynı: önce plan, sonra üyeler kimlik sırasıyla.
  FOR v_m IN
    SELECT m.id, m.trip_id, m.role FROM trips.trip_member m
     WHERE m.user_id = p_user AND m.removed_at IS NULL
     ORDER BY m.trip_id
  LOOP
    PERFORM 1 FROM trips.trip t WHERE t.id = v_m.trip_id FOR UPDATE;
    PERFORM 1 FROM trips.trip_member m WHERE m.trip_id = v_m.trip_id AND m.removed_at IS NULL ORDER BY m.id FOR UPDATE;
    IF v_m.role = 'organizer' THEN
      -- PRD §6.5: ortak organizatör, yoksa en eski kayıtlı üye. Silinmeyi bekleyen hesap ancak başka aday yoksa.
      v_next := NULL;
      v_next_role := NULL;
      SELECT m.id, m.role INTO v_next, v_next_role
        FROM trips.trip_member m
        JOIN identity.app_user u ON u.id = m.user_id
       WHERE m.trip_id = v_m.trip_id AND m.removed_at IS NULL AND m.id <> v_m.id
         AND m.role IN ('co_organizer', 'member') AND u.status IN ('active', 'pending_deletion')
       ORDER BY (u.status = 'active') DESC, (m.role = 'co_organizer') DESC, m.joined_at, m.id
       LIMIT 1;
      IF v_next IS NOT NULL THEN
        UPDATE trips.trip_member m SET role = 'organizer', version = m.version + 1, updated_at = now()
         WHERE m.id = v_next;
        IF v_next_role = 'co_organizer' THEN
          UPDATE trips.trip t SET co_organizer_count = t.co_organizer_count - 1 WHERE t.id = v_m.trip_id;
        END IF;
        v_trips := v_trips || v_m.trip_id;
        v_kinds := v_kinds || 'transferred'::text;
        v_purges := array_append(v_purges, NULL::timestamptz);
      ELSE
        UPDATE trips.trip t SET purge_after = coalesce(t.purge_after, now() + interval '30 days')
         WHERE t.id = v_m.trip_id AND t.deleted_at IS NULL
        RETURNING t.purge_after INTO v_purge;
        INSERT INTO identity.deletion_request (subject_type, subject_id, effective_at)
        SELECT 'trip', t.id, t.purge_after FROM trips.trip t
         WHERE t.id = v_m.trip_id AND t.purge_after IS NOT NULL AND t.deleted_at IS NULL
        ON CONFLICT DO NOTHING;
        v_trips := v_trips || v_m.trip_id;
        v_kinds := v_kinds || 'purge_scheduled'::text;
        v_purges := v_purges || v_purge;
      END IF;
    END IF;
    UPDATE trips.trip_member m
       SET removed_at = now(), removal_kind = 'account_deleted', version = m.version + 1, updated_at = now()
     WHERE m.id = v_m.id;
    UPDATE trips.trip t
       SET active_member_count = t.active_member_count - 1,
           co_organizer_count = t.co_organizer_count - CASE WHEN v_m.role = 'co_organizer' THEN 1 ELSE 0 END,
           booking_owner_member_id = CASE WHEN t.booking_owner_member_id = v_m.id THEN NULL ELSE t.booking_owner_member_id END,
           version = t.version + 1
     WHERE t.id = v_m.trip_id;
    DELETE FROM trips.member_constraint c WHERE c.member_id = v_m.id;
  END LOOP;
  -- AC2: bütün üyelikler (eskiden ayrılanlar dahil) "Silinmiş üye"; hesap bağı kopar.
  UPDATE trips.trip_member m
     SET user_id = NULL, display_name = 'Silinmiş üye', anonymized_at = now(), version = m.version + 1, updated_at = now()
   WHERE m.user_id = p_user;
  UPDATE trips.trip t SET created_by_user_id = NULL WHERE t.created_by_user_id = p_user;

  -- ledger: IBAN (AC2). Harcama, pay ve transfer satırları üye kimliğiyle kalır.
  DELETE FROM ledger.payout_info p WHERE p.user_id = p_user;

  -- notifications: kutu, push cihazları ve gönderilmemiş e-postalar.
  DELETE FROM notifications.notification n WHERE n.recipient_user_id = p_user;
  DELETE FROM notifications.device_token d WHERE d.user_id = p_user;
  IF v_user_row.email_normalized IS NOT NULL THEN
    DELETE FROM notifications.email_outbox e WHERE e.to_address = v_user_row.email_normalized;
  END IF;

  -- radar: aramalar (önerileri CASCADE ile). outbound: tıklamanın hesap bağı. catalog: bildirimi yapan hesap.
  DELETE FROM radar.radar_search s WHERE s.user_id = p_user;
  UPDATE outbound.outbound_click c SET user_id = NULL WHERE c.user_id = p_user;
  UPDATE catalog.report r SET reporter_user_id = NULL WHERE r.reporter_user_id = p_user;

  -- identity: idempotency yanıtları, giriş kodları, hesap. Oturumlar ve kayıtlı çıkış noktaları CASCADE; davet
  -- kullanımı hesapsız kalır. Rıza kayıtları ekle-yalnızdır ve yalnız kimlik taşır; denetim kaydı da öyle (41 §15.2).
  DELETE FROM platform.idempotency_key k WHERE k.actor_kind = 'user' AND k.actor_id = p_user;
  IF v_user_row.email_normalized IS NOT NULL THEN
    DELETE FROM identity.otp_challenge o WHERE o.email_normalized = v_user_row.email_normalized;
  END IF;
  DELETE FROM identity.app_user u WHERE u.id = p_user;

  UPDATE identity.deletion_request r
     SET status = 'purged', purged_at = now(),
         steps = jsonb_build_object('trips', now(), 'ledger', now(), 'notifications', now(), 'radar', now(),
                                    'outbound', now(), 'catalog', now(), 'identity', now())
   WHERE r.id = v_req;

  IF cardinality(v_trips) = 0 THEN
    RETURN QUERY SELECT v_req, NULL::uuid, NULL::text, NULL::timestamptz;
  ELSE
    RETURN QUERY SELECT v_req, x.trip_id, x.kind, x.purge_at FROM unnest(v_trips, v_kinds, v_purges) AS x(trip_id, kind, purge_at);
  END IF;
END
$$;
REVOKE ALL ON FUNCTION identity.purge_account(uuid) FROM PUBLIC;

-- worker: silinme zamanı gelen planlar (PRD §6.5 organizatörsüz plan; 41 §15 saklama). Bir çağrı en çok
-- `p_batch` plan siler; her plan bu transaction'da tümüyle gider. Silinen plan sayısını döner.
CREATE FUNCTION trips.purge_due_trips(p_batch integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_trip record;
  v_members uuid[];
  v_count integer := 0;
BEGIN
  FOR v_trip IN
    SELECT t.id, t.purge_after FROM trips.trip t
     WHERE t.purge_after IS NOT NULL AND t.purge_after <= now()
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
REVOKE ALL ON FUNCTION trips.purge_due_trips(integer) FROM PUBLIC;

-- migrate:down
DROP FUNCTION trips.purge_due_trips(integer);
DROP FUNCTION identity.purge_account(uuid);
DROP FUNCTION identity.due_account_deletions(integer);
DROP FUNCTION identity.restore_account();
DROP FUNCTION identity.request_account_deletion();
DROP INDEX outbound.outbound_click_user_idx;
DROP TABLE identity.deletion_request;

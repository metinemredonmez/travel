-- Misafir birleştirme ve cihaz bağlama kodu (GRP-14 ikinci parça; ACC-04 AC2; PRD §6.5; 41 §3.2
-- `identity.device_link_code`, §3.6 `trips.member_merge_request`, §10.4; 43-openapi proposeMemberMerge,
-- acceptMemberMerge, claimGuestMembership `allowMerge`, createDeviceLinkCode, linkDeviceWithCode;
-- AZ-01, AZ-04, AUT-02, AUT-03, BUS-01, BUS-02, SES-02, SES-04).
-- - Birleştirme yalnız dar fonksiyonlarla yazılır; api'nin istek tablosuna yazma yetkisi yoktur. Aktör transaction'ın
--   RLS bağlamından okunur.
--   - `trips.propose_member_merge`: organizatör ya da ortak organizatör önerir (48 saat). Bu aşamada veri taşınmaz.
--   - `trips.accept_member_merge`: yalnız önerinin kaynak ya da hedef üyesi onaylar; öneren onaylayamaz (organizatör bir
--     misafiri kendine tek başına birleştiremez; 31 J-15).
--   - `trips.merge_self_email`: kaynak misafir, `guest_merge` kodunu bu transaction'da tüketmiş olmalı; doğrulanan
--     adres hedefin doğrulanmış misafir adresi ya da hedef hesabın adresi olmalı.
--   - `trips.merge_guest_into_account`: hesap planda zaten üyeyken bu tarayıcıdaki misafir kaydı hesabın üyeliğine
--     birleşir (claim `allowMerge`). Misafir çerezinin bu tarayıcıda olduğunu uygulama denetler.
--   - Ortak uygulama `trips.apply_member_merge` (api çalıştıramaz): kısıt ve RSVP taşınır, rezervasyon sorumlusu
--     hedefe geçer, kaynak `merged` olarak kapanır, kaynağın bekleyen diğer önerileri iptal olur. Oy, harcama, transfer
--     ve öğe taşıma o tablolar gelince bu fonksiyona eklenecek (GRP-06+, ledger).
-- - Süresi dolan ya da üyesi ayrılan öneri tembel kapanır: yeni öneri ya da onay sırasında `expired` / `cancelled`.
-- - Cihaz bağlama kodu (`identity.device_link_code`): yalnız misafir üyeye, onun geçerli oturumundan; 10 dakika, tek
--   kullanım, üyenin tek açık kodu. Sunucuda pepper'lı HMAC'i saklanır. Tüketim koşullu güncellemeyle (BUS-02).
--   Kimliksiz bağlama ucunun planı ve üyeyi denetlemesi `trips.device_link_target_ok` ile (RLS dışı evet/hayır).

-- migrate:up

CREATE TABLE trips.member_merge_request (
  id                     uuid        NOT NULL DEFAULT uuidv7(),
  trip_id                uuid        NOT NULL REFERENCES trips.trip (id) ON DELETE CASCADE,
  source_member_id       uuid        NOT NULL,
  target_member_id       uuid        NOT NULL,
  method                 text        NOT NULL,
  proposed_by_member_id  uuid        NOT NULL,
  status                 text        NOT NULL DEFAULT 'pending',
  accepted_by_member_id  uuid,
  email_verified_at      timestamptz,
  decided_at             timestamptz,
  expires_at             timestamptz NOT NULL,
  applied_at             timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  version                integer     NOT NULL DEFAULT 1,
  CONSTRAINT member_merge_request_pk PRIMARY KEY (id),
  CONSTRAINT member_merge_request_trip_id_uq UNIQUE (trip_id, id),
  CONSTRAINT member_merge_request_source_fk FOREIGN KEY (trip_id, source_member_id)
    REFERENCES trips.trip_member (trip_id, id) ON DELETE CASCADE,
  CONSTRAINT member_merge_request_target_fk FOREIGN KEY (trip_id, target_member_id)
    REFERENCES trips.trip_member (trip_id, id) ON DELETE CASCADE,
  CONSTRAINT member_merge_request_proposer_fk FOREIGN KEY (trip_id, proposed_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) ON DELETE CASCADE,
  CONSTRAINT member_merge_request_accepter_fk FOREIGN KEY (trip_id, accepted_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) ON DELETE CASCADE,
  CONSTRAINT member_merge_request_distinct_ck CHECK (target_member_id <> source_member_id),
  -- `guest_claim`: hesap planda zaten üyeyken misafir kaydını hesaba bağlama (ACC-04 AC2).
  CONSTRAINT member_merge_request_method_ck CHECK (method IN ('organizer_proposal', 'self_email', 'guest_claim')),
  CONSTRAINT member_merge_request_status_ck CHECK (status IN ('pending', 'accepted', 'rejected', 'cancelled', 'expired')),
  CONSTRAINT member_merge_request_accepter_ck CHECK (
    accepted_by_member_id IS NULL OR accepted_by_member_id IN (source_member_id, target_member_id)),
  CONSTRAINT member_merge_request_accepted_ck CHECK ((status = 'accepted') = (accepted_by_member_id IS NOT NULL)),
  -- Öneren kendi önerisini onaylayamaz (organizatör hedefse onay kaynaktan gelir).
  CONSTRAINT member_merge_request_self_accept_ck CHECK (
    method <> 'organizer_proposal' OR accepted_by_member_id IS DISTINCT FROM proposed_by_member_id),
  CONSTRAINT member_merge_request_email_ck CHECK (method <> 'self_email' OR email_verified_at IS NOT NULL),
  CONSTRAINT member_merge_request_decided_ck CHECK ((status = 'pending') = (decided_at IS NULL)),
  CONSTRAINT member_merge_request_expiry_ck CHECK (expires_at <= created_at + interval '72 hours'),
  CONSTRAINT member_merge_request_applied_ck CHECK ((applied_at IS NOT NULL) = (status = 'accepted')),
  CONSTRAINT member_merge_request_version_ck CHECK (version >= 1)
);
-- Bir kaynak için tek açık öneri.
CREATE UNIQUE INDEX member_merge_request_pending_uq ON trips.member_merge_request (trip_id, source_member_id)
  WHERE status = 'pending';
CREATE INDEX member_merge_request_target_ix ON trips.member_merge_request (target_member_id) WHERE status = 'pending';

-- Okuma (AZ-02): planın organizatörleri ve önerinin kaynak ya da hedef üyesi. Yazma yalnız fonksiyonlarla.
ALTER TABLE trips.member_merge_request ENABLE ROW LEVEL SECURITY;
CREATE POLICY member_merge_request_read ON trips.member_merge_request FOR SELECT TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[])
         OR source_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[])
         OR target_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]));

-- Birleştirmenin kendisi. Çağıran fonksiyon planı, isteği ve iki üyeyi kilitlemiş, kuralları denetlemiş olmalı.
-- api çalıştıramaz (EXECUTE yok); yalnız aşağıdaki SECURITY DEFINER fonksiyonlar çağırır.
CREATE FUNCTION trips.apply_member_merge(p_trip uuid, p_source uuid, p_target uuid, p_request uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_source trips.trip_member%ROWTYPE;
  v_target trips.trip_member%ROWTYPE;
BEGIN
  SELECT * INTO v_source FROM trips.trip_member m WHERE m.id = p_source AND m.trip_id = p_trip;
  SELECT * INTO v_target FROM trips.trip_member m WHERE m.id = p_target AND m.trip_id = p_trip;
  IF v_source.id IS NULL OR v_target.id IS NULL OR v_source.removed_at IS NOT NULL OR v_target.removed_at IS NOT NULL
     OR v_source.role <> 'guest' OR v_source.id = v_target.id THEN
    RAISE EXCEPTION 'birleştirme ön koşulu sağlanmadı' USING ERRCODE = '23514', CONSTRAINT = 'member_merge_precondition';
  END IF;
  -- Kısıt: hedefte yoksa kaynağınki taşınır; varsa kaynağınki silinir (kişisel veri tutulmaz).
  IF EXISTS (SELECT 1 FROM trips.member_constraint c WHERE c.member_id = p_target) THEN
    DELETE FROM trips.member_constraint c WHERE c.member_id = p_source;
  ELSE
    UPDATE trips.member_constraint c SET member_id = p_target, updated_at = now(), version = c.version + 1
     WHERE c.member_id = p_source;
  END IF;
  -- RSVP: hedef henüz yanıt vermediyse kaynağın yanıtı ve lojistiği geçer; yoksa hedefinki kalır (Varsayım).
  UPDATE trips.trip_member m
     SET rsvp = CASE WHEN v_target.rsvp = 'pending' AND v_source.rsvp <> 'pending' THEN v_source.rsvp ELSE m.rsvp END,
         pets_count = CASE WHEN v_target.rsvp = 'pending' AND v_source.rsvp <> 'pending' THEN v_source.pets_count ELSE m.pets_count END,
         pets_size = CASE WHEN v_target.rsvp = 'pending' AND v_source.rsvp <> 'pending' THEN v_source.pets_size ELSE m.pets_size END,
         car_seats = CASE WHEN v_target.rsvp = 'pending' AND v_source.rsvp <> 'pending' THEN v_source.car_seats ELSE m.car_seats END,
         updated_at = now(), version = m.version + 1
   WHERE m.id = p_target;
  UPDATE trips.trip_member m
     SET removed_at = now(), removal_kind = 'merged', merged_into_member_id = p_target,
         updated_at = now(), version = m.version + 1
   WHERE m.id = p_source;
  UPDATE trips.trip t
     SET active_member_count = t.active_member_count - 1,
         booking_owner_member_id = CASE WHEN t.booking_owner_member_id = p_source THEN p_target ELSE t.booking_owner_member_id END,
         version = t.version + 1
   WHERE t.id = p_trip;
  -- Kaynak artık yok: onu içeren diğer bekleyen öneriler iptal.
  UPDATE trips.member_merge_request r
     SET status = 'cancelled', decided_at = now(), version = r.version + 1
   WHERE r.trip_id = p_trip AND r.status = 'pending' AND r.id IS DISTINCT FROM p_request
     AND (r.source_member_id = p_source OR r.target_member_id = p_source);
END $$;
REVOKE ALL ON FUNCTION trips.apply_member_merge(uuid, uuid, uuid, uuid) FROM PUBLIC;

-- Aktörün bu plandaki etkin üyeliği (kullanıcı ya da misafir bağlamı); yoksa NULL. Kilitlemez.
CREATE FUNCTION trips.actor_member_in(p_trip uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT m.id
    FROM trips.trip_member m
   WHERE m.trip_id = p_trip AND m.removed_at IS NULL
     AND ((current_setting('app.actor_kind', true) = 'user'
           AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)
       OR (current_setting('app.actor_kind', true) = 'guest' AND m.role = 'guest'
           AND m.id = nullif(current_setting('app.guest_member_id', true), '')::uuid));
$$;
REVOKE ALL ON FUNCTION trips.actor_member_in(uuid) FROM PUBLIC;

CREATE FUNCTION trips.propose_member_merge(p_source uuid, p_target uuid)
RETURNS TABLE (outcome text, request_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_trip uuid;
  v_actor_id uuid;
  v_actor trips.trip_member%ROWTYPE;
  v_source trips.trip_member%ROWTYPE;
  v_target trips.trip_member%ROWTYPE;
  v_id uuid;
BEGIN
  IF current_setting('app.actor_kind', true) IS DISTINCT FROM 'user' AND current_setting('app.actor_kind', true) IS DISTINCT FROM 'guest' THEN
    RAISE EXCEPTION 'birleştirme yalnız üye bağlamında' USING ERRCODE = '42501';
  END IF;
  SELECT m.trip_id INTO v_trip FROM trips.trip_member m WHERE m.id = p_source;
  IF v_trip IS NULL THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid;
    RETURN;
  END IF;
  PERFORM 1 FROM trips.trip t WHERE t.id = v_trip AND t.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid;
    RETURN;
  END IF;
  v_actor_id := trips.actor_member_in(v_trip);
  PERFORM 1 FROM trips.trip_member m
   WHERE m.trip_id = v_trip AND m.id IN (p_source, p_target, v_actor_id) ORDER BY m.id FOR UPDATE;
  SELECT * INTO v_actor FROM trips.trip_member m WHERE m.id = v_actor_id AND m.removed_at IS NULL;
  SELECT * INTO v_source FROM trips.trip_member m WHERE m.id = p_source;
  SELECT * INTO v_target FROM trips.trip_member m WHERE m.id = p_target AND m.trip_id = v_trip;
  IF v_actor.id IS NULL OR v_source.removed_at IS NOT NULL OR v_target.id IS NULL OR v_target.removed_at IS NOT NULL THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid;
    RETURN;
  END IF;
  IF v_actor.role NOT IN ('organizer', 'co_organizer') THEN
    RETURN QUERY SELECT 'forbidden'::text, NULL::uuid;
    RETURN;
  END IF;
  IF v_source.id = v_target.id THEN
    RETURN QUERY SELECT 'same'::text, NULL::uuid;
    RETURN;
  END IF;
  IF v_source.role <> 'guest' THEN
    RETURN QUERY SELECT 'source_not_guest'::text, NULL::uuid;
    RETURN;
  END IF;
  -- Tembel kapanış: süresi dolmuş ya da hedefi ayrılmış bekleyen öneri yeni öneriyi engellemez.
  UPDATE trips.member_merge_request r
     SET status = CASE WHEN r.expires_at <= now() THEN 'expired' ELSE 'cancelled' END,
         decided_at = now(), version = r.version + 1
   WHERE r.trip_id = v_trip AND r.source_member_id = p_source AND r.status = 'pending'
     AND (r.expires_at <= now()
          OR EXISTS (SELECT 1 FROM trips.trip_member m WHERE m.id = r.target_member_id AND m.removed_at IS NOT NULL));
  IF EXISTS (SELECT 1 FROM trips.member_merge_request r
              WHERE r.trip_id = v_trip AND r.source_member_id = p_source AND r.status = 'pending') THEN
    RETURN QUERY SELECT 'pending_exists'::text, NULL::uuid;
    RETURN;
  END IF;
  INSERT INTO trips.member_merge_request (trip_id, source_member_id, target_member_id, method, proposed_by_member_id, expires_at)
  VALUES (v_trip, p_source, p_target, 'organizer_proposal', v_actor.id, now() + interval '48 hours')
  RETURNING id INTO v_id;
  RETURN QUERY SELECT 'created'::text, v_id;
END $$;
REVOKE ALL ON FUNCTION trips.propose_member_merge(uuid, uuid) FROM PUBLIC;

CREATE FUNCTION trips.accept_member_merge(p_request uuid, p_version integer)
RETURNS TABLE (outcome text, trip_id uuid, source_member_id uuid, target_member_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_trip uuid;
  v_actor_id uuid;
  v_req trips.member_merge_request%ROWTYPE;
  v_source trips.trip_member%ROWTYPE;
  v_target trips.trip_member%ROWTYPE;
BEGIN
  IF current_setting('app.actor_kind', true) IS DISTINCT FROM 'user' AND current_setting('app.actor_kind', true) IS DISTINCT FROM 'guest' THEN
    RAISE EXCEPTION 'birleştirme yalnız üye bağlamında' USING ERRCODE = '42501';
  END IF;
  SELECT r.trip_id INTO v_trip FROM trips.member_merge_request r WHERE r.id = p_request;
  IF v_trip IS NULL THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  -- Sıra: plan, istek, üyeler kimlik sırasıyla.
  PERFORM 1 FROM trips.trip t WHERE t.id = v_trip AND t.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  SELECT * INTO v_req FROM trips.member_merge_request r WHERE r.id = p_request FOR UPDATE;
  v_actor_id := trips.actor_member_in(v_trip);
  PERFORM 1 FROM trips.trip_member m
   WHERE m.trip_id = v_trip AND m.id IN (v_req.source_member_id, v_req.target_member_id) ORDER BY m.id FOR UPDATE;
  IF v_actor_id IS NULL THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  IF v_actor_id NOT IN (v_req.source_member_id, v_req.target_member_id) OR v_actor_id = v_req.proposed_by_member_id THEN
    RETURN QUERY SELECT 'forbidden'::text, v_trip, v_req.source_member_id, v_req.target_member_id;
    RETURN;
  END IF;
  IF v_req.status <> 'pending' THEN
    RETURN QUERY SELECT 'not_pending'::text, v_trip, v_req.source_member_id, v_req.target_member_id;
    RETURN;
  END IF;
  SELECT * INTO v_source FROM trips.trip_member m WHERE m.id = v_req.source_member_id;
  SELECT * INTO v_target FROM trips.trip_member m WHERE m.id = v_req.target_member_id;
  IF v_req.expires_at <= now() OR v_source.removed_at IS NOT NULL OR v_target.removed_at IS NOT NULL THEN
    UPDATE trips.member_merge_request r
       SET status = CASE WHEN v_req.expires_at <= now() THEN 'expired' ELSE 'cancelled' END,
           decided_at = now(), version = r.version + 1
     WHERE r.id = v_req.id;
    RETURN QUERY SELECT CASE WHEN v_req.expires_at <= now() THEN 'expired' ELSE 'cancelled' END::text,
                        v_trip, v_req.source_member_id, v_req.target_member_id;
    RETURN;
  END IF;
  IF v_req.version <> p_version THEN
    RETURN QUERY SELECT 'version_conflict'::text, v_trip, v_req.source_member_id, v_req.target_member_id;
    RETURN;
  END IF;
  PERFORM trips.apply_member_merge(v_trip, v_req.source_member_id, v_req.target_member_id, v_req.id);
  UPDATE trips.member_merge_request r
     SET status = 'accepted', accepted_by_member_id = v_actor_id, decided_at = now(), applied_at = now(),
         version = r.version + 1
   WHERE r.id = v_req.id;
  RETURN QUERY SELECT 'accepted'::text, v_trip, v_req.source_member_id, v_req.target_member_id;
END $$;
REVOKE ALL ON FUNCTION trips.accept_member_merge(uuid, integer) FROM PUBLIC;

-- Kaynak misafir e-posta koduyla kendisi birleştirir. Kod (`guest_merge`, kaynağa bağlı) bu transaction'da
-- tüketilmiş olmalı: `consumed_at = now()` aynı transaction'ın zamanıdır. Kodun doğruluğu uygulamada (pepper).
CREATE FUNCTION trips.merge_self_email(p_target uuid, p_challenge uuid)
RETURNS TABLE (outcome text, request_id uuid, trip_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_guest uuid := nullif(current_setting('app.guest_member_id', true), '')::uuid;
  v_trip uuid;
  v_source trips.trip_member%ROWTYPE;
  v_target trips.trip_member%ROWTYPE;
  v_email text;
  v_account text;
  v_id uuid;
BEGIN
  IF current_setting('app.actor_kind', true) IS DISTINCT FROM 'guest' OR v_guest IS NULL THEN
    RAISE EXCEPTION 'e-postayla birleştirme yalnız misafir bağlamında' USING ERRCODE = '42501';
  END IF;
  SELECT m.trip_id INTO v_trip FROM trips.trip_member m WHERE m.id = v_guest;
  PERFORM 1 FROM trips.trip t WHERE t.id = v_trip AND t.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  PERFORM 1 FROM trips.trip_member m WHERE m.trip_id = v_trip AND m.id IN (v_guest, p_target) ORDER BY m.id FOR UPDATE;
  SELECT * INTO v_source FROM trips.trip_member m WHERE m.id = v_guest AND m.role = 'guest' AND m.removed_at IS NULL;
  SELECT * INTO v_target FROM trips.trip_member m WHERE m.id = p_target AND m.trip_id = v_trip AND m.removed_at IS NULL;
  IF v_source.id IS NULL OR v_target.id IS NULL THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  IF v_source.id = v_target.id THEN
    RETURN QUERY SELECT 'same'::text, NULL::uuid, v_trip;
    RETURN;
  END IF;
  SELECT c.email_normalized INTO v_email
    FROM identity.otp_challenge c
   WHERE c.id = p_challenge AND c.purpose = 'guest_merge' AND c.trip_member_id = v_source.id AND c.consumed_at = now();
  IF v_email IS NULL THEN
    RETURN QUERY SELECT 'code_invalid'::text, NULL::uuid, v_trip;
    RETURN;
  END IF;
  IF v_target.user_id IS NOT NULL THEN
    SELECT u.email_normalized INTO v_account FROM identity.app_user u WHERE u.id = v_target.user_id;
  END IF;
  IF NOT ((v_target.role = 'guest' AND v_target.guest_email_verified_at IS NOT NULL AND v_target.guest_email_normalized = v_email)
          OR (v_account IS NOT NULL AND v_account = v_email)) THEN
    RETURN QUERY SELECT 'email_mismatch'::text, NULL::uuid, v_trip;
    RETURN;
  END IF;
  -- Kaynağın bekleyen önerisi bu birleştirmeyle anlamını yitirir.
  UPDATE trips.member_merge_request r
     SET status = 'cancelled', decided_at = now(), version = r.version + 1
   WHERE r.trip_id = v_trip AND r.status = 'pending' AND r.source_member_id = v_source.id;
  INSERT INTO trips.member_merge_request (trip_id, source_member_id, target_member_id, method, proposed_by_member_id, status,
                                          accepted_by_member_id, email_verified_at, decided_at, expires_at, applied_at)
  VALUES (v_trip, v_source.id, v_target.id, 'self_email', v_source.id, 'accepted', v_source.id, now(), now(), now(), now())
  RETURNING id INTO v_id;
  PERFORM trips.apply_member_merge(v_trip, v_source.id, v_target.id, v_id);
  RETURN QUERY SELECT 'merged'::text, v_id, v_trip;
END $$;
REVOKE ALL ON FUNCTION trips.merge_self_email(uuid, uuid) FROM PUBLIC;

-- Hesap planda zaten üyeyken bu tarayıcıdaki misafir kaydı hesabın üyeliğine birleşir (ACC-04 AC2, `allowMerge`).
CREATE FUNCTION trips.merge_guest_into_account(p_guest uuid)
RETURNS TABLE (outcome text, request_id uuid, trip_id uuid, target_member_id uuid, target_role text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_user uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  v_status text;
  v_trip uuid;
  v_source trips.trip_member%ROWTYPE;
  v_target trips.trip_member%ROWTYPE;
  v_id uuid;
BEGIN
  IF current_setting('app.actor_kind', true) IS DISTINCT FROM 'user' OR v_user IS NULL THEN
    RAISE EXCEPTION 'hesaba birleştirme yalnız kullanıcı bağlamında' USING ERRCODE = '42501';
  END IF;
  SELECT u.status INTO v_status FROM identity.app_user u WHERE u.id = v_user;
  IF v_status IS DISTINCT FROM 'active' THEN
    RETURN QUERY SELECT 'account_inactive'::text, NULL::uuid, NULL::uuid, NULL::uuid, NULL::text;
    RETURN;
  END IF;
  SELECT m.trip_id INTO v_trip FROM trips.trip_member m WHERE m.id = p_guest;
  PERFORM 1 FROM trips.trip t WHERE t.id = v_trip AND t.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'unavailable'::text, NULL::uuid, NULL::uuid, NULL::uuid, NULL::text;
    RETURN;
  END IF;
  PERFORM 1 FROM trips.trip_member m
   WHERE m.trip_id = v_trip AND (m.id = p_guest OR (m.user_id = v_user AND m.removed_at IS NULL)) ORDER BY m.id FOR UPDATE;
  SELECT * INTO v_source FROM trips.trip_member m WHERE m.id = p_guest;
  IF v_source.removed_at IS NOT NULL THEN
    RETURN QUERY SELECT 'unavailable'::text, NULL::uuid, v_trip, NULL::uuid, NULL::text;
    RETURN;
  END IF;
  IF v_source.role <> 'guest' THEN
    RETURN QUERY SELECT 'already_claimed'::text, NULL::uuid, v_trip, NULL::uuid, NULL::text;
    RETURN;
  END IF;
  SELECT * INTO v_target FROM trips.trip_member m WHERE m.trip_id = v_trip AND m.user_id = v_user AND m.removed_at IS NULL;
  IF v_target.id IS NULL THEN
    RETURN QUERY SELECT 'not_member'::text, NULL::uuid, v_trip, NULL::uuid, NULL::text;
    RETURN;
  END IF;
  UPDATE trips.member_merge_request r
     SET status = 'cancelled', decided_at = now(), version = r.version + 1
   WHERE r.trip_id = v_trip AND r.status = 'pending' AND r.source_member_id = v_source.id;
  INSERT INTO trips.member_merge_request (trip_id, source_member_id, target_member_id, method, proposed_by_member_id, status,
                                          accepted_by_member_id, decided_at, expires_at, applied_at)
  VALUES (v_trip, v_source.id, v_target.id, 'guest_claim', v_target.id, 'accepted', v_source.id, now(), now(), now())
  RETURNING id INTO v_id;
  PERFORM trips.apply_member_merge(v_trip, v_source.id, v_target.id, v_id);
  RETURN QUERY SELECT 'merged'::text, v_id, v_trip, v_target.id, v_target.role;
END $$;
REVOKE ALL ON FUNCTION trips.merge_guest_into_account(uuid) FROM PUBLIC;

-- `guest_merge` kodu yalnız adres planda başka bir etkin üyenin doğrulanmış misafir adresi ya da hesap adresiyse
-- gönderilir (guest_rejoin ile aynı ilke; yanıt değişmez, varlık sızmaz).
CREATE FUNCTION trips.guest_merge_email_matches(p_source uuid, p_email text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1
      FROM trips.trip_member s
      JOIN trips.trip t ON t.id = s.trip_id AND t.deleted_at IS NULL
      JOIN trips.trip_member m ON m.trip_id = s.trip_id AND m.id <> s.id AND m.removed_at IS NULL
      LEFT JOIN identity.app_user u ON u.id = m.user_id
     WHERE s.id = p_source AND s.role = 'guest' AND s.removed_at IS NULL
       AND ((m.role = 'guest' AND m.guest_email_verified_at IS NOT NULL AND m.guest_email_normalized = p_email)
            OR u.email_normalized = p_email));
$$;
REVOKE ALL ON FUNCTION trips.guest_merge_email_matches(uuid, text) FROM PUBLIC;

-- Kimliksiz bağlama ucu: plan bağlanabilir durumda ve üye etkin misafir mi (RLS dışı; yalnız evet/hayır).
CREATE FUNCTION trips.device_link_target_ok(p_trip uuid, p_member uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1
      FROM trips.trip_member m
      JOIN trips.trip t ON t.id = m.trip_id
     WHERE m.id = p_member AND m.trip_id = p_trip AND m.role = 'guest' AND m.removed_at IS NULL
       AND t.deleted_at IS NULL AND t.status IN ('draft', 'planning', 'decided', 'completed'));
$$;
REVOKE ALL ON FUNCTION trips.device_link_target_ok(uuid, uuid) FROM PUBLIC;

CREATE TABLE identity.device_link_code (
  id                     uuid        NOT NULL DEFAULT uuidv7(),
  purpose                text        NOT NULL DEFAULT 'guest_device_link',
  trip_id                uuid        NOT NULL,
  member_id              uuid        NOT NULL,
  code_hmac              bytea       NOT NULL,
  pepper_version         smallint    NOT NULL,
  created_by_session_id  uuid        NOT NULL REFERENCES identity.session (id) ON DELETE CASCADE,
  created_at             timestamptz NOT NULL DEFAULT now(),
  expires_at             timestamptz NOT NULL,
  consumed_at            timestamptz,
  consumed_session_id    uuid        REFERENCES identity.session (id) ON DELETE CASCADE,
  revoked_at             timestamptz,
  CONSTRAINT device_link_code_pk PRIMARY KEY (id),
  CONSTRAINT device_link_code_purpose_ck CHECK (purpose = 'guest_device_link'),
  CONSTRAINT device_link_code_hmac_ck CHECK (octet_length(code_hmac) = 32),
  CONSTRAINT device_link_code_pepper_ck CHECK (pepper_version >= 1),
  CONSTRAINT device_link_code_expiry_ck CHECK (expires_at > created_at AND expires_at <= created_at + interval '10 minutes'),
  CONSTRAINT device_link_code_consumed_ck CHECK ((consumed_at IS NULL) = (consumed_session_id IS NULL)),
  CONSTRAINT device_link_code_final_ck CHECK (consumed_at IS NULL OR revoked_at IS NULL)
);
CREATE UNIQUE INDEX device_link_code_open_uq ON identity.device_link_code (trip_id, code_hmac)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;
CREATE INDEX device_link_code_member_ix ON identity.device_link_code (member_id) WHERE consumed_at IS NULL AND revoked_at IS NULL;

-- Ekleme: kod etkin misafir üyeye ve o üyenin geçerli misafir oturumundan üretilir. Güncelleme: yalnız tüketim ya da
-- iptal, bir kez (ikinci bariyer; sütun izinleri de bunu sınırlar).
CREATE FUNCTION identity.device_link_code_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT trips.guest_member_is_active(NEW.trip_id, NEW.member_id)
       OR NOT EXISTS (SELECT 1 FROM identity.session s
                       WHERE s.id = NEW.created_by_session_id AND s.kind = 'guest' AND s.guest_member_id = NEW.member_id
                         AND s.guest_trip_id = NEW.trip_id AND s.revoked_at IS NULL
                         AND s.idle_expires_at > now() AND s.absolute_expires_at > now()) THEN
      RAISE EXCEPTION 'bağlama kodu etkin misafir üyenin geçerli oturumundan üretilir'
        USING ERRCODE = '23514', CONSTRAINT = 'device_link_code_owner_ck';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.purpose IS DISTINCT FROM OLD.purpose OR NEW.trip_id IS DISTINCT FROM OLD.trip_id
     OR NEW.member_id IS DISTINCT FROM OLD.member_id OR NEW.code_hmac IS DISTINCT FROM OLD.code_hmac
     OR NEW.pepper_version IS DISTINCT FROM OLD.pepper_version OR NEW.created_by_session_id IS DISTINCT FROM OLD.created_by_session_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
     OR (OLD.consumed_at IS NOT NULL AND (NEW.consumed_at IS DISTINCT FROM OLD.consumed_at
                                         OR NEW.consumed_session_id IS DISTINCT FROM OLD.consumed_session_id))
     OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at) THEN
    RAISE EXCEPTION 'bağlama kodunun değişmez alanı güncellenemez' USING ERRCODE = '23514', CONSTRAINT = 'device_link_code_immutable_ck';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION identity.device_link_code_guard() FROM PUBLIC;
CREATE TRIGGER device_link_code_guard BEFORE INSERT OR UPDATE ON identity.device_link_code
  FOR EACH ROW EXECUTE FUNCTION identity.device_link_code_guard();

-- migrate:down
DROP TABLE identity.device_link_code;
DROP FUNCTION identity.device_link_code_guard();
DROP FUNCTION trips.device_link_target_ok(uuid, uuid);
DROP FUNCTION trips.guest_merge_email_matches(uuid, text);
DROP FUNCTION trips.merge_guest_into_account(uuid);
DROP FUNCTION trips.merge_self_email(uuid, uuid);
DROP FUNCTION trips.accept_member_merge(uuid, integer);
DROP FUNCTION trips.propose_member_merge(uuid, uuid);
DROP FUNCTION trips.actor_member_in(uuid);
DROP FUNCTION trips.apply_member_merge(uuid, uuid, uuid, uuid);
DROP TABLE trips.member_merge_request;

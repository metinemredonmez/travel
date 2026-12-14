-- Grup planı çekirdeği (GRP-C, GRP-01; PRD §6.1–6.3, Ek A.9; 41 §3.6, §5, §10).
-- - trips.trip: plan kökü. Durum yalnız izinli geçişlerle değişir; geçiş kuralı veritabanında da zorlanır (BUS-01,
--   ikinci bariyer). Zaman damgaları (decided_at, archived_at, cancelled_at) ve `updated_at` tetikleyiciyle kurulur;
--   api bu sütunlara yazamaz.
-- - trips.trip_member: plan bazlı rol (organizer, co_organizer, member, guest). Bir planda tek etkin organizatör
--   (ertelenmiş EXCLUDE). Kullanıcı başına en çok 20 aktif plan: organizatörü olduğu `draft`, `planning`, `decided`
--   planlar (GRP-01 AC3); eşzamanlı oluşturmada da tetikleyici kullanıcı satırını kilitleyerek sayar.
-- - trips.member_constraint: üyenin kısıtları. Yalnız üyenin kendisi yazar (politika). Okuma görünümleri
--   (`v_member_constraint_self`, `v_member_constraint_peer`) kısıt ucuyla (GRP-05) gelir.
-- - trips.poll, trips.poll_option: tarih ve plan oylaması. Bu dilimde yalnız Radar planından açılışın ilk
--   seçenekleri yazılır (GRP-01 AC1); oylama uçları GRP-06/07'de.
-- - trips.trip_status_transition: durum geçişi kaydı (PRD §6.3); yalnız eklenir.
-- - Satır düzeyi güvenlik (41 §5.2–5.4, AZ-02): kapsam aktörün etkin üyesi olduğu planlar. Plan oluşturmada aktör
--   henüz üye değildir: `app.creating_trip_id` bağlamı yalnız uygulamanın ürettiği yeni kimliğe ve yalnız
--   organizatör satırına izin verir.
-- - 41 §3.6'dan sapmalar (aynı turda belgeye işlendi):
--   * `trip.anonymous_votes` eklendi: spec'teki `settings.anonymousVotes` için plan geneli tercih. Açıldıktan sonra
--     kapanmaz; açılınca açık oylamalar da anonim olur (GRP-06 AC5; S-20 satırı güncellendi).
--   * `trip.current_decision_id` ve `trip_member.joined_via_invite_id` için bileşik FK, hedef tablolar gelince
--     eklenir (trip_decision GRP-08, trip_invite GRP-02). Sütunlar şimdiden var; api ikisine de yazamaz.

-- migrate:up
CREATE SCHEMA trips AUTHORIZATION migrator;

CREATE TABLE trips.trip (
  id                       uuid        NOT NULL,
  title                    text        NOT NULL,
  description              text,
  status                   text        NOT NULL DEFAULT 'draft',
  members_can_add_options  boolean     NOT NULL DEFAULT false,
  anonymous_votes          boolean     NOT NULL DEFAULT false,
  region_hint_id           uuid        REFERENCES catalog.region (id),
  date_window              daterange,
  current_decision_id      uuid,
  booking_owner_member_id  uuid,
  created_by_user_id       uuid,
  active_member_count      smallint    NOT NULL DEFAULT 0,
  max_members              smallint    NOT NULL DEFAULT 30,
  co_organizer_count       smallint    NOT NULL DEFAULT 0,
  decided_at               timestamptz,
  completed_at             timestamptz,
  archived_at              timestamptz,
  cancelled_at             timestamptz,
  cancel_reason            text,
  deleted_at               timestamptz,
  purge_after              timestamptz,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  version                  integer     NOT NULL DEFAULT 1,
  CONSTRAINT trip_pk PRIMARY KEY (id),
  CONSTRAINT trip_title_ck CHECK (
    char_length(title) BETWEEN 3 AND 80 AND title IS NFC NORMALIZED AND title = btrim(title)),
  CONSTRAINT trip_description_ck CHECK (
    description IS NULL OR (char_length(description) BETWEEN 1 AND 1000 AND description IS NFC NORMALIZED)),
  CONSTRAINT trip_status_ck CHECK (status IN ('draft', 'planning', 'decided', 'completed', 'archived', 'cancelled')),
  CONSTRAINT trip_decision_ck CHECK (
    status NOT IN ('decided', 'completed', 'archived') OR current_decision_id IS NOT NULL),
  CONSTRAINT trip_window_ck CHECK (
    date_window IS NULL OR (NOT isempty(date_window) AND lower_inc(date_window) AND NOT upper_inf(date_window)
                            AND upper(date_window) - lower(date_window) <= 31)),
  CONSTRAINT trip_members_ck CHECK (max_members BETWEEN 2 AND 50 AND active_member_count BETWEEN 0 AND max_members),
  CONSTRAINT trip_co_organizers_ck CHECK (co_organizer_count BETWEEN 0 AND 3),
  CONSTRAINT trip_cancel_ck CHECK (
    (status = 'cancelled') = (cancelled_at IS NOT NULL)
    AND (cancel_reason IS NULL OR (status = 'cancelled' AND char_length(cancel_reason) BETWEEN 1 AND 280))),
  CONSTRAINT trip_archived_ck CHECK ((status = 'archived') = (archived_at IS NOT NULL)),
  CONSTRAINT trip_version_ck CHECK (version >= 1)
);
CREATE INDEX trip_status_updated_idx ON trips.trip (status, updated_at);
CREATE INDEX trip_purge_idx ON trips.trip (purge_after) WHERE purge_after IS NOT NULL;
CREATE INDEX trip_decided_idx ON trips.trip (status) WHERE status = 'decided';

CREATE TABLE trips.trip_member (
  id                       uuid        NOT NULL,
  trip_id                  uuid        NOT NULL REFERENCES trips.trip (id) ON DELETE CASCADE,
  user_id                  uuid        REFERENCES identity.app_user (id) ON DELETE RESTRICT,
  display_name             text        NOT NULL,
  role                     text        NOT NULL,
  rsvp                     text        NOT NULL DEFAULT 'pending',
  pets_count               smallint    NOT NULL DEFAULT 0,
  pets_size                text,
  car_seats                smallint,
  guest_email_normalized   text,
  guest_email_verified_at  timestamptz,
  joined_via_invite_id     uuid,
  joined_at                timestamptz NOT NULL DEFAULT now(),
  removed_at               timestamptz,
  removal_kind             text,
  removed_by_member_id     uuid,
  merged_into_member_id    uuid,
  anonymized_at            timestamptz,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  version                  integer     NOT NULL DEFAULT 1,
  CONSTRAINT trip_member_pk PRIMARY KEY (id),
  CONSTRAINT trip_member_trip_id_uq UNIQUE (trip_id, id),
  CONSTRAINT trip_member_name_ck CHECK (
    char_length(display_name) BETWEEN 2 AND 40 AND display_name IS NFC NORMALIZED AND display_name = btrim(display_name)),
  CONSTRAINT trip_member_role_ck CHECK (role IN ('organizer', 'co_organizer', 'member', 'guest')),
  CONSTRAINT trip_member_rsvp_ck CHECK (rsvp IN ('pending', 'going', 'maybe', 'not_going')),
  CONSTRAINT trip_member_pets_ck CHECK (
    pets_count BETWEEN 0 AND 5 AND (pets_size IS NULL OR pets_size IN ('small', 'medium', 'large'))),
  CONSTRAINT trip_member_seats_ck CHECK (car_seats IS NULL OR car_seats BETWEEN 0 AND 8),
  CONSTRAINT trip_member_guest_email_ck CHECK (role = 'guest' OR guest_email_normalized IS NULL),
  CONSTRAINT trip_member_guest_user_ck CHECK (role <> 'guest' OR user_id IS NULL),
  CONSTRAINT trip_member_account_ck CHECK (role = 'guest' OR user_id IS NOT NULL OR anonymized_at IS NOT NULL),
  CONSTRAINT trip_member_removal_ck CHECK (
    (removed_at IS NULL) = (removal_kind IS NULL)
    AND (removal_kind IS NULL OR removal_kind IN ('left', 'removed', 'merged', 'account_deleted'))),
  CONSTRAINT trip_member_merge_ck CHECK (
    (merged_into_member_id IS NOT NULL) = (removal_kind IS NOT DISTINCT FROM 'merged')
    AND merged_into_member_id IS DISTINCT FROM id),
  -- Üyeye bağlı bileşik anahtarlar COMMIT'te denetlenir: plan silinince (saklama sonu) üyeler ve iki kat
  -- aşağıdaki satırlar (oylama → seçenek) aynı ifadede CASCADE ile gider; anlık denetim zincirin ortasında çalışıp
  -- silmeyi reddederdi. Tek başına üye silmek yine reddedilir (COMMIT'te).
  CONSTRAINT trip_member_removed_by_fk FOREIGN KEY (trip_id, removed_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT trip_member_merged_into_fk FOREIGN KEY (trip_id, merged_into_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT trip_member_version_ck CHECK (version >= 1),
  -- Bir planda tek etkin organizatör; sahiplik devri tek transaction'da iki satırı günceller (41 §4.7).
  CONSTRAINT trip_member_one_organizer_ex EXCLUDE USING btree (trip_id WITH =)
    WHERE (role = 'organizer' AND removed_at IS NULL) DEFERRABLE INITIALLY DEFERRED
);
-- Bir hesap bir planda tek etkin üyelik.
CREATE UNIQUE INDEX trip_member_user_uq ON trips.trip_member (trip_id, user_id)
  WHERE user_id IS NOT NULL AND removed_at IS NULL;
CREATE INDEX trip_member_user_idx ON trips.trip_member (user_id) WHERE removed_at IS NULL;
CREATE INDEX trip_member_trip_idx ON trips.trip_member (trip_id) WHERE removed_at IS NULL;

ALTER TABLE trips.trip
  ADD CONSTRAINT trip_booking_owner_fk FOREIGN KEY (id, booking_owner_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY IMMEDIATE;

CREATE TABLE trips.member_constraint (
  member_id            uuid        NOT NULL,
  trip_id              uuid        NOT NULL,
  origin_cell_id       bigint,
  district_id          uuid        REFERENCES geo.district (id),
  district_name        text,
  max_drive_minutes    smallint,
  budget_pp_max_kurus  bigint,
  budget_mode          text,
  required_tags        text[]      NOT NULL DEFAULT '{}',
  preferred_tags       text[]      NOT NULL DEFAULT '{}',
  updated_at           timestamptz NOT NULL DEFAULT now(),
  version              integer     NOT NULL DEFAULT 1,
  CONSTRAINT member_constraint_pk PRIMARY KEY (member_id),
  CONSTRAINT member_constraint_member_fk FOREIGN KEY (trip_id, member_id)
    REFERENCES trips.trip_member (trip_id, id) ON DELETE CASCADE,
  -- Yalnız H3 r8 hücresi (mod 1, çözünürlük 8); ham koordinat saklanmaz (İL-10).
  CONSTRAINT member_constraint_cell_ck CHECK (
    origin_cell_id IS NULL OR (((origin_cell_id >> 59) & 15) = 1 AND ((origin_cell_id >> 52) & 15) = 8)),
  CONSTRAINT member_constraint_district_ck CHECK (district_name IS NULL OR char_length(district_name) BETWEEN 1 AND 60),
  CONSTRAINT member_constraint_drive_ck CHECK (
    max_drive_minutes IS NULL OR (max_drive_minutes BETWEEN 30 AND 240 AND max_drive_minutes % 15 = 0)),
  CONSTRAINT member_constraint_budget_ck CHECK (
    (budget_mode IS NULL) = (budget_pp_max_kurus IS NULL)
    AND (budget_mode IS NULL OR budget_mode IN ('strict', 'flexible'))
    AND (budget_pp_max_kurus IS NULL OR budget_pp_max_kurus BETWEEN 0 AND 10000000)),
  CONSTRAINT member_constraint_tags_ck CHECK (
    cardinality(required_tags) <= 8 AND cardinality(preferred_tags) <= 8
    AND array_position(required_tags, NULL) IS NULL AND array_position(preferred_tags, NULL) IS NULL),
  CONSTRAINT member_constraint_version_ck CHECK (version >= 1)
);
CREATE INDEX member_constraint_trip_idx ON trips.member_constraint (trip_id);

CREATE TABLE trips.trip_status_transition (
  id               uuid        NOT NULL DEFAULT uuidv7(),
  trip_id          uuid        NOT NULL REFERENCES trips.trip (id) ON DELETE CASCADE,
  from_status      text        NOT NULL,
  to_status        text        NOT NULL,
  actor_kind       text        NOT NULL,
  actor_member_id  uuid,
  reason           text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT trip_status_transition_pk PRIMARY KEY (id),
  CONSTRAINT trip_status_transition_actor_fk FOREIGN KEY (trip_id, actor_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT trip_status_transition_status_ck CHECK (
    from_status IN ('draft', 'planning', 'decided', 'completed', 'archived', 'cancelled')
    AND to_status IN ('draft', 'planning', 'decided', 'completed', 'archived', 'cancelled')
    AND from_status <> to_status),
  CONSTRAINT trip_status_transition_actor_ck CHECK (
    actor_kind IN ('member', 'system') AND (actor_kind = 'member') = (actor_member_id IS NOT NULL)),
  -- `decided → planning` gerekçesiz olamaz (PRD §6.3).
  CONSTRAINT trip_status_transition_reason_ck CHECK (
    (reason IS NULL OR char_length(reason) BETWEEN 1 AND 280)
    AND (from_status <> 'decided' OR to_status <> 'planning' OR reason IS NOT NULL))
);
CREATE INDEX trip_status_transition_trip_idx ON trips.trip_status_transition (trip_id, created_at);

CREATE TABLE trips.poll (
  id                    uuid        NOT NULL,
  trip_id               uuid        NOT NULL REFERENCES trips.trip (id) ON DELETE CASCADE,
  type                  text        NOT NULL,
  status                text        NOT NULL DEFAULT 'open',
  anonymous             boolean     NOT NULL DEFAULT false,
  closes_at             timestamptz,
  closed_at             timestamptz,
  closed_by             text,
  closed_by_member_id   uuid,
  created_by_member_id  uuid        NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  version               integer     NOT NULL DEFAULT 1,
  CONSTRAINT poll_pk PRIMARY KEY (id),
  CONSTRAINT poll_trip_id_uq UNIQUE (trip_id, id),
  CONSTRAINT poll_id_type_uq UNIQUE (id, type),
  CONSTRAINT poll_type_ck CHECK (type IN ('date', 'plan')),
  CONSTRAINT poll_status_ck CHECK (status IN ('open', 'closed')),
  CONSTRAINT poll_closed_ck CHECK (
    (status = 'closed') = (closed_at IS NOT NULL)
    AND (status = 'closed') = (closed_by IS NOT NULL)
    AND (closed_by IS NULL OR closed_by IN ('member', 'system', 'decision'))
    AND (closed_by IS NOT DISTINCT FROM 'member') = (closed_by_member_id IS NOT NULL)),
  CONSTRAINT poll_created_by_fk FOREIGN KEY (trip_id, created_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT poll_closed_by_fk FOREIGN KEY (trip_id, closed_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT poll_version_ck CHECK (version >= 1)
);
-- Türe göre tek açık oylama.
CREATE UNIQUE INDEX poll_open_type_uq ON trips.poll (trip_id, type) WHERE status = 'open';
CREATE INDEX poll_closes_idx ON trips.poll (closes_at) WHERE status = 'open' AND closes_at IS NOT NULL;

CREATE TABLE trips.poll_option (
  id                         uuid        NOT NULL DEFAULT uuidv7(),
  poll_id                    uuid        NOT NULL,
  trip_id                    uuid        NOT NULL,
  poll_type                  text        NOT NULL,
  start_date                 date,
  end_date                   date,
  date_range                 daterange   GENERATED ALWAYS AS (daterange(start_date, end_date, '[]')) STORED,
  place_id                   uuid        REFERENCES catalog.place (id),
  plan_snapshot              jsonb,
  snapshot_taken_at          timestamptz,
  info_changed_at            timestamptz,
  source_plan_suggestion_id  uuid,
  added_by_member_id         uuid        NOT NULL,
  created_at                 timestamptz NOT NULL DEFAULT now(),
  removed_at                 timestamptz,
  CONSTRAINT poll_option_pk PRIMARY KEY (id),
  CONSTRAINT poll_option_poll_id_uq UNIQUE (poll_id, id),
  CONSTRAINT poll_option_trip_id_uq UNIQUE (trip_id, id),
  CONSTRAINT poll_option_id_type_uq UNIQUE (id, poll_type),
  -- Tür ve plan tutarlılığı: seçenek kendi oylamasının türünde ve aynı planda.
  CONSTRAINT poll_option_poll_type_fk FOREIGN KEY (poll_id, poll_type) REFERENCES trips.poll (id, type) ON DELETE CASCADE,
  CONSTRAINT poll_option_poll_trip_fk FOREIGN KEY (trip_id, poll_id) REFERENCES trips.poll (trip_id, id) ON DELETE CASCADE,
  CONSTRAINT poll_option_added_by_fk FOREIGN KEY (trip_id, added_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT poll_option_kind_ck CHECK (
    (poll_type = 'date' AND start_date IS NOT NULL AND end_date IS NOT NULL AND end_date >= start_date
     AND end_date - start_date <= 31 AND place_id IS NULL AND plan_snapshot IS NULL AND snapshot_taken_at IS NULL)
    OR (poll_type = 'plan' AND place_id IS NOT NULL AND plan_snapshot IS NOT NULL AND snapshot_taken_at IS NOT NULL
        AND jsonb_typeof(plan_snapshot) = 'object' AND start_date IS NULL AND end_date IS NULL))
);
CREATE UNIQUE INDEX poll_option_place_uq ON trips.poll_option (poll_id, place_id)
  WHERE removed_at IS NULL AND poll_type = 'plan';
CREATE UNIQUE INDEX poll_option_dates_uq ON trips.poll_option (poll_id, start_date, end_date)
  WHERE removed_at IS NULL AND poll_type = 'date';

-- Aktörün etkin üye olduğu planlar ve üyelikleri (41 §5.3). Sahibi migrator: trip_member'ın RLS'ini sahip olarak
-- atlar; FORCE kullanılmaz (özyinelemeli politika). Bağlam yoksa boş dizi (fail-closed). `(SELECT …)` içinde
-- çağrılır; sorgu başına bir kez değerlendirilir.
CREATE FUNCTION trips.actor_trip_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(array_agg(m.trip_id), '{}')
    FROM trips.trip_member m
   WHERE m.removed_at IS NULL
     AND ((current_setting('app.actor_kind', true) = 'user'
           AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)
          OR (current_setting('app.actor_kind', true) = 'guest'
              AND m.id = nullif(current_setting('app.guest_member_id', true), '')::uuid));
$$;
CREATE FUNCTION trips.actor_member_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(array_agg(m.id), '{}')
    FROM trips.trip_member m
   WHERE m.removed_at IS NULL
     AND ((current_setting('app.actor_kind', true) = 'user'
           AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)
          OR (current_setting('app.actor_kind', true) = 'guest'
              AND m.id = nullif(current_setting('app.guest_member_id', true), '')::uuid));
$$;
REVOKE ALL ON FUNCTION trips.actor_trip_ids() FROM PUBLIC;
REVOKE ALL ON FUNCTION trips.actor_member_ids() FROM PUBLIC;

-- Durum makinesi (PRD §6.3, BUS-01): uygulamadaki kural tablosunun veritabanındaki ikinci bariyeri. Geçişin
-- zaman damgalarını kurar; kararı yeniden açmak (`decided → planning`) güncel kararı boşaltır, karar satırı kalır.
CREATE FUNCTION trips.trip_status_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF (OLD.status, NEW.status) NOT IN (
         ('draft', 'planning'), ('planning', 'decided'), ('decided', 'planning'), ('decided', 'completed'),
         ('completed', 'archived'), ('draft', 'cancelled'), ('planning', 'cancelled'), ('decided', 'cancelled')) THEN
      RAISE EXCEPTION 'trip status % -> % is not allowed', OLD.status, NEW.status
        USING ERRCODE = '23514', CONSTRAINT = 'trip_status_transition_ck';
    END IF;
    CASE NEW.status
      WHEN 'decided' THEN NEW.decided_at := now();
      WHEN 'completed' THEN NEW.completed_at := now();
      WHEN 'archived' THEN NEW.archived_at := now();
      WHEN 'cancelled' THEN NEW.cancelled_at := now();
      ELSE
        IF OLD.status = 'decided' THEN
          NEW.current_decision_id := NULL;
          NEW.decided_at := NULL;
        END IF;
    END CASE;
  END IF;
  -- Anonim oylama açıldıktan sonra kapanmaz (GRP-06 AC5).
  IF OLD.anonymous_votes AND NOT NEW.anonymous_votes THEN
    RAISE EXCEPTION 'anonymous votes cannot be turned off'
      USING ERRCODE = '23514', CONSTRAINT = 'trip_anonymous_votes_ck';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION trips.trip_status_guard() FROM PUBLIC;
CREATE TRIGGER trip_status_guard_trg BEFORE UPDATE ON trips.trip
  FOR EACH ROW EXECUTE FUNCTION trips.trip_status_guard();

CREATE FUNCTION trips.poll_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.anonymous AND NOT NEW.anonymous THEN
    RAISE EXCEPTION 'poll anonymity cannot be turned off'
      USING ERRCODE = '23514', CONSTRAINT = 'poll_anonymous_ck';
  END IF;
  IF OLD.status = 'closed' AND NEW.status = 'open' THEN
    RAISE EXCEPTION 'closed poll cannot be reopened' USING ERRCODE = '23514', CONSTRAINT = 'poll_reopen_ck';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION trips.poll_guard() FROM PUBLIC;
CREATE TRIGGER poll_guard_trg BEFORE UPDATE ON trips.poll FOR EACH ROW EXECUTE FUNCTION trips.poll_guard();

-- Kullanıcı başına en çok 20 aktif plan (GRP-01 AC3): organizatör satırı eklenirken kullanıcı kilitlenip sayılır;
-- eşzamanlı iki oluşturmadan biri bekler ve sınırı görür (BUS-02).
CREATE FUNCTION trips.enforce_active_trip_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.role <> 'organizer' OR NEW.user_id IS NULL THEN
    RETURN NEW;
  END IF;
  PERFORM 1 FROM identity.app_user u WHERE u.id = NEW.user_id FOR NO KEY UPDATE;
  IF (SELECT count(*)
        FROM trips.trip_member m JOIN trips.trip t ON t.id = m.trip_id
       WHERE m.user_id = NEW.user_id AND m.role = 'organizer' AND m.removed_at IS NULL
         AND t.status IN ('draft', 'planning', 'decided') AND t.deleted_at IS NULL) >= 20 THEN
    RAISE EXCEPTION 'active trip limit reached' USING ERRCODE = '23514', CONSTRAINT = 'trip_active_limit_ck';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION trips.enforce_active_trip_limit() FROM PUBLIC;
CREATE TRIGGER trip_member_active_limit_trg BEFORE INSERT ON trips.trip_member
  FOR EACH ROW EXECUTE FUNCTION trips.enforce_active_trip_limit();

-- Seçenek sayısı (GRP-06 AC1, GRP-07 AC1): tarih en çok 10, plan en çok 8. Oylama satırı kilitlenir; eşzamanlı
-- eklemede de sınır aşılmaz.
CREATE FUNCTION trips.enforce_poll_option_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  open_count integer;
  max_count integer := 8;
BEGIN
  IF NEW.poll_type = 'date' THEN
    max_count := 10;
  END IF;
  PERFORM 1 FROM trips.poll p WHERE p.id = NEW.poll_id FOR UPDATE;
  SELECT count(*) INTO open_count FROM trips.poll_option o WHERE o.poll_id = NEW.poll_id AND o.removed_at IS NULL;
  IF open_count >= max_count THEN
    RAISE EXCEPTION 'poll option limit reached' USING ERRCODE = '23514', CONSTRAINT = 'poll_option_limit_ck';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION trips.enforce_poll_option_limit() FROM PUBLIC;
CREATE TRIGGER poll_option_limit_trg BEFORE INSERT ON trips.poll_option
  FOR EACH ROW EXECUTE FUNCTION trips.enforce_poll_option_limit();

-- Kapsam (41 §5.2–5.4). Politikalar yalnız app_api'ye uygulanır; worker ve admin erişimi kendi dilimlerinde.
ALTER TABLE trips.trip ENABLE ROW LEVEL SECURITY;
ALTER TABLE trips.trip_member ENABLE ROW LEVEL SECURITY;
ALTER TABLE trips.member_constraint ENABLE ROW LEVEL SECURITY;
ALTER TABLE trips.trip_status_transition ENABLE ROW LEVEL SECURITY;
ALTER TABLE trips.poll ENABLE ROW LEVEL SECURITY;
ALTER TABLE trips.poll_option ENABLE ROW LEVEL SECURITY;

-- Plan: üyeler okur ve günceller. Oluşturma yalnız `app.creating_trip_id` kimliğiyle ve isteyen kullanıcı adına.
CREATE POLICY trip_member_scope ON trips.trip FOR ALL TO app_api
  USING (id = ANY ((SELECT trips.actor_trip_ids())::uuid[]))
  WITH CHECK (id = ANY ((SELECT trips.actor_trip_ids())::uuid[]));
CREATE POLICY trip_create ON trips.trip FOR INSERT TO app_api
  WITH CHECK (current_setting('app.actor_kind', true) = 'user'
              AND id = nullif(current_setting('app.creating_trip_id', true), '')::uuid
              AND created_by_user_id = nullif(current_setting('app.user_id', true), '')::uuid);

-- Üyelik: aynı plandaki üyeler birbirini görür. Ekleme bu dilimde yalnız oluşturmada, isteyen kullanıcının
-- organizatör satırı (davetle katılma GRP-02'de `app.join_trip_id` ile gelir).
CREATE POLICY trip_member_read ON trips.trip_member FOR SELECT TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]));
CREATE POLICY trip_member_create ON trips.trip_member FOR INSERT TO app_api
  WITH CHECK (current_setting('app.actor_kind', true) = 'user'
              AND trip_id = nullif(current_setting('app.creating_trip_id', true), '')::uuid
              AND role = 'organizer'
              AND user_id = nullif(current_setting('app.user_id', true), '')::uuid);

-- Kısıt: yalnız üyenin kendisi (GRP-05 AC2; diğer üyeler ileride yalnız peer görünümünden okur).
CREATE POLICY member_constraint_self ON trips.member_constraint FOR ALL TO app_api
  USING (member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]))
  WITH CHECK (member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]));

-- Geçiş kaydı: üye adına yalnız aktörün kendi üyeliğiyle.
CREATE POLICY trip_status_transition_scope ON trips.trip_status_transition FOR ALL TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]))
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[])
              AND actor_kind = 'member' AND actor_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]));

CREATE POLICY poll_member_scope ON trips.poll FOR ALL TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]))
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]));
CREATE POLICY poll_option_member_scope ON trips.poll_option FOR ALL TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]))
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]));

-- migrate:down
DROP TABLE trips.poll_option;
DROP TABLE trips.poll;
DROP TABLE trips.trip_status_transition;
DROP TABLE trips.member_constraint;
ALTER TABLE trips.trip DROP CONSTRAINT trip_booking_owner_fk;
DROP TABLE trips.trip_member;
DROP TABLE trips.trip;
DROP FUNCTION trips.enforce_poll_option_limit();
DROP FUNCTION trips.enforce_active_trip_limit();
DROP FUNCTION trips.poll_guard();
DROP FUNCTION trips.trip_status_guard();
DROP FUNCTION trips.actor_member_ids();
DROP FUNCTION trips.actor_trip_ids();
DROP SCHEMA trips;

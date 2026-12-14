-- Davet linki (GRP-02; PRD GRP-02 AC1–AC6; 41 §3.6 `trips.trip_invite`, §5, §10.2; AUT-03, AZ-02, AZ-04, RES-01).
-- - Token düz metni hiçbir tabloda yok: yalnız SHA-256'sı (`token_hash`, 32 bayt). api bu sütunu okuyamaz (sütun
--   yetkisi); önizleme yalnız `trips.invite_preview(token_hash)` fonksiyonuyla yapılır (RLS dışı, dar sonuç).
-- - Amaç ayrımı (AC3): satır yalnız "bu plana katılma" amacındadır; başka amaçlı token'lar başka tablolarda.
-- - Süre en çok 60 gün, kullanım sınırı 1–30 (plan en çok 30 üye; 43-openapi InviteCreateInput). 41 §3.6'daki
--   1–50 aralığı spec'e çekildi (aynı turda belgeye işlendi).
-- - Bir planda aynı anda en çok 10 etkin davet (RES-01, Varsayım). Plan satırı kilitlenerek sayılır; eşzamanlı
--   üretimde de aşılmaz.
-- - İptal tek yönlüdür; iptal zamanı veritabanı saatidir. Değişmez sütunlar tetikleyiciyle korunur (ikinci bariyer).
-- - Katılım (kullanım sayacı, üye ekleme) GRP-03'te: sayaç sütununun yetkisi ve katılma bağlamı orada gelir.
-- - `trip_member.joined_via_invite_id` bileşik FK'si bu tabloyla eklenir (0014 notu).

-- migrate:up
CREATE TABLE trips.trip_invite (
  id                   uuid        NOT NULL,
  trip_id              uuid        NOT NULL REFERENCES trips.trip (id) ON DELETE CASCADE,
  purpose              text        NOT NULL DEFAULT 'trip_join',
  token_hash           bytea       NOT NULL,
  created_by_member_id uuid        NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  expires_at           timestamptz NOT NULL,
  max_uses             integer,
  use_count            integer     NOT NULL DEFAULT 0,
  revoked_at           timestamptz,
  revoked_by_member_id uuid,
  CONSTRAINT trip_invite_pk PRIMARY KEY (id),
  CONSTRAINT trip_invite_trip_id_uq UNIQUE (trip_id, id),
  CONSTRAINT trip_invite_token_hash_uq UNIQUE (token_hash),
  CONSTRAINT trip_invite_purpose_ck CHECK (purpose = 'trip_join'),
  CONSTRAINT trip_invite_token_hash_ck CHECK (octet_length(token_hash) = 32),
  CONSTRAINT trip_invite_expiry_ck CHECK (expires_at > created_at AND expires_at <= created_at + interval '60 days'),
  CONSTRAINT trip_invite_max_uses_ck CHECK (max_uses BETWEEN 1 AND 30),
  CONSTRAINT trip_invite_use_count_ck CHECK (use_count >= 0 AND (max_uses IS NULL OR use_count <= max_uses)),
  CONSTRAINT trip_invite_revoked_ck CHECK ((revoked_at IS NULL) = (revoked_by_member_id IS NULL)),
  -- Üyeye bağlı FK'ler ertelenmiş (0014 notu): plan silinince CASCADE sırası üye satırını davetten önce silebilir.
  CONSTRAINT trip_invite_created_by_fk FOREIGN KEY (trip_id, created_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT trip_invite_revoked_by_fk FOREIGN KEY (trip_id, revoked_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX trip_invite_active_idx ON trips.trip_invite (trip_id) WHERE revoked_at IS NULL;

ALTER TABLE trips.trip_member ADD CONSTRAINT trip_member_joined_via_invite_fk FOREIGN KEY (trip_id, joined_via_invite_id)
  REFERENCES trips.trip_invite (trip_id, id) DEFERRABLE INITIALLY DEFERRED;

-- Aktörün davet yönetebildiği planlar: etkin organizatör ya da ortak organizatör üyeliği (PRD §6.2 "Davet linki
-- üretme, iptal, yenileme"). Uygulamadaki rol kapısının veritabanındaki ikinci bariyeri.
CREATE FUNCTION trips.actor_manager_trip_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(array_agg(m.trip_id), '{}')
    FROM trips.trip_member m
   WHERE m.removed_at IS NULL
     AND m.role IN ('organizer', 'co_organizer')
     AND ((current_setting('app.actor_kind', true) = 'user'
           AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)
          OR (current_setting('app.actor_kind', true) = 'guest'
              AND m.id = nullif(current_setting('app.guest_member_id', true), '')::uuid));
$$;
REVOKE ALL ON FUNCTION trips.actor_manager_trip_ids() FROM PUBLIC;

-- Değişmezler: kimlik, plan, amaç, hash, üreten, zamanlar ve sınır sonradan değişmez. İptal geri alınmaz ve
-- zamanı veritabanı saatidir. Sayaç yalnız birer artar (katılım GRP-03).
CREATE FUNCTION trips.trip_invite_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF (NEW.id, NEW.trip_id, NEW.purpose, NEW.token_hash, NEW.created_by_member_id, NEW.created_at, NEW.expires_at)
     IS DISTINCT FROM
     (OLD.id, OLD.trip_id, OLD.purpose, OLD.token_hash, OLD.created_by_member_id, OLD.created_at, OLD.expires_at)
     OR NEW.max_uses IS DISTINCT FROM OLD.max_uses THEN
    RAISE EXCEPTION 'trip invite identity, token and limits are immutable'
      USING ERRCODE = '23514', CONSTRAINT = 'trip_invite_immutable_ck';
  END IF;
  IF OLD.revoked_at IS NOT NULL
     AND (NEW.revoked_at IS DISTINCT FROM OLD.revoked_at OR NEW.revoked_by_member_id IS DISTINCT FROM OLD.revoked_by_member_id) THEN
    RAISE EXCEPTION 'trip invite revocation is final' USING ERRCODE = '23514', CONSTRAINT = 'trip_invite_revoked_final_ck';
  END IF;
  IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
    NEW.revoked_at := now();
  END IF;
  IF NEW.use_count NOT IN (OLD.use_count, OLD.use_count + 1) THEN
    RAISE EXCEPTION 'trip invite use count moves by one' USING ERRCODE = '23514', CONSTRAINT = 'trip_invite_use_count_step_ck';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION trips.trip_invite_guard() FROM PUBLIC;
CREATE TRIGGER trip_invite_guard_trg BEFORE UPDATE ON trips.trip_invite
  FOR EACH ROW EXECUTE FUNCTION trips.trip_invite_guard();

-- Etkin davet sınırı (RES-01): iptal edilmemiş ve süresi dolmamış en çok 10 davet. Plan satırı kilitlenir.
CREATE FUNCTION trips.enforce_trip_invite_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM trips.trip t WHERE t.id = NEW.trip_id FOR NO KEY UPDATE;
  IF (SELECT count(*) FROM trips.trip_invite i
       WHERE i.trip_id = NEW.trip_id AND i.revoked_at IS NULL AND i.expires_at > now()) >= 10 THEN
    RAISE EXCEPTION 'active trip invite limit reached' USING ERRCODE = '23514', CONSTRAINT = 'trip_invite_active_limit_ck';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION trips.enforce_trip_invite_limit() FROM PUBLIC;
CREATE TRIGGER trip_invite_limit_trg BEFORE INSERT ON trips.trip_invite
  FOR EACH ROW EXECUTE FUNCTION trips.enforce_trip_invite_limit();

-- Önizleme (GRP-02 AC4–AC6; 41 §5 tablo "Davet önizleme"): aktör üye değildir, RLS dışında okunur. Sonuç dar:
-- plan adı, bölge adı (yalnız yayındaki bölge), tarih aralığı, durum, "dolu mu" ve OG imzası için sürüm. Üye adı
-- ve sayısı yok. Geçersiz, iptal edilmiş, süresi ya da kullanım sınırı dolmuş token ve kapanmış ya da silinmiş
-- plan için satır dönmez; ayrım yapılmaz (tek sorgu, tek yanıt).
CREATE FUNCTION trips.invite_preview(p_token_hash bytea)
RETURNS TABLE (invite_id uuid, trip_id uuid, title text, region_name text, window_start date, window_end date,
               status text, is_full boolean, trip_version integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT i.id, t.id, t.title, r.name, lower(t.date_window), upper(t.date_window) - 1, t.status,
         t.active_member_count >= t.max_members, t.version
    FROM trips.trip_invite i
    JOIN trips.trip t ON t.id = i.trip_id
    LEFT JOIN catalog.region r ON r.id = t.region_hint_id AND r.status = 'active'
   WHERE i.token_hash = p_token_hash
     AND i.purpose = 'trip_join'
     AND i.revoked_at IS NULL
     AND i.expires_at > now()
     AND (i.max_uses IS NULL OR i.use_count < i.max_uses)
     AND t.deleted_at IS NULL
     AND t.status IN ('draft', 'planning', 'decided');
$$;
REVOKE ALL ON FUNCTION trips.invite_preview(bytea) FROM PUBLIC;

-- Kapsam (41 §5.2–5.4, AZ-02): davetleri yalnız planın organizatörü ve ortak organizatörü görür, üretir ve
-- iptal eder. Üretilen satırın üreteni ve iptal edeni aktörün kendi üyeliğidir.
ALTER TABLE trips.trip_invite ENABLE ROW LEVEL SECURITY;
CREATE POLICY trip_invite_manager_read ON trips.trip_invite FOR SELECT TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[]));
CREATE POLICY trip_invite_create ON trips.trip_invite FOR INSERT TO app_api
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[])
              AND created_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[])
              AND use_count = 0 AND revoked_at IS NULL);
CREATE POLICY trip_invite_revoke ON trips.trip_invite FOR UPDATE TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[]))
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[])
              AND (revoked_by_member_id IS NULL OR revoked_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[])));

-- migrate:down
ALTER TABLE trips.trip_member DROP CONSTRAINT trip_member_joined_via_invite_fk;
DROP TABLE trips.trip_invite;
DROP FUNCTION trips.invite_preview(bytea);
DROP FUNCTION trips.enforce_trip_invite_limit();
DROP FUNCTION trips.trip_invite_guard();
DROP FUNCTION trips.actor_manager_trip_ids();

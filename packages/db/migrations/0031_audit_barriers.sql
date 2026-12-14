-- migrate:up
-- Denetim düzeltmeleri, veri katmanındaki ikinci bariyer (docs/54 denetimi: D-02, D-03, D-07). Uygulamadaki kapılar
-- değişmez; bu migration, uygulama rolü (`app_api`) bağlamında doğrudan SQL çalıştırabilen bir kod yolunun
-- yapabileceklerini daraltır. Üye yetkisinin sütun düzeyindeki daralması (D-04) grants.sql'de.

-- D-07 (AZ-02): sahip rolün yeni fonksiyonları PUBLIC'e açık doğmaz. Aynı ayar migrator'da ilk DDL'den önce de
-- kurulur; burada mevcut kurulumlar için kalıcı hale gelir. Uygulama şemalarındaki her fonksiyondan PUBLIC yürütme
-- izni açıkça kaldırılır (gereken yetkiler grants.sql'de role adıyla verilir).
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA catalog, geo, identity, media, notifications, outbound, platform, radar, trips,
  weather FROM PUBLIC;

-- D-02 (AZ-02, AZ-04, KEY-01): paylaşım kartı imzası veri katmanında. Kimliksiz önizleyicinin gördüğü alanlar artık
-- yalnız geçerli imzayla döner; imzayı yalnız paylaşma yetkisi olan üretir:
-- - plan kartı: yalnız plan üyesi (`trip_card_sig`, aktör bağlamı);
-- - davet kartı: yalnız davet token'ını bilen (`invite_card_sig`, token özeti; davet önizlemesiyle aynı kapı).
-- Anahtar bu tabloda; uygulama rollerine hiçbir yetki verilmez. İmza: iki bağımsız 32 baytlık anahtarla iç içe
-- SHA-256 (NMAC), ilk 16 bayt, base64url (22 karakter). Mesaj biçimi sabit: `trip|<plan>|<karar ya da ->`,
-- `invite|<davet>|<plan sürümü>`. Karar değişince plan kartı adresi, plan değişince davet kartı adresi değişir.
CREATE TABLE trips.share_card_key (
  id         smallint PRIMARY KEY DEFAULT 1 CONSTRAINT share_card_key_single_ck CHECK (id = 1),
  inner_key  bytea NOT NULL CONSTRAINT share_card_key_inner_ck CHECK (octet_length(inner_key) = 32),
  outer_key  bytea NOT NULL CONSTRAINT share_card_key_outer_ck CHECK (octet_length(outer_key) = 32),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- gen_random_uuid güçlü rastgele kaynaktan gelir; iki UUID 32 bayt (244 rastgele bit) verir.
INSERT INTO trips.share_card_key (inner_key, outer_key)
VALUES (uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()),
        uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()));

CREATE FUNCTION trips.share_card_mac(p_message text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT rtrim(translate(encode(substring(sha256(k.outer_key || sha256(k.inner_key || convert_to(p_message, 'UTF8')))
                                           FROM 1 FOR 16), 'base64'), '+/', '-_'), '=')
    FROM trips.share_card_key k
   WHERE k.id = 1;
$$;
REVOKE ALL ON FUNCTION trips.share_card_mac(text) FROM PUBLIC;

-- Karşılaştırma iki tarafın özeti üzerinden: önek eşleşmesinin süresi imza hakkında bilgi vermez.
CREATE FUNCTION trips.share_card_sig_ok(p_given text, p_message text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT p_given IS NOT NULL
     AND sha256(convert_to(p_given, 'UTF8')) = sha256(convert_to(trips.share_card_mac(p_message), 'UTF8'));
$$;
REVOKE ALL ON FUNCTION trips.share_card_sig_ok(text, text) FROM PUBLIC;

CREATE FUNCTION trips.trip_card_sig(p_trip_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT trips.share_card_mac('trip|' || t.id || '|' || coalesce(t.current_decision_id::text, '-'))
    FROM trips.trip t
   WHERE t.id = p_trip_id
     AND t.id = ANY (trips.actor_trip_ids());
$$;
REVOKE ALL ON FUNCTION trips.trip_card_sig(uuid) FROM PUBLIC;

CREATE FUNCTION trips.invite_card_sig(p_token_hash bytea) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT trips.share_card_mac('invite|' || p.invite_id || '|' || p.trip_version)
    FROM trips.invite_preview(p_token_hash) p;
$$;
REVOKE ALL ON FUNCTION trips.invite_card_sig(bytea) FROM PUBLIC;

-- Kart alanları yalnız geçerli imzayla. Dönen alanlar kartın kendisi: plan adı, bölge, tarih aralığı, tesis adı ve
-- karar verilip verilmediği; plan ve karar kimliği, plan sürümü dönmez. Diğer her durumda satır yok (tek tip 404).
DROP FUNCTION trips.trip_share_card(uuid);
DROP FUNCTION trips.invite_share_card(uuid);

CREATE FUNCTION trips.trip_share_card(p_trip_id uuid, p_sig text)
RETURNS TABLE (title text, region_name text, start_date date, end_date date, place_name text, decided boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT c.title, c.region_name, c.start_date, c.end_date, c.place_name, c.decision_id IS NOT NULL
    FROM trips.share_card_fields(p_trip_id) c
   WHERE trips.share_card_sig_ok(p_sig, 'trip|' || c.trip_id || '|' || coalesce(c.decision_id::text, '-'));
$$;
REVOKE ALL ON FUNCTION trips.trip_share_card(uuid, text) FROM PUBLIC;

CREATE FUNCTION trips.invite_share_card(p_invite_id uuid, p_sig text)
RETURNS TABLE (title text, region_name text, start_date date, end_date date, place_name text, decided boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT c.title, c.region_name, c.start_date, c.end_date, c.place_name, c.decision_id IS NOT NULL
    FROM trips.trip_invite i
    CROSS JOIN LATERAL trips.share_card_fields(i.trip_id) c
    JOIN trips.trip t ON t.id = i.trip_id
   WHERE i.id = p_invite_id
     AND i.purpose = 'trip_join'
     AND i.revoked_at IS NULL
     AND i.expires_at > now()
     AND (i.max_uses IS NULL OR i.use_count < i.max_uses)
     AND t.status IN ('draft', 'planning', 'decided')
     AND trips.share_card_sig_ok(p_sig, 'invite|' || i.id || '|' || c.trip_version);
$$;
REVOKE ALL ON FUNCTION trips.invite_share_card(uuid, text) FROM PUBLIC;

-- D-03 (AZ-01, AZ-02, BUS-01): plan ve oylama yazmaları organizatör ve ortak organizatörde (PRD §6.2 rol matrisi:
-- updateTrip, transitionTrip, lockDecision, createInvite, createPoll, updatePoll). Okuma üyelikle kalır.
-- UPDATE politikasının USING'i üyelikte kalır: satır kilidi (`SELECT … FOR UPDATE/SHARE`) bu koşula bakar ve
-- üyelerin akışları (oy, seçenek, liste) planı ve oylamayı kilitleyerek sıralanır. Yazılan satır WITH CHECK'ten
-- geçer: yalnız organizatör yazabilir; üye bağlamındaki yazma hata verir (sessizce düşmez).
DROP POLICY trip_member_scope ON trips.trip;
CREATE POLICY trip_read ON trips.trip FOR SELECT TO app_api
  USING (id = ANY ((SELECT trips.actor_trip_ids())::uuid[]));
CREATE POLICY trip_manage ON trips.trip FOR UPDATE TO app_api
  USING (id = ANY ((SELECT trips.actor_trip_ids())::uuid[]))
  WITH CHECK (id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[]));

DROP POLICY poll_member_scope ON trips.poll;
CREATE POLICY poll_read ON trips.poll FOR SELECT TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]));
CREATE POLICY poll_create ON trips.poll FOR INSERT TO app_api
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[]));
CREATE POLICY poll_manage ON trips.poll FOR UPDATE TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]))
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[]));

-- Durum geçişi kaydı yalnız organizatör eylemlerinden yazılır (davetle planlamaya geçiş, durum ucu, karar kilidi).
DROP POLICY trip_status_transition_scope ON trips.trip_status_transition;
CREATE POLICY trip_status_transition_read ON trips.trip_status_transition FOR SELECT TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]));
CREATE POLICY trip_status_transition_create ON trips.trip_status_transition FOR INSERT TO app_api
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[])
              AND actor_kind = 'member' AND actor_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]));

-- Üyenin seçenek eklemesi (GRP-06; `members_can_add_options`) oylamanın sürümünü artırır: üye oylama satırını
-- yazamadığı için yalnız bu dar yoldan. Etkin üyelik ve açık oylama şart; başka sütun değişmez.
CREATE FUNCTION trips.touch_poll(p_poll_id uuid) RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE trips.poll p
     SET version = p.version + 1
   WHERE p.id = p_poll_id
     AND p.status = 'open'
     AND p.trip_id = ANY (trips.actor_trip_ids())
  RETURNING p.version;
$$;
REVOKE ALL ON FUNCTION trips.touch_poll(uuid) FROM PUBLIC;

-- migrate:down
-- D-07'nin yetki daraltması geri alınmaz (güvenli yön; grants.sql de her up'ta aynısını kurar).
DROP FUNCTION trips.touch_poll(uuid);

DROP POLICY trip_status_transition_create ON trips.trip_status_transition;
DROP POLICY trip_status_transition_read ON trips.trip_status_transition;
CREATE POLICY trip_status_transition_scope ON trips.trip_status_transition FOR ALL TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]))
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[])
              AND actor_kind = 'member' AND actor_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]));

DROP POLICY poll_manage ON trips.poll;
DROP POLICY poll_create ON trips.poll;
DROP POLICY poll_read ON trips.poll;
CREATE POLICY poll_member_scope ON trips.poll FOR ALL TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]))
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]));

DROP POLICY trip_manage ON trips.trip;
DROP POLICY trip_read ON trips.trip;
CREATE POLICY trip_member_scope ON trips.trip FOR ALL TO app_api
  USING (id = ANY ((SELECT trips.actor_trip_ids())::uuid[]))
  WITH CHECK (id = ANY ((SELECT trips.actor_trip_ids())::uuid[]));

DROP FUNCTION trips.invite_share_card(uuid, text);
DROP FUNCTION trips.trip_share_card(uuid, text);
DROP FUNCTION trips.invite_card_sig(bytea);
DROP FUNCTION trips.trip_card_sig(uuid);
DROP FUNCTION trips.share_card_sig_ok(text, text);
DROP FUNCTION trips.share_card_mac(text);
DROP TABLE trips.share_card_key;

CREATE FUNCTION trips.invite_share_card(p_invite_id uuid)
RETURNS TABLE (trip_id uuid, title text, region_name text, start_date date, end_date date, place_name text,
               decision_id uuid, trip_version integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT c.*
    FROM trips.trip_invite i
    CROSS JOIN LATERAL trips.share_card_fields(i.trip_id) c
    JOIN trips.trip t ON t.id = i.trip_id
   WHERE i.id = p_invite_id
     AND i.purpose = 'trip_join'
     AND i.revoked_at IS NULL
     AND i.expires_at > now()
     AND (i.max_uses IS NULL OR i.use_count < i.max_uses)
     AND t.status IN ('draft', 'planning', 'decided');
$$;
REVOKE ALL ON FUNCTION trips.invite_share_card(uuid) FROM PUBLIC;

CREATE FUNCTION trips.trip_share_card(p_trip_id uuid)
RETURNS TABLE (trip_id uuid, title text, region_name text, start_date date, end_date date, place_name text,
               decision_id uuid, trip_version integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT * FROM trips.share_card_fields(p_trip_id);
$$;
REVOKE ALL ON FUNCTION trips.trip_share_card(uuid) FROM PUBLIC;

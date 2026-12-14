-- Davetle katılım ve misafir oturumu (GRP-03 AC1–AC5; PRD §6.2, §8; 41 §3.2 `identity.session`, §3.6, §10.2;
-- 43-api §3 Akış 4; AUT-03, BUS-02, SES-01, SES-03, SES-04, AZ-02, RES-01).
-- - Katılım tek dar fonksiyonla: `trips.join_trip`. Davet satırı ve plan satırı kilitlenir, davet yeniden doğrulanır,
--   kullanım sayacı ve üye sayısı aynı transaction'da birer artar (BUS-02). api'nin üye ekleme, sayaç ve başka planın
--   satırına yazma yetkisi yoktur; fonksiyon sahibin yetkisiyle yalnız bu işi yapar. Aktör (kullanıcı ya da misafir)
--   parametreden değil, transaction'ın RLS bağlamından okunur.
-- - Sonuç sabit kodla döner: `joined`, `already_member` (kullanıcı zaten etkin üye; sayaç tüketilmez), `full`
--   (GRP-02 AC4) ve `unavailable` (iptal, süre ya da kullanım dolu, kapanmış ya da silinmiş plan; ayırt edilmez).
-- - Misafir oturumu (`identity.session`, kind = 'guest') yalnız etkin bir misafir üyeliğe bağlanabilir ve bir üyenin en
--   çok 3 etkin oturumu olur (41 §3.2). Bu kurallar ve oturumun değişmez sütunları tetikleyiciyle korunur (ikinci
--   bariyer). Misafir oturumunun mutlak ömrü en çok 180 gün (SES-03; Varsayım, 43-api GRP-03 notu).
-- - Üyeliğin etkinliği her istekte `trips.guest_member_is_active` ile denetlenir (SES-04): çıkarılan ya da ayrılan
--   misafirin oturumu bir sonraki istekte geçersizdir.

-- migrate:up

-- Misafir üyelik etkin mi (rol misafir, çıkarılmamış, plan silinmemiş). RLS dışı; yalnız evet/hayır döner.
CREATE FUNCTION trips.guest_member_is_active(p_trip_id uuid, p_member_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1
      FROM trips.trip_member m
      JOIN trips.trip t ON t.id = m.trip_id
     WHERE m.id = p_member_id
       AND m.trip_id = p_trip_id
       AND m.role = 'guest'
       AND m.removed_at IS NULL
       AND t.deleted_at IS NULL);
$$;
REVOKE ALL ON FUNCTION trips.guest_member_is_active(uuid, uuid) FROM PUBLIC;

-- Davetle katılım. `p_member_id` uygulamada üretilir (oturum aynı transaction'da bu kimliğe bağlanır).
-- Kullanıcı bağlamında e-posta verilemez (hesabın adresi kullanılır); rol `member`. Anonim ya da misafir bağlamında
-- rol `guest` ve hesap yok.
CREATE FUNCTION trips.join_trip(p_token_hash bytea, p_member_id uuid, p_display_name text, p_guest_email text)
RETURNS TABLE (outcome text, trip_id uuid, member_id uuid, member_role text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
#variable_conflict use_column
DECLARE
  v_kind     text := coalesce(current_setting('app.actor_kind', true), '');
  v_user     uuid;
  v_role     text;
  v_invite   trips.trip_invite%ROWTYPE;
  v_trip     trips.trip%ROWTYPE;
  v_existing trips.trip_member%ROWTYPE;
BEGIN
  IF v_kind = 'user' THEN
    v_user := nullif(current_setting('app.user_id', true), '')::uuid;
    IF v_user IS NULL OR p_guest_email IS NOT NULL THEN
      RAISE EXCEPTION 'katılım bağlamı geçersiz' USING ERRCODE = '42501';
    END IF;
    v_role := 'member';
  ELSIF v_kind IN ('anonymous', 'guest') THEN
    v_role := 'guest';
  ELSE
    RAISE EXCEPTION 'katılım bağlamı yok' USING ERRCODE = '42501';
  END IF;

  SELECT i.* INTO v_invite
    FROM trips.trip_invite i
   WHERE i.token_hash = p_token_hash AND i.purpose = 'trip_join'
     FOR UPDATE;
  IF NOT FOUND OR v_invite.revoked_at IS NOT NULL OR v_invite.expires_at <= now()
     OR (v_invite.max_uses IS NOT NULL AND v_invite.use_count >= v_invite.max_uses) THEN
    RETURN QUERY SELECT 'unavailable'::text, NULL::uuid, NULL::uuid, NULL::text;
    RETURN;
  END IF;

  SELECT t.* INTO v_trip FROM trips.trip t WHERE t.id = v_invite.trip_id FOR UPDATE;
  IF v_trip.deleted_at IS NOT NULL OR v_trip.status NOT IN ('draft', 'planning', 'decided') THEN
    RETURN QUERY SELECT 'unavailable'::text, NULL::uuid, NULL::uuid, NULL::text;
    RETURN;
  END IF;

  IF v_user IS NOT NULL THEN
    SELECT m.* INTO v_existing
      FROM trips.trip_member m
     WHERE m.trip_id = v_trip.id AND m.user_id = v_user AND m.removed_at IS NULL;
    IF FOUND THEN
      RETURN QUERY SELECT 'already_member'::text, v_trip.id, v_existing.id, v_existing.role;
      RETURN;
    END IF;
  END IF;

  IF v_trip.active_member_count >= v_trip.max_members THEN
    RETURN QUERY SELECT 'full'::text, v_trip.id, NULL::uuid, NULL::text;
    RETURN;
  END IF;

  INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role, guest_email_normalized, joined_via_invite_id)
  VALUES (p_member_id, v_trip.id, v_user, p_display_name, v_role, p_guest_email, v_invite.id);
  UPDATE trips.trip_invite SET use_count = use_count + 1 WHERE id = v_invite.id;
  UPDATE trips.trip SET active_member_count = active_member_count + 1, version = version + 1 WHERE id = v_trip.id;
  RETURN QUERY SELECT 'joined'::text, v_trip.id, p_member_id, v_role;
END;
$$;
REVOKE ALL ON FUNCTION trips.join_trip(bytea, uuid, text, text) FROM PUBLIC;

-- Misafir oturumunun mutlak ömrü (SES-03). Kayıtlı oturumun 30 günlük tavanı 0004'te.
ALTER TABLE identity.session
  ADD CONSTRAINT session_guest_absolute_ck CHECK (kind <> 'guest' OR absolute_expires_at <= created_at + interval '180 days');

-- Ekleme: misafir oturumu etkin misafir üyeliğe bağlanır; üye başına en çok 3 etkin oturum. Üye satırı kilitlenir,
-- aynı üyeye eşzamanlı iki ekleme sınırı birlikte aşamaz.
-- Güncelleme: tür, token, hesap ve misafir bağı değişmez; iptal geri alınamaz (SES-04).
CREATE FUNCTION identity.session_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_active integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.kind = 'guest' THEN
      PERFORM 1 FROM trips.trip_member m WHERE m.id = NEW.guest_member_id FOR NO KEY UPDATE;
      IF NOT trips.guest_member_is_active(NEW.guest_trip_id, NEW.guest_member_id) THEN
        RAISE EXCEPTION 'misafir oturumu etkin bir misafir üyeliğe bağlanmalı'
          USING ERRCODE = '23514', CONSTRAINT = 'session_guest_member_ck';
      END IF;
      SELECT count(*) INTO v_active
        FROM identity.session s
       WHERE s.guest_member_id = NEW.guest_member_id
         AND s.revoked_at IS NULL
         AND s.idle_expires_at > now()
         AND s.absolute_expires_at > now();
      IF v_active >= 3 THEN
        RAISE EXCEPTION 'misafir üyenin en çok 3 etkin oturumu olabilir'
          USING ERRCODE = '23514', CONSTRAINT = 'session_guest_limit_ck';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.kind IS DISTINCT FROM OLD.kind OR NEW.token_hash IS DISTINCT FROM OLD.token_hash
     OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.guest_trip_id IS DISTINCT FROM OLD.guest_trip_id
     OR NEW.guest_member_id IS DISTINCT FROM OLD.guest_member_id OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.absolute_expires_at IS DISTINCT FROM OLD.absolute_expires_at THEN
    RAISE EXCEPTION 'oturumun değişmez sütunu güncellenemez' USING ERRCODE = '23514', CONSTRAINT = 'session_immutable_ck';
  END IF;
  IF OLD.revoked_at IS NOT NULL
     AND (NEW.revoked_at IS DISTINCT FROM OLD.revoked_at OR NEW.revoke_reason IS DISTINCT FROM OLD.revoke_reason) THEN
    RAISE EXCEPTION 'iptal edilmiş oturum geri açılamaz' USING ERRCODE = '23514', CONSTRAINT = 'session_revoked_final_ck';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION identity.session_guard() FROM PUBLIC;
CREATE TRIGGER session_guard BEFORE INSERT OR UPDATE ON identity.session
  FOR EACH ROW EXECUTE FUNCTION identity.session_guard();

-- migrate:down
DROP TRIGGER session_guard ON identity.session;
DROP FUNCTION identity.session_guard();
ALTER TABLE identity.session DROP CONSTRAINT session_guest_absolute_ck;
DROP FUNCTION trips.join_trip(bytea, uuid, text, text);
DROP FUNCTION trips.guest_member_is_active(uuid, uuid);

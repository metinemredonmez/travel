-- Rol ve üyelik yönetimi (GRP-14 AC1–AC3; PRD §6.2, §6.5; 41 §3.6, §4.7; 43-openapi updateMember, removeMember;
-- AZ-01, AZ-05, BUS-01, BUS-02, SES-04).
-- - Rol değişimi ve sahiplik devri tek dar fonksiyonla: `trips.set_member_role`. Aktör transaction'ın RLS
--   bağlamından okunur ve planın organizatörü olmalıdır. Organizatör kendi rolünü değiştiremez; misafire rol verilmez.
--   Devirde eski organizatör ortak organizatör olur. Ortak organizatör en çok 3 (sayaç `trip.co_organizer_count`).
-- - Üyeliği sonlandırma tek dar fonksiyonla: `trips.end_membership`. Üye kendi kaydını sonlandırırsa ayrılır;
--   organizatör önce sahipliği devretmelidir. Organizatör ve ortak organizatör başka üyeyi çıkarır; ortak organizatör
--   organizatörü çıkaramaz. Sayaçlar, plan sürümü, rezervasyon sorumlusu ve kısıt kaydı aynı transaction'da.
--   Misafir oturumlarını uygulama (identity) aynı transaction'da kapatır.
-- - "En az bir organizatör": organizatör satırının rolü ya da ayrılması değişince commit'te denetlenir (ertelenmiş
--   kısıt tetikleyicisi). Silinmiş ya da silinmeyi bekleyen planda denetlenmez (41 §4.7 açık sorusu).
-- - Üye kendi görünen adını değiştirebilir: `display_name` sütun izni, `trip_member_self_update` politikasıyla.

-- migrate:up

CREATE FUNCTION trips.set_member_role(p_target uuid, p_role text)
RETURNS TABLE (outcome text, trip_id uuid, previous_role text, demoted_member_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_user uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  v_trip uuid;
  v_target trips.trip_member%ROWTYPE;
  v_actor trips.trip_member%ROWTYPE;
  v_count smallint;
  v_next smallint;
BEGIN
  IF current_setting('app.actor_kind', true) IS DISTINCT FROM 'user' OR v_user IS NULL THEN
    RAISE EXCEPTION 'rol yönetimi yalnız kullanıcı bağlamında' USING ERRCODE = '42501';
  END IF;
  IF p_role NOT IN ('organizer', 'co_organizer', 'member') THEN
    RAISE EXCEPTION 'geçersiz rol %', p_role USING ERRCODE = '22023';
  END IF;
  SELECT m.trip_id INTO v_trip FROM trips.trip_member m WHERE m.id = p_target;
  IF v_trip IS NULL THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::text, NULL::uuid;
    RETURN;
  END IF;
  -- Sıra: plan, sonra üyeler kimlik sırasıyla (katılım ve bağlamayla aynı; kilitlenme önleme).
  SELECT t.co_organizer_count INTO v_count FROM trips.trip t WHERE t.id = v_trip AND t.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::text, NULL::uuid;
    RETURN;
  END IF;
  PERFORM 1 FROM trips.trip_member m
   WHERE m.trip_id = v_trip AND (m.id = p_target OR (m.user_id = v_user AND m.removed_at IS NULL))
   ORDER BY m.id FOR UPDATE;
  SELECT * INTO v_actor FROM trips.trip_member m WHERE m.trip_id = v_trip AND m.user_id = v_user AND m.removed_at IS NULL;
  SELECT * INTO v_target FROM trips.trip_member m WHERE m.id = p_target;
  IF v_actor.id IS NULL OR v_target.removed_at IS NOT NULL THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::text, NULL::uuid;
    RETURN;
  END IF;
  IF v_actor.role <> 'organizer' THEN
    RETURN QUERY SELECT 'forbidden'::text, v_trip, v_target.role, NULL::uuid;
    RETURN;
  END IF;
  IF v_target.id = v_actor.id THEN
    RETURN QUERY SELECT 'self'::text, v_trip, v_target.role, NULL::uuid;
    RETURN;
  END IF;
  IF v_target.role = 'guest' THEN
    RETURN QUERY SELECT 'guest'::text, v_trip, v_target.role, NULL::uuid;
    RETURN;
  END IF;
  IF v_target.role = p_role THEN
    RETURN QUERY SELECT 'unchanged'::text, v_trip, v_target.role, NULL::uuid;
    RETURN;
  END IF;

  IF p_role = 'organizer' THEN
    -- Devir (GRP-14 AC2): hedef organizatör, eski organizatör ortak organizatör olur.
    v_next := v_count + CASE WHEN v_target.role = 'co_organizer' THEN 0 ELSE 1 END;
    IF v_next > 3 THEN
      RETURN QUERY SELECT 'limit'::text, v_trip, v_target.role, NULL::uuid;
      RETURN;
    END IF;
    UPDATE trips.trip_member m SET role = 'co_organizer', version = m.version + 1, updated_at = now() WHERE m.id = v_actor.id;
    UPDATE trips.trip_member m SET role = 'organizer', version = m.version + 1, updated_at = now() WHERE m.id = v_target.id;
    UPDATE trips.trip t SET co_organizer_count = v_next, version = t.version + 1 WHERE t.id = v_trip;
    RETURN QUERY SELECT 'transferred'::text, v_trip, v_target.role, v_actor.id;
    RETURN;
  END IF;

  v_next := v_count + CASE WHEN p_role = 'co_organizer' THEN 1 ELSE -1 END;
  IF v_next > 3 THEN
    RETURN QUERY SELECT 'limit'::text, v_trip, v_target.role, NULL::uuid;
    RETURN;
  END IF;
  UPDATE trips.trip_member m SET role = p_role, version = m.version + 1, updated_at = now() WHERE m.id = v_target.id;
  UPDATE trips.trip t SET co_organizer_count = v_next, version = t.version + 1 WHERE t.id = v_trip;
  RETURN QUERY SELECT 'changed'::text, v_trip, v_target.role, NULL::uuid;
END $$;

CREATE FUNCTION trips.end_membership(p_target uuid)
RETURNS TABLE (outcome text, trip_id uuid, removal_kind text, target_role text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_kind text := current_setting('app.actor_kind', true);
  v_user uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  v_guest uuid := nullif(current_setting('app.guest_member_id', true), '')::uuid;
  v_trip uuid;
  v_target trips.trip_member%ROWTYPE;
  v_actor trips.trip_member%ROWTYPE;
  v_removal text;
BEGIN
  IF NOT ((v_kind = 'user' AND v_user IS NOT NULL) OR (v_kind = 'guest' AND v_guest IS NOT NULL)) THEN
    RAISE EXCEPTION 'üyelik yönetimi yalnız üye bağlamında' USING ERRCODE = '42501';
  END IF;
  SELECT m.trip_id INTO v_trip FROM trips.trip_member m WHERE m.id = p_target;
  IF v_trip IS NULL THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::text, NULL::text;
    RETURN;
  END IF;
  PERFORM 1 FROM trips.trip t WHERE t.id = v_trip AND t.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::text, NULL::text;
    RETURN;
  END IF;
  PERFORM 1 FROM trips.trip_member m
   WHERE m.trip_id = v_trip
     AND (m.id = p_target
          OR (v_kind = 'user' AND m.user_id = v_user AND m.removed_at IS NULL)
          OR (v_kind = 'guest' AND m.id = v_guest AND m.role = 'guest' AND m.removed_at IS NULL))
   ORDER BY m.id FOR UPDATE;
  SELECT * INTO v_actor FROM trips.trip_member m
   WHERE m.trip_id = v_trip AND m.removed_at IS NULL
     AND ((v_kind = 'user' AND m.user_id = v_user) OR (v_kind = 'guest' AND m.id = v_guest AND m.role = 'guest'));
  SELECT * INTO v_target FROM trips.trip_member m WHERE m.id = p_target;
  IF v_actor.id IS NULL OR v_target.removed_at IS NOT NULL THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::text, NULL::text;
    RETURN;
  END IF;
  IF v_target.id = v_actor.id THEN
    IF v_target.role = 'organizer' THEN
      RETURN QUERY SELECT 'organizer_must_transfer'::text, v_trip, NULL::text, v_target.role;
      RETURN;
    END IF;
    v_removal := 'left';
  ELSE
    IF v_actor.role NOT IN ('organizer', 'co_organizer') OR v_target.role = 'organizer' THEN
      RETURN QUERY SELECT 'forbidden'::text, v_trip, NULL::text, v_target.role;
      RETURN;
    END IF;
    v_removal := 'removed';
  END IF;

  UPDATE trips.trip_member m
     SET removed_at = now(), removal_kind = v_removal,
         removed_by_member_id = CASE WHEN v_removal = 'removed' THEN v_actor.id END,
         version = m.version + 1, updated_at = now()
   WHERE m.id = v_target.id;
  UPDATE trips.trip t
     SET active_member_count = t.active_member_count - 1,
         co_organizer_count = t.co_organizer_count - CASE WHEN v_target.role = 'co_organizer' THEN 1 ELSE 0 END,
         booking_owner_member_id = CASE WHEN t.booking_owner_member_id = v_target.id THEN NULL ELSE t.booking_owner_member_id END,
         version = t.version + 1
   WHERE t.id = v_trip;
  -- Kısıtlar kişisel veridir (çıkış hücresi, bütçe); üyelik bitince tutulmaz (DAT).
  DELETE FROM trips.member_constraint c WHERE c.member_id = v_target.id;
  RETURN QUERY SELECT v_removal, v_trip, v_removal, v_target.role;
END $$;

-- Organizatör satırının rolü değişir ya da ayrılırsa commit'te planda etkin bir organizatör kalmalı.
CREATE FUNCTION trips.trip_member_organizer_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.role = 'organizer' AND OLD.removed_at IS NULL
     AND (NEW.role IS DISTINCT FROM 'organizer' OR NEW.removed_at IS NOT NULL)
     AND EXISTS (SELECT 1 FROM trips.trip t WHERE t.id = NEW.trip_id AND t.deleted_at IS NULL AND t.purge_after IS NULL)
     AND NOT EXISTS (SELECT 1 FROM trips.trip_member m
                      WHERE m.trip_id = NEW.trip_id AND m.role = 'organizer' AND m.removed_at IS NULL) THEN
    RAISE EXCEPTION 'trip % has no organizer', NEW.trip_id
      USING ERRCODE = '23514', CONSTRAINT = 'trip_member_organizer_required';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER trip_member_organizer_guard_trg AFTER UPDATE OF role, removed_at ON trips.trip_member
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trips.trip_member_organizer_guard();

REVOKE ALL ON FUNCTION trips.set_member_role(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION trips.end_membership(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION trips.trip_member_organizer_guard() FROM PUBLIC;

-- migrate:down

DROP TRIGGER trip_member_organizer_guard_trg ON trips.trip_member;
DROP FUNCTION trips.trip_member_organizer_guard();
DROP FUNCTION trips.end_membership(uuid);
DROP FUNCTION trips.set_member_role(uuid, text);

-- Misafiri hesaba yükseltme ve başka cihazdan e-postayla plana dönüş (ACC-04 AC1–AC2; GRP-03 AC4 ikinci yarısı;
-- PRD §6.5; 41 §3.2, §3.6; 43-api §3 Akış 4; AZ-04, BUS-02, SES-02, SES-04, AUT-03).
-- - Bağlama tek dar fonksiyonla: `trips.claim_guest_member`. Plan ve üye satırı kilitlenir; misafir satırı yalnız
--   rolü hâlâ `guest` ise hesaba bağlanır (rol `member` olur). Aynı misafir kaydı iki hesaba bağlanamaz: ikinci
--   bağlama kilidi bekler, sonra `already_claimed` görür (BUS-02). Hesap planda zaten etkin üyeyse `already_member`
--   döner; kayıt birleştirme GRP-14 dilimindedir. Kullanıcı parametreden değil, transaction'ın RLS bağlamından okunur.
-- - Başka cihazdan dönüş: davet token'ı ve e-postayla misafir üye bulunur (`trips.find_rejoin_guest`); kod
--   doğrulanınca adres doğrulanmış sayılır (`trips.confirm_guest_email`). Fonksiyonlar yalnız kimlik ya da evet/hayır
--   döner; üyenin adı, planın adı ya da başka üye bilgisi dönmez.
-- - `trips.guest_upgrade_bypasses_invite` (ADM-09 AC1): misafir yükseltmesinde yeni hesap için beta kodu gerekmez
--   (ACC-03 AC2). Başlangıç değeri açık; bayrak okunamazsa uygulama kapalı sayar (EXC-01).

-- migrate:up

-- Başka cihazdan dönüş için misafir üye (GRP-03 AC4). Davet iptal edilmemiş ve süresi geçmemiş olmalı; kullanım
-- sayısı önemli değil (dönüş yeni kullanım değildir). Aynı adresle birden çok etkin misafir varsa önce adresi
-- doğrulanmış olan, sonra en son katılan seçilir.
CREATE FUNCTION trips.find_rejoin_guest(p_token_hash bytea, p_email text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT m.id
    FROM trips.trip_invite i
    JOIN trips.trip t ON t.id = i.trip_id
    JOIN trips.trip_member m ON m.trip_id = i.trip_id
   WHERE i.token_hash = p_token_hash
     AND i.purpose = 'trip_join'
     AND i.revoked_at IS NULL
     AND i.expires_at > now()
     AND t.deleted_at IS NULL
     AND m.role = 'guest'
     AND m.removed_at IS NULL
     AND m.guest_email_normalized = p_email
   ORDER BY (m.guest_email_verified_at IS NOT NULL) DESC, m.joined_at DESC, m.id DESC
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION trips.find_rejoin_guest(bytea, text) FROM PUBLIC;

-- E-posta koduyla doğrulanan misafir adresi. Üye etkin bir misafir ve adres eşleşmeli; değilse satır dönmez.
-- `first_verification`: adres ilk kez doğrulandı (uygulama, doğrulama öncesi açılmış oturumları kapatır).
CREATE FUNCTION trips.confirm_guest_email(p_member_id uuid, p_email text)
RETURNS TABLE (trip_id uuid, first_verification boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
#variable_conflict use_column
DECLARE
  v_member trips.trip_member%ROWTYPE;
BEGIN
  SELECT m.* INTO v_member
    FROM trips.trip_member m
    JOIN trips.trip t ON t.id = m.trip_id
   WHERE m.id = p_member_id
     AND m.role = 'guest'
     AND m.removed_at IS NULL
     AND t.deleted_at IS NULL
     AND m.guest_email_normalized = p_email
     FOR UPDATE OF m;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF v_member.guest_email_verified_at IS NULL THEN
    UPDATE trips.trip_member
       SET guest_email_verified_at = now(), updated_at = now(), version = version + 1
     WHERE id = v_member.id;
    RETURN QUERY SELECT v_member.trip_id, true;
  ELSE
    RETURN QUERY SELECT v_member.trip_id, false;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION trips.confirm_guest_email(uuid, text) FROM PUBLIC;

-- Misafir üyeliği hesaba bağlama (ACC-04 AC1). Sonuç: `linked`, `already_member` (hesap planda zaten etkin üye;
-- mevcut üyelik döner), `already_claimed` (kayıt artık misafir değil), `account_inactive` (hesap etkin değil) ve
-- `unavailable` (üye yok, çıkarılmış ya da plan silinmiş).
CREATE FUNCTION trips.claim_guest_member(p_member_id uuid)
RETURNS TABLE (outcome text, trip_id uuid, member_id uuid, member_role text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
#variable_conflict use_column
DECLARE
  v_user     uuid;
  v_status   text;
  v_trip_id  uuid;
  v_member   trips.trip_member%ROWTYPE;
  v_existing trips.trip_member%ROWTYPE;
BEGIN
  IF coalesce(current_setting('app.actor_kind', true), '') <> 'user' THEN
    RAISE EXCEPTION 'bağlama yalnız kullanıcı bağlamında' USING ERRCODE = '42501';
  END IF;
  v_user := nullif(current_setting('app.user_id', true), '')::uuid;
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'bağlama bağlamı geçersiz' USING ERRCODE = '42501';
  END IF;

  SELECT u.status INTO v_status FROM identity.app_user u WHERE u.id = v_user;
  IF v_status IS DISTINCT FROM 'active' THEN
    RETURN QUERY SELECT 'account_inactive'::text, NULL::uuid, NULL::uuid, NULL::text;
    RETURN;
  END IF;

  SELECT m.trip_id INTO v_trip_id FROM trips.trip_member m WHERE m.id = p_member_id;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'unavailable'::text, NULL::uuid, NULL::uuid, NULL::text;
    RETURN;
  END IF;
  -- Kilit sırası katılımla aynı: önce plan, sonra üye. Aynı hesabın aynı plandaki iki misafir kaydını eşzamanlı
  -- bağlaması da plan kilidinde sıraya girer.
  PERFORM 1 FROM trips.trip t WHERE t.id = v_trip_id AND t.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'unavailable'::text, NULL::uuid, NULL::uuid, NULL::text;
    RETURN;
  END IF;
  SELECT m.* INTO v_member FROM trips.trip_member m WHERE m.id = p_member_id AND m.trip_id = v_trip_id FOR UPDATE;
  IF v_member.removed_at IS NOT NULL THEN
    RETURN QUERY SELECT 'unavailable'::text, NULL::uuid, NULL::uuid, NULL::text;
    RETURN;
  END IF;
  IF v_member.role <> 'guest' THEN
    RETURN QUERY SELECT 'already_claimed'::text, v_trip_id, NULL::uuid, NULL::text;
    RETURN;
  END IF;

  SELECT m.* INTO v_existing
    FROM trips.trip_member m
   WHERE m.trip_id = v_trip_id AND m.user_id = v_user AND m.removed_at IS NULL;
  IF FOUND THEN
    RETURN QUERY SELECT 'already_member'::text, v_trip_id, v_existing.id, v_existing.role;
    RETURN;
  END IF;

  -- Oylar, harcamalar ve program öğeleri üye kimliğine bağlıdır; kimlik değişmediği için korunur. Misafir adresi
  -- hesaba geçmez: hesabın kendi doğrulanmış adresi vardır (trip_member_guest_email_ck).
  UPDATE trips.trip_member
     SET user_id = v_user, role = 'member', guest_email_normalized = NULL, guest_email_verified_at = NULL,
         updated_at = now(), version = version + 1
   WHERE id = v_member.id;
  UPDATE trips.trip SET version = version + 1 WHERE id = v_trip_id;
  RETURN QUERY SELECT 'linked'::text, v_trip_id, v_member.id, 'member'::text;
END;
$$;
REVOKE ALL ON FUNCTION trips.claim_guest_member(uuid) FROM PUBLIC;

INSERT INTO platform.feature_flag (key, enabled, description, reason) VALUES
  ('trips.guest_upgrade_bypasses_invite', true,
   'Plana misafir olarak katılmış kişi hesap açarken beta davet kodu gerekmez (ACC-03 AC2, ACC-04).',
   'Başlangıç değeri: PRD ACC-03 AC2 (grup daveti beta kodu yerine geçer; bayrakla kapatılabilir).');

-- migrate:down

DELETE FROM platform.feature_flag WHERE key = 'trips.guest_upgrade_bypasses_invite';
DROP FUNCTION trips.claim_guest_member(uuid);
DROP FUNCTION trips.confirm_guest_email(uuid, text);
DROP FUNCTION trips.find_rejoin_guest(bytea, text);

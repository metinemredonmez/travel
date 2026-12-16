-- migrate:up
-- IBAN paylaşımı (LED-04 AC1–AC5; 41 §3.7 `ledger.payout_info`, §13; 43-api §3 yeniden doğrulama; KEY-02, AZ-02,
-- AZ-04, LOG-02, AUT-05).
-- - ledger.payout_info: kayıtlı kullanıcının IBAN'ı, uygulama düzeyinde zarf şifrelemeyle (AES-256-GCM; satır başına
--   veri anahtarı, KEK yalnız uygulamada). Düz IBAN hiçbir tabloda yok; maskeli gösterim için son 4 hane.
-- - Okuma: kendi satırı ya da aynı planda etkin üye olan kullanıcının satırı (ikinci bariyer; "yalnız borçlu görür"
--   kuralı ve şifre çözme uygulamada). Yazma ve silme yalnız sahibine. Silme kesindir (AC3).
-- - identity.session.authenticated_at: oturumun son kimlik doğrulama anı. Kod ile girişte yenilenir; oturum
--   döndürülürken (ör. misafir üyeliğini bağlama) korunur. Hassas işlemler (IBAN kaydetme) son 10 dakikayı ister.
-- - `ledger.payout_info.enabled` bayrağı kapalı başlar (S-04 hukuk görüşü kapanana kadar; 50 §N3).

ALTER TABLE identity.session ADD COLUMN authenticated_at timestamptz NOT NULL DEFAULT now();
-- Var olan oturumlar açıldıkları anda doğrulanmıştır (kod ile giriş).
UPDATE identity.session SET authenticated_at = created_at;
ALTER TABLE identity.session ADD CONSTRAINT session_authenticated_ck CHECK (authenticated_at <= created_at + interval '1 minute');

CREATE TABLE ledger.payout_info (
  user_id          uuid        NOT NULL,
  iban_ciphertext  bytea       NOT NULL,
  wrapped_dek      bytea       NOT NULL,
  kek_key_id       text        NOT NULL,
  key_version      integer     NOT NULL,
  iban_last4       char(4)     NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  version          integer     NOT NULL DEFAULT 1,
  CONSTRAINT payout_info_pk PRIMARY KEY (user_id),
  CONSTRAINT payout_info_user_fk FOREIGN KEY (user_id) REFERENCES identity.app_user (id) ON DELETE RESTRICT,
  -- iv (12) + etiket (16) + 26 bayt IBAN; sarılmış anahtar iv + etiket + 32 bayt.
  CONSTRAINT payout_info_ciphertext_ck CHECK (octet_length(iban_ciphertext) = 54),
  CONSTRAINT payout_info_dek_ck CHECK (octet_length(wrapped_dek) = 60),
  CONSTRAINT payout_info_kek_ck CHECK (kek_key_id ~ '^[a-z0-9:._-]{1,64}$'),
  CONSTRAINT payout_info_key_version_ck CHECK (key_version >= 1),
  CONSTRAINT payout_info_last4_ck CHECK (iban_last4 ~ '^[0-9A-Z]{4}$'),
  CONSTRAINT payout_info_version_ck CHECK (version >= 1)
);

-- Sahip ve ekleme zamanı değişmez; sürüm birer artar; zamanlar veritabanı saatidir.
CREATE FUNCTION ledger.payout_info_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 1 THEN
      RAISE EXCEPTION 'new payout info starts at version 1' USING ERRCODE = '23514', CONSTRAINT = 'payout_info_insert_ck';
    END IF;
    NEW.created_at := now();
    NEW.updated_at := NEW.created_at;
    RETURN NEW;
  END IF;
  IF (NEW.user_id, NEW.created_at) IS DISTINCT FROM (OLD.user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'payout owner is immutable' USING ERRCODE = '23514', CONSTRAINT = 'payout_info_immutable_ck';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'payout version moves by one' USING ERRCODE = '23514', CONSTRAINT = 'payout_info_version_step_ck';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION ledger.payout_info_guard() FROM PUBLIC;
CREATE TRIGGER payout_info_guard BEFORE INSERT OR UPDATE ON ledger.payout_info
  FOR EACH ROW EXECUTE FUNCTION ledger.payout_info_guard();

ALTER TABLE ledger.payout_info ENABLE ROW LEVEL SECURITY;
-- Kendi satırı ya da aktörün planlarından birinde etkin üye olan kullanıcının satırı.
CREATE POLICY payout_info_read ON ledger.payout_info FOR SELECT TO app_api
  USING ((current_setting('app.actor_kind', true) = 'user'
          AND user_id = nullif(current_setting('app.user_id', true), '')::uuid)
         OR user_id IN (SELECT m.user_id FROM trips.trip_member m
                         WHERE m.trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[])
                           AND m.removed_at IS NULL AND m.user_id IS NOT NULL));
CREATE POLICY payout_info_insert ON ledger.payout_info FOR INSERT TO app_api
  WITH CHECK (current_setting('app.actor_kind', true) = 'user'
              AND user_id = nullif(current_setting('app.user_id', true), '')::uuid);
CREATE POLICY payout_info_update ON ledger.payout_info FOR UPDATE TO app_api
  USING (current_setting('app.actor_kind', true) = 'user' AND user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (current_setting('app.actor_kind', true) = 'user' AND user_id = nullif(current_setting('app.user_id', true), '')::uuid);
CREATE POLICY payout_info_delete ON ledger.payout_info FOR DELETE TO app_api
  USING (current_setting('app.actor_kind', true) = 'user' AND user_id = nullif(current_setting('app.user_id', true), '')::uuid);

INSERT INTO platform.feature_flag (key, enabled, description, reason) VALUES
  ('ledger.payout_info.enabled', false,
   'IBAN paylaşımı: kullanıcı IBAN''ını kaydeder; borçlu üye hesaplaşma ekranında kopyalar (LED-04).',
   'Başlangıç değeri kapalı: S-04 (6493 ve IBAN gösterimi hukuk görüşü) kapanana kadar (50 §N3, 52 HUK-10).');

-- migrate:down
DELETE FROM platform.feature_flag WHERE key = 'ledger.payout_info.enabled';
DROP TABLE ledger.payout_info;
DROP FUNCTION ledger.payout_info_guard();
ALTER TABLE identity.session DROP CONSTRAINT session_authenticated_ck;
ALTER TABLE identity.session DROP COLUMN authenticated_at;

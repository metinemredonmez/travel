-- migrate:up
-- E-postada giriş bağlantısı (dış denetim D2-01; AUT-02, RES-01; sahip kararı 17.12.2026).
-- Giriş (`login`) kodu e-postası ayrıca tek kullanımlık, yüksek entropili (256 bit) bir bağlantı taşır. Bağlantı
-- girişim kimliği olmadan, yalnız posta kutusuna erişen kişi tarafından kullanılabilir: başkası bu adrese kod isteyip
-- kotayı doldursa da gelen her e-postadaki bağlantı sahibini içeri alır. Satırda yalnız HMAC'i durur.
-- - Kod ile aynı challenge'dır: biri kullanılınca ikisi de geçersiz (tek `consumed_at`). Süre aynı (`expires_at`).
-- - Yanlış kod sayacından bağımsızdır: kodun kilitlenmesi bağlantıyı durdurmaz (kilidi bağlantıyı bilmeyen saldırgan
--   doldurur).
ALTER TABLE identity.otp_challenge
  ADD COLUMN link_hmac bytea,
  ADD CONSTRAINT otp_challenge_link_hmac_ck CHECK (link_hmac IS NULL OR (octet_length(link_hmac) = 32 AND purpose = 'login'));
CREATE UNIQUE INDEX otp_challenge_link_hmac_uq ON identity.otp_challenge (link_hmac) WHERE link_hmac IS NOT NULL;

-- migrate:down
DROP INDEX identity.otp_challenge_link_hmac_uq;
ALTER TABLE identity.otp_challenge DROP CONSTRAINT otp_challenge_link_hmac_ck, DROP COLUMN link_hmac;

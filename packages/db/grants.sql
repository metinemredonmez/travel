-- Her `migrate up` sonunda yeniden uygulanır; idempotenttir (41-data-model §16, §18.1).
-- Uygulama rolleri nesne sahibi değildir; yalnız gereken en dar yetkiyi alır.

ALTER DEFAULT PRIVILEGES FOR ROLE migrator REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

REVOKE ALL ON ALL TABLES IN SCHEMA catalog FROM app_api;
GRANT USAGE ON SCHEMA catalog TO app_api;
-- Katalog: app_api yalnız yayın görünümlerini okur.
GRANT SELECT ON catalog.v_published_tag TO app_api;

-- platform (41 §16): idempotency kaydı okunur/yazılır; denetim ve güvenlik olayı yalnız eklenir.
-- Bölümlere doğrudan yetki verilmez; yazma ana tablodan yapılır.
REVOKE ALL ON ALL TABLES IN SCHEMA platform FROM app_api;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA platform FROM PUBLIC;
GRANT USAGE ON SCHEMA platform TO app_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON platform.idempotency_key TO app_api;
GRANT INSERT ON platform.audit_log, platform.security_event TO app_api;

-- identity (41 §16.2). Yalnız bu dilimde kullanılan yetkiler verilir; DELETE silme işiyle (worker) gelir.
-- app_api hiçbir admin tablosuna erişmez; admin_* tabloları yalnız app_admin'e açılır (40 §8.7).
REVOKE ALL ON ALL TABLES IN SCHEMA identity FROM app_api;
GRANT USAGE ON SCHEMA identity TO app_api;
GRANT SELECT, INSERT, UPDATE ON identity.app_user, identity.session, identity.otp_challenge TO app_api;
GRANT SELECT, INSERT ON identity.consent_record TO app_api;
GRANT SELECT ON identity.v_consent_current TO app_api;
-- Beta davet kodunu yalnız admin üretir; api yalnız okur ve kullanım sayacını artırır (§10.2).
GRANT SELECT ON identity.beta_invite TO app_api;
GRANT UPDATE (use_count) ON identity.beta_invite TO app_api;
GRANT INSERT ON identity.beta_invite_redemption TO app_api;

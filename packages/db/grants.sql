-- Her `migrate up` sonunda yeniden uygulanır; idempotenttir (41-data-model §16, §18.1).
-- Uygulama rolleri nesne sahibi değildir; yalnız gereken en dar yetkiyi alır.

ALTER DEFAULT PRIVILEGES FOR ROLE migrator REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

REVOKE ALL ON ALL TABLES IN SCHEMA catalog FROM app_api;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA catalog, identity FROM PUBLIC;
-- Envanterde adı geçmeyen şemalar da (denetim D-07): hiçbir uygulama fonksiyonu PUBLIC'e açık kalmaz.
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA notifications, outbound, weather, assistant FROM PUBLIC;
GRANT USAGE ON SCHEMA catalog TO app_api;
-- Katalog: app_api yalnız yayın görünümlerini okur (41 §4.1 katman 2). Temel tablolara, belge sahibine,
-- kanıta ve admin kimliklerine erişemez. Fotoğraf görünümü medya hattıyla (ADM-03) açılır; kullanılmayan
-- görünüme yetki verilmez.
GRANT SELECT ON catalog.v_published_tag, catalog.v_published_region, catalog.v_published_place, catalog.v_published_unit,
  catalog.v_published_experience, catalog.v_published_place_tag, catalog.v_published_unit_tag,
  catalog.v_published_experience_tag, catalog.v_published_season, catalog.v_current_price,
  catalog.v_published_contact, catalog.v_published_media TO app_api;
-- "Bu bilgi yanlış" bildirimi (PLC-04): yalnız ekleme ve yalnız aktörün yazabileceği sütunlar. Durum, atama,
-- çözüm ve resmi uyarı sütunları admin sürecinde; app_api bildirimi geri okuyamaz (kimlik uygulamada üretilir).
GRANT INSERT (id, place_id, source, reason, description, reporter_user_id, reporter_member_id, reporter_rate_key, priority)
  ON catalog.report TO app_api;

-- Dış bağlantılar (PLC-03, OUT-02; EXT-01). app_api bağlantıyı yalnız yayın görünümünden okur: onaysız ya da
-- iptal edilmiş alan adı, yayında olmayan tesis ve kanalıyla uyuşmayan URL görünmez. Tıklama yalnız eklenir;
-- `user_id` ve `trip_id` sütunları analitik rıza akışı gelene kadar yazılamaz (OUT-02 AC2).
REVOKE ALL ON ALL TABLES IN SCHEMA outbound FROM app_api, app_worker;
GRANT USAGE ON SCHEMA outbound TO app_api;
GRANT SELECT ON outbound.v_published_link TO app_api;
GRANT INSERT (link_id, surface, session_kind) ON outbound.outbound_click TO app_api;

-- geo ve media: uygulama rolleri temel tablolara doğrudan erişmez.
REVOKE ALL ON ALL TABLES IN SCHEMA geo, media FROM app_api, app_worker;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA geo, media FROM PUBLIC;
-- İlçe sözlüğü (GEO-01): api yalnız ilçe düzeyindeki satırları görünümden okur; kaynak izi görünmez.
GRANT USAGE ON SCHEMA geo TO app_api;
GRANT SELECT ON geo.v_district TO app_api;
-- Sürüş süresi (GEO-02; 41 §16.2 matrisi). Veri sürümünü yalnız operatör komutu (sahip rol) yazar; iki süreç okur.
-- api önbellek ıskasında matris sonucunu yazar ve çıkış hücresini işaretler; silme (saklama, tesis konumu
-- değişikliği) yalnız worker'da. worker ön hesapta İstanbul ilçe merkezlerini görünümden ve yayındaki tesisin
-- yalnız noktasını (ad, açıklama, belge yok) okur (katalog görünümü yetkisi worker REVOKE'undan sonra, aşağıda).
GRANT USAGE ON SCHEMA geo TO app_worker;
GRANT SELECT ON geo.routing_dataset TO app_api, app_worker;
GRANT SELECT, INSERT, UPDATE ON geo.grid_cell, geo.travel_time_cache, geo.isochrone_cache TO app_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON geo.grid_cell, geo.travel_time_cache TO app_worker;
GRANT SELECT, DELETE ON geo.isochrone_cache TO app_worker;
GRANT SELECT ON geo.v_district TO app_worker;

-- Üretim koruması (41 §18.4): iki süreç de başlangıçta sentetik tesis sayısını okur; tabloya erişmeden.
GRANT EXECUTE ON FUNCTION catalog.synthetic_place_count() TO app_api, app_worker;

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
-- Kayıtlı çıkış noktası (GEO-01, RAD-02): satır düzeyi güvenlikle yalnız bağlamdaki kullanıcının satırları.
-- Güncelleme ucu yok (UPDATE verilmez); oluşturma zamanı veritabanında atanır.
GRANT SELECT, DELETE ON identity.saved_origin TO app_api;
GRANT INSERT (id, user_id, label, origin_cell_id, district_id) ON identity.saved_origin TO app_api;
-- Beta davet kodunu yalnız admin üretir; api yalnız okur ve kullanım sayacını artırır (§10.2).
GRANT SELECT ON identity.beta_invite TO app_api;
GRANT UPDATE (use_count) ON identity.beta_invite TO app_api;
GRANT INSERT ON identity.beta_invite_redemption TO app_api;
-- Bekleme listesi (ACC-03, 0052): api tabloyu okuyamaz ve doğrudan yazamaz; tek giriş fonksiyon (yanıt her durumda aynı).
-- Pazarlama izni e-postadaki onay bağlantısıyla verilir (0056, D4-04): katılma ve onay iki dar fonksiyon.
GRANT EXECUTE ON FUNCTION identity.join_waitlist(text, text, text, boolean, text, bytea),
  identity.confirm_waitlist_marketing(bytea, text) TO app_api;
-- Pazarlama e-postasından çıkma (0058; ACC-06 AC3): bağlantıyı yalnız iletiyi kutuya yazan api kaydeder (worker gizli
-- yük yazamaz). Bağlantıyla ret ve hesap ayarındaki ret adrese uygulanır; token tablosuna yetki yok. 0059 (D5-07):
-- bağlantı yalnız konunun kendi adresine giden iletiye üretilir; hesap ayarındaki ret yalnız oturumdaki kullanıcının
-- kendi hesabı için çalışır. İkisinin ortak iç fonksiyonu (`apply_marketing_withdrawal`) hiçbir uygulama rolüne açık değil.
GRANT EXECUTE ON FUNCTION identity.issue_marketing_unsubscribe(text, uuid, text, bytea, text),
  identity.unsubscribe_marketing(bytea, text), identity.withdraw_marketing(text, uuid, text, text) TO app_api;
-- Cihaz bağlama kodu (GRP-14, PRD §6.5): api üretir, okur, yalnız tüketim ve iptal sütunlarını günceller. Kodun ham
-- değeri saklanmaz (HMAC); ekleme ve güncelleme kuralları tetikleyicide (0020).
GRANT SELECT, INSERT ON identity.device_link_code TO app_api;
GRANT UPDATE (consumed_at, consumed_session_id, revoked_at) ON identity.device_link_code TO app_api;
-- Apple/Google ile giriş (ACC-02; TOK-03). Kimlik eklenir ve son kullanım zamanı güncellenir; iss + sub değişmez,
-- silme yalnız hesap silmeyle (CASCADE). Girişim: api açar, durum ve kimlik alanlarını günceller; bağlama özetleri
-- değişmez (tetikleyici, 0043).
GRANT SELECT, INSERT ON identity.auth_identity TO app_api;
GRANT UPDATE (last_used_at) ON identity.auth_identity TO app_api;
-- Site şifresi (0089; G-69; PWD-04): yalnız api yazar ve okur; öbür rollerin hiçbirine açık değil. Hesap değişmez.
GRANT SELECT, DELETE, INSERT (user_id, password_hash), UPDATE (password_hash, changed_at) ON identity.user_password TO app_api;
GRANT EXECUTE ON FUNCTION ledger.user_has_payout_info(uuid) TO app_api;
GRANT SELECT, INSERT ON identity.oidc_attempt TO app_api;
GRANT UPDATE (status, id_issuer, id_subject, id_email, link_user_id, expires_at, finished_at) ON identity.oidc_attempt TO app_api;
-- Mobil oturum (SES-M; SES-05). Aile ve token eklenir ve okunur; ailede yalnız iptal, token'da yalnız kullanım zamanı
-- güncellenir (ardıllık ve değişmezlik tetikleyicide, 0044). Silme yalnız hesap silmeyle (CASCADE).
GRANT SELECT, INSERT ON identity.refresh_token_family, identity.refresh_token TO app_api;
GRANT UPDATE (revoked_at, revoke_reason) ON identity.refresh_token_family TO app_api;
GRANT UPDATE (used_at) ON identity.refresh_token TO app_api;

-- Olay outbox'ı ve e-posta kutusu (41 §12, §16.2; 40 §12). api olayı ve e-postayı yalnız ekler, geri okuyamaz:
-- e-posta kutusundaki adres ve şifreli giriş kodu api rolüne SELECT ile hiç açılmaz.
GRANT INSERT ON platform.outbox TO app_api;
REVOKE ALL ON ALL TABLES IN SCHEMA notifications FROM app_api;
GRANT USAGE ON SCHEMA notifications TO app_api;
GRANT INSERT ON notifications.email_outbox TO app_api;

-- worker (41 §16.1): ayrı rol, ayrı bağlantı. Yalnız bu dilimde kullanılan yetkiler: röle (outbox okuma ve
-- yayın işareti), tüketici idempotency'si, e-posta gönderimi. Silme yetkileri saklama işiyle gelir.
-- worker'ın kimlik ve admin tablolarına erişimi yoktur; katalogda yalnız belge süresi süpürmesinin sütunları
-- (aşağıda). Belge sahibi, kanıt, fiyat ve iletişim okunamaz.
REVOKE ALL ON ALL TABLES IN SCHEMA catalog, identity, platform, notifications FROM app_worker;
GRANT USAGE ON SCHEMA platform, notifications TO app_worker;
GRANT SELECT, UPDATE ON platform.outbox TO app_worker;
-- Katalog süpürmesi kendi olayını aynı transaction'da yazar (license.expired, place.unpublished; 41 §4.1).
GRANT INSERT ON platform.outbox TO app_worker;
GRANT SELECT, INSERT ON platform.processed_event TO app_worker;
GRANT INSERT ON platform.audit_log, platform.security_event TO app_worker;
GRANT SELECT, UPDATE ON notifications.email_outbox TO app_worker;
GRANT SELECT ON notifications.email_suppression TO app_worker;
-- SMS gönderimi (0066): worker satırı okur, yalnız durum, deneme, hata ve gizli yük silme sütunlarını yazar. Ekleyemez,
-- silemez (silme saklama fonksiyonunda); alıcı numarayı değiştiremez.
GRANT SELECT ON notifications.sms_outbox TO app_worker;
GRANT UPDATE (status, attempts, provider_message_id, last_error_code, sent_at, finished_at, secret_payload_ciphertext,
  secret_wrapped_dek, secret_key_version) ON notifications.sms_outbox TO app_worker;
-- Giriş sağlayıcıları (0067; AZ-05): worker yalnız SMS satırını fonksiyonla okur; tabloya yetki yok (Google ve Apple
-- ayarları ve sırları görünmez).
GRANT EXECUTE ON FUNCTION platform.sms_provider_config() TO app_worker;

-- Belge süresi süpürmesi (41 §4.1 katman 3, §16 matrisi): yalnız gereken sütunlar. Belge sahibi, kanıt ve
-- admin kimlikleri okunamaz; durum dışında hiçbir alan değiştirilemez. Durum geçişi tetikleyicisi kural
-- tablosunu çağıranın yetkisiyle okur.
GRANT USAGE ON SCHEMA catalog TO app_worker;
GRANT SELECT (id, place_id, verification_status, superseded_at, expires_at, next_due_at, version) ON catalog.license TO app_worker;
GRANT UPDATE (verification_status, updated_at, version) ON catalog.license TO app_worker;
GRANT SELECT (id, category, status, version) ON catalog.place TO app_worker;
GRANT UPDATE (status, suspended_at, suspension_reason, updated_at, version) ON catalog.place TO app_worker;
GRANT SELECT (place_id, field, subject_id) ON catalog.freshness_task TO app_worker;
GRANT INSERT (place_id, field, subject_id, due_at, hard_deadline_at) ON catalog.freshness_task TO app_worker;
GRANT SELECT ON platform.state_transition_rule TO app_worker;
-- Medya işleme (ADM-03; FIL-01, FIL-02): işçi karantinadaki dosyayı yeniden kodlar ve sonucu yazar; tür, tesis, yükleyen ve
-- hak kaydı değiştirilemez, satır silinemez. Süpürme süresi geçen yüklemeyi ve dosyası silinen kaydı işaretler.
GRANT USAGE ON SCHEMA media TO app_worker;
GRANT SELECT (id, kind, state, quarantine_key, final_key, final_prefix, place_id, declared_mime, size_bytes, sha256, created_at,
  uploaded_at, upload_expires_at, deleted_at, files_removed_at, version) ON media.media TO app_worker;
GRANT UPDATE (state, final_key, final_prefix, sniffed_mime, size_bytes, width, height, exif_stripped, reject_reason, scanned_at,
  processed_at, deleted_at, files_removed_at, updated_at, version) ON media.media TO app_worker;

-- Bölüm bakımı (41 §16.2): DDL yetkisi yerine yalnız izinli tablolarda bölüm açan SECURITY DEFINER fonksiyon.
GRANT EXECUTE ON FUNCTION platform.ensure_monthly_partitions(integer) TO app_worker;

-- Hava önbelleği (WX-01; 41 §16 matrisi: api SIU, worker SIUD). api önbellek ıskasında tek hücreyi getirip yazar;
-- worker 3 saatte bir ön ısıtır ve 48 saatten eski satırı siler. İki rol de tesisin yalnız hava hücresini okur
-- (tesis adı ve kesin konum yok); worker'ın tesis görünümüne erişimi yok.
REVOKE ALL ON ALL TABLES IN SCHEMA weather FROM app_api, app_worker;
GRANT USAGE ON SCHEMA weather TO app_api, app_worker;
GRANT SELECT, INSERT, UPDATE ON weather.forecast_cache TO app_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON weather.forecast_cache TO app_worker;
GRANT SELECT ON catalog.v_published_place_cell TO app_api, app_worker;
-- Sürüş süresi ön hesabı (GEO-02): yayındaki tesisin yalnız kimliği, kategorisi ve noktası; api'ye açık değil.
GRANT SELECT ON catalog.v_published_place_point TO app_worker;
-- AI referans paketi (AI-S; 42 §2; DAT-04): etiket sözlüğü ve yayındaki bölgelerin yalnız pakete giren sütunları.
-- Koordinat, sınır poligonu ve ham katalog tablosu yok; ilçe adları zaten okunan geo.v_district'ten. ai servisinin
-- veritabanı bağlantısı yoktur.
GRANT SELECT (code, tag_group, label_tr, vocabulary_version) ON catalog.v_published_tag TO app_worker;
GRANT SELECT (id, slug, name) ON catalog.v_published_region TO app_worker;
-- Tatil takvimi (0085): api uzun hafta sonu ve bayram gecesi fiyatı, worker AI referans paketi için; yalnız etkin satırlar.
GRANT SELECT ON catalog.v_holiday TO app_api, app_worker;
GRANT SELECT ON catalog.v_published_booking_policy TO app_api;
-- Tesis soru-cevabı (0088, AI-06): tarihli "var / yok" bilgisi okunur; sayaç yalnız fonksiyonla artar, api tabloyu okuyamaz.
GRANT SELECT ON catalog.v_published_place_fact TO app_api;
GRANT EXECUTE ON FUNCTION catalog.record_place_question(uuid, text[], text[]) TO app_api;
-- Doğa uyarıları (0086, WX-02): api yalnız yayındaki tesisi ilgilendiren etkin uyarıyı okur; worker depremleri fonksiyonla yazar.
GRANT SELECT ON catalog.v_place_nature_alert TO app_api;
GRANT EXECUTE ON FUNCTION catalog.record_earthquakes(jsonb) TO app_worker;

-- Ürün bayrakları (ADM-09; 41 §16 matrisi): api yalnız okur, yazma admin dilimindedir.
GRANT SELECT ON platform.feature_flag TO app_api;
-- Ayarlar (0079, ADM-09): api istek sınırlarını, sonuç sayısını ve en eski mobil sürümü okur.
GRANT SELECT ON platform.setting TO app_api;

-- AI bütçe defteri (AI-03; 42 §10; 41 §3.9). Uygulama rolleri fiyat, defter ve sayaç tablolarına doğrudan erişemez:
-- api yalnız rezervasyon ve kapanış fonksiyonlarını, worker yalnız yarım kalan rezervasyon süpürmesini çağırır.
-- Fiyatı panel yazar (0081).
REVOKE ALL ON ALL TABLES IN SCHEMA assistant FROM app_api, app_worker, app_admin;
GRANT USAGE ON SCHEMA assistant TO app_api, app_worker;
GRANT EXECUTE ON FUNCTION assistant.ai_reserve(uuid, uuid, text, text, text, integer, integer, integer, integer, bigint, bigint, bigint, bigint) TO app_api;
GRANT EXECUTE ON FUNCTION assistant.ai_settle(uuid, timestamptz, text, integer, integer, integer, integer, integer, integer, text) TO app_api;
GRANT EXECUTE ON FUNCTION assistant.ai_settle(uuid, timestamptz, text, integer, integer, integer, integer, integer, integer, text, text) TO app_api;
GRANT EXECUTE ON FUNCTION assistant.ai_sweep_reserved(interval) TO app_worker;
-- 0081 (ADM-11): api devre kesicinin durumunu okur ve açar, AI servisinin durumunu yazar; kapatmak yalnız panelden.
GRANT SELECT (epoch, open) ON assistant.narration_breaker TO app_api;
GRANT EXECUTE ON FUNCTION assistant.open_narration_breaker(integer, integer, integer), assistant.record_service_state(text, text, text, jsonb) TO app_api;

-- Radar araması (RAD-A; 41 §16 matrisi: api SI, worker yalnız saklama fonksiyonu). api kaydı ekler ve okur;
-- güncelleyemez, silemez. Oluşturma ve son kullanma anı veritabanında kurulur: api'nin bu sütunlara yazma yetkisi
-- yoktur. Satır kapsamı politikada (0012). worker tabloyu okuyamaz; süresi geçen kayıtları yalnız SECURITY DEFINER
-- fonksiyonla siler. Sıralama sürümünü api okur, admin dilimi yazar.
REVOKE ALL ON ALL TABLES IN SCHEMA radar FROM app_api, app_worker;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA radar FROM PUBLIC;
GRANT USAGE ON SCHEMA radar TO app_api, app_worker;
GRANT SELECT ON radar.ranking_version TO app_api;
GRANT SELECT ON radar.radar_search TO app_api;
GRANT INSERT (actor_kind, user_id, trip_id, source, origin_cell_id, origin_district_id, time_window, stay_type,
              stay_nights, max_drive_minutes, adults, children, pets_count, pets_size, budget_pp_max_kurus,
              budget_mode, accommodation_types, vibe_tags, region_ids, result_limit, ranking_version, weather_status,
              forecast_issued_at, routing_status, in_coverage, coverage_region_ids, candidate_count, result_count,
              relaxations, data_as_of, request_id, group_summary, result_cap)
  ON radar.radar_search TO app_api;
GRANT EXECUTE ON FUNCTION radar.purge_expired_searches(integer) TO app_worker;
-- Kayıtlı arama (0088, RAD-11): satır politikasıyla yalnız sahibinin satırları; güncelleme ucu yok, oluşturma anı veritabanında.
GRANT SELECT, DELETE ON radar.saved_search TO app_api;
GRANT INSERT (user_id, name, origin_cell_id, origin_district_id, time_window, query) ON radar.saved_search TO app_api;

-- Radar planları (RAD-B; 41 §16 matrisi: api SI). api planı aramayla aynı transaction'da ekler ve okur;
-- güncelleyemez, silemez (satır kapsamı ve "aynı transaction" kuralı politikada, 0013). Oluşturma anını veritabanı
-- kurar. worker'ın erişimi yok: planlar arama silinince CASCADE ile gider. Katalogdan yalnız "yok" etiketleri ve
-- ilçe kimliği (sert his kısıtı ve çeşitlilik kuralı).
GRANT SELECT ON radar.plan_suggestion TO app_api;
GRANT INSERT (id, search_id, rank, place_id, region_id, district_id, score, score_components, reasons, drive_minutes,
              drive_is_approx, cost_pp_min_kurus, cost_pp_max_kurus, cost_total_min_kurus, cost_total_max_kurus,
              weather_confidence, weather_summary, plan)
  ON radar.plan_suggestion TO app_api;
GRANT SELECT ON catalog.v_published_place_tag_false, catalog.v_published_place_district TO app_api;

-- Plan paylaşımı (PLC-06; 41 §16 matrisi). api yalnız ekler: okuma token hash'iyle SECURITY DEFINER fonksiyondan,
-- tabloyu göremez. Oluşturma ve son kullanma anını veritabanı kurar. Güncelleme ve silme yok; worker süresi geçen
-- kayıtları yalnız saklama fonksiyonuyla siler (0029).
GRANT INSERT (token_hash, plan_id, place_id, region_id, plan, check_in, nights, guests, pets) ON radar.plan_share TO app_api;
GRANT EXECUTE ON FUNCTION radar.shared_plan(bytea) TO app_api;
GRANT EXECUTE ON FUNCTION radar.purge_expired_shares(integer) TO app_worker;

-- Grup planı çekirdeği (GRP-C, GRP-01; 41 §16 matrisi). Satır kapsamı politikada (0014): yalnız aktörün etkin üyesi
-- olduğu planlar; oluşturma `app.creating_trip_id` bağlamıyla. Yalnız bu dilimde kullanılan yetkiler verilir:
-- - plan: okur, oluşturur; yalnız ad, açıklama, ayarlar, rezervasyon sorumlusu, durum, iptal gerekçesi ve sürüm
--   güncellenir. Zaman damgaları, güncel karar ve sayaçların güncellenmesi tetikleyicide ya da sonraki dilimlerde.
--   Silme yok (GRP-14 yumuşak silme, purge worker'da).
-- - üyelik: okur ve yalnız organizatör satırını ekler (Radar aramasının evcil hayvan bilgisiyle); RSVP aşağıda; rol
--   ve ayrılma sonraki dilimlerde.
-- - kısıt: yalnız ekler; okuma görünümlerden (aşağıda, GRP-04). Kısıt yazma ucu GRP-05.
-- - oylama: okur, ekler; anonimlik, kapatma ve son tarih güncellenir (GRP-06). Seçenek yalnız eklenir, okunur.
-- - oy (GRP-06): kendi oyunu ekler ve geri çeker (sil + ekle); başkasının oyunu yalnız anonim olmayan oylamada okur.
--   Sayımlar `trips.poll_tallies` ile.
-- - geçiş kaydı: yalnız eklenir.
-- - davet: organizatörler okur (hash hariç), ekler ve iptal eder; önizleme RLS dışı dar fonksiyonla.
-- - katılım: davet, sayaçlar ve üye satırı yalnız `trips.join_trip` ile (GRP-03); misafir oturumu üyeliğin etkinliğini
--   `trips.guest_member_is_active` ile denetler.
-- - hesaba yükseltme ve e-postayla dönüş (ACC-04): misafir satırı yalnız `trips.claim_guest_member` ile hesaba
--   bağlanır; dönüşte üye `trips.find_rejoin_guest` ile bulunur, adres `trips.confirm_guest_email` ile doğrulanır.
-- - RSVP (GRP-04): üye yalnız kendi satırının RSVP sütunlarını günceller (`trip_member_self_update`). Kısıtlar
--   yalnız iki görünümden okunur: kendi kaydı tam, diğer üyelerinki özet (GRP-05 AC2).
-- - rol ve üyelik yönetimi (GRP-14): rol, sahiplik devri ve üyeliği sonlandırma yalnız `trips.set_member_role` ve
--   `trips.end_membership` ile; üye kendi görünen adını kendi satırında değiştirir.
-- - misafir birleştirme (GRP-14, ACC-04 AC2): öneri, onay, e-postayla birleştirme ve hesaba birleştirme yalnız dar
--   fonksiyonlarla; istekler organizatörlere ve önerinin üyelerine okunur. Kimliksiz cihaz bağlama ucu planı
--   `trips.device_link_target_ok` ile denetler.
-- worker yalnız süresi gelen oylamaları `trips.close_due_polls` ile kapatır (GRP-06 AC4) ve kararın tesisi yayından
-- kalkınca ya da geri gelince `trips.sync_decision_place` ile kilitli planları işaretler (GRP-08 AC3); tamamlanma,
-- arşivleme ve zamanlanmış bildirimler NOT-J fonksiyonlarıyla (aşağıda, bildirim yetkileriyle birlikte).
REVOKE ALL ON ALL TABLES IN SCHEMA trips FROM app_api, app_worker;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA trips FROM PUBLIC;
GRANT USAGE ON SCHEMA trips TO app_api;
GRANT EXECUTE ON FUNCTION trips.actor_trip_ids(), trips.actor_member_ids(), trips.actor_manager_trip_ids(),
  trips.invite_preview(bytea), trips.join_trip(bytea, uuid, text, text), trips.guest_member_is_active(uuid, uuid),
  trips.find_rejoin_guest(bytea, text), trips.confirm_guest_email(uuid, text), trips.claim_guest_member(uuid),
  trips.set_member_role(uuid, text), trips.end_membership(uuid),
  trips.propose_member_merge(uuid, uuid), trips.accept_member_merge(uuid, integer), trips.merge_self_email(uuid, uuid),
  trips.merge_guest_into_account(uuid), trips.guest_merge_email_matches(uuid, text), trips.device_link_target_ok(uuid, uuid),
  trips.group_radar_members(uuid), trips.poll_tallies(uuid), trips.poll_accepts_votes(uuid),
  -- Paylaşım kartı (GRP-12; denetim D-02): alanlar yalnız geçerli imzayla; imzayı plan üyesi (plan kartı) ya da
  -- davet token'ını bilen (davet kartı) üretir. İç yardımcılar (`share_card_fields`, `share_card_mac`) ve anahtar
  -- tablosu verilmez.
  trips.invite_share_card(uuid, text), trips.trip_share_card(uuid, text), trips.trip_card_sig(uuid),
  trips.invite_card_sig(bytea),
  -- Üyenin seçenek eklemesinde oylama sürümü (D-03): üye oylama satırını yazamaz, yalnız bu dar yol.
  trips.touch_poll(uuid)
  TO app_api;
GRANT USAGE ON SCHEMA trips TO app_worker;
GRANT EXECUTE ON FUNCTION trips.close_due_polls(integer), trips.sync_decision_place(uuid) TO app_worker;
GRANT SELECT ON trips.member_merge_request TO app_api;
GRANT SELECT ON trips.trip TO app_api;
GRANT INSERT (id, title, description, members_can_add_options, anonymous_votes, ai_enabled, region_hint_id, date_window,
              created_by_user_id, active_member_count)
  ON trips.trip TO app_api;
GRANT UPDATE (title, description, members_can_add_options, anonymous_votes, ai_enabled, booking_owner_member_id, status,
              cancel_reason, current_decision_id, version)
  ON trips.trip TO app_api;
-- AI işlem kaydı (BE-A G-02, 0053): okuma plan katılımcılarına; yazma istek sahibine (taslak); onay ve geri alma
-- organizatörlere (satır politikası ve tetikleyici). İçerik sütunları güncellenemez; worker'ın yetkisi yok.
GRANT SELECT ON trips.ai_action TO app_api;
GRANT INSERT (trip_id, feature, requested_by_member_id, model_id, prompt_version, input_summary, output_text,
              facts_digest, cost_micros)
  ON trips.ai_action TO app_api;
GRANT UPDATE (status, approved_by_member_id, approved_at, withdrawn_by_member_id, withdrawn_at, version)
  ON trips.ai_action TO app_api;
-- Plan silme (GRP-14, 0052): yalnız organizatör aktörken; tetikleyici rolü ve geri alınamazlığı ayrıca denetler.
GRANT UPDATE (deleted_at, purge_after) ON trips.trip TO app_api;
-- Üyelik okuması sütun düzeyinde (denetim D-04; API-02): misafirin e-posta adresi ve doğrulama zamanı okunmaz;
-- e-posta yalnız sahip yetkili doğrulama ve birleştirme fonksiyonlarında karşılaştırılır.
GRANT SELECT (id, trip_id, user_id, display_name, role, rsvp, pets_count, pets_size, car_seats, joined_via_invite_id,
              joined_at, removed_at, removal_kind, removed_by_member_id, merged_into_member_id, anonymized_at,
              created_at, updated_at, version, rsvp_updated_at)
  ON trips.trip_member TO app_api;
GRANT INSERT (id, trip_id, user_id, display_name, role, rsvp, pets_count, pets_size) ON trips.trip_member TO app_api;
GRANT UPDATE (rsvp, pets_count, pets_size, car_seats, display_name, rsvp_updated_at, updated_at, version)
  ON trips.trip_member TO app_api;
GRANT SELECT ON trips.v_member_constraint_self, trips.v_member_constraint_peer TO app_api;
GRANT INSERT (member_id, trip_id, origin_cell_id, district_id, district_name, max_drive_minutes, budget_pp_max_kurus,
              budget_mode, required_tags, preferred_tags)
  ON trips.member_constraint TO app_api;
-- Kısıt güncelleme (GRP-05 AC1): yalnız aktörün kendi satırı (politika `member_constraint_self`). Okuma görünümlerden;
-- tabloda yalnız güncellemenin WHERE ve sürüm artışı için gereken iki sütun okunabilir. Tercih etiketleri, üye ve
-- plan kimliği bu yoldan değişmez.
GRANT SELECT (member_id, version) ON trips.member_constraint TO app_api;
GRANT UPDATE (origin_cell_id, district_id, district_name, max_drive_minutes, budget_pp_max_kurus, budget_mode,
              required_tags, updated_at, version)
  ON trips.member_constraint TO app_api;
GRANT SELECT ON trips.poll TO app_api;
GRANT INSERT (id, trip_id, type, anonymous, closes_at, created_by_member_id, backup_decision_id, backup_reason) ON trips.poll TO app_api;
GRANT UPDATE (anonymous, status, closes_at, closed_at, closed_by, closed_by_member_id, version) ON trips.poll TO app_api;
GRANT INSERT (poll_id, trip_id, poll_type, start_date, end_date, place_id, plan_snapshot, snapshot_taken_at,
              source_plan_suggestion_id, plan_timeline, added_by_member_id)
  ON trips.poll_option TO app_api;
-- Seçenek okuma (GRP-05 AC5 grup radarı, GRP-06 oylama listesi): kaynak plan önerisinin kimliği okunmaz. Satır
-- kapsamı `poll_option_member_scope`.
GRANT SELECT (id, poll_id, trip_id, poll_type, start_date, end_date, place_id, plan_snapshot, snapshot_taken_at,
              plan_timeline, info_changed_at, added_by_member_id, created_at, removed_at)
  ON trips.poll_option TO app_api;
-- Plan kartının yenilenmesi (GRP-07 AC4): bağlam (öndeki tarih, kişi sayısı, kısıtlar) değişince kart ve rozet.
GRANT UPDATE (plan_snapshot, snapshot_taken_at, info_changed_at) ON trips.poll_option TO app_api;
GRANT SELECT, DELETE ON trips.vote TO app_api;
GRANT INSERT (option_id, member_id, poll_id, trip_id, poll_type, date_value, plan_rank) ON trips.vote TO app_api;
GRANT INSERT (trip_id, from_status, to_status, actor_kind, actor_member_id, reason)
  ON trips.trip_status_transition TO app_api;
-- Karar (GRP-08): satır kapsamı politikalarda; karar değişmez, yalnız yeniden açıldı işaretlenir (tetikleyici).
GRANT SELECT ON trips.trip_decision TO app_api;
GRANT INSERT (id, trip_id, decision_no, date_option_id, plan_option_id, start_date, end_date, place_id, plan_snapshot,
              decided_by_member_id, differs_from_winner, reason)
  ON trips.trip_decision TO app_api;
GRANT UPDATE (superseded_at, superseded_by_member_id, supersede_reason) ON trips.trip_decision TO app_api;
-- Rezervasyon durumu ve tarihleri (0085, G-12): satır kararla açılır (tetikleyici); api yalnız okur ve üç alanı değiştirir.
GRANT SELECT ON trips.trip_booking TO app_api;
GRANT UPDATE (status, deposit_due_on, free_cancel_until) ON trips.trip_booking TO app_api;
-- Maliyet girdileri (GRP-09): satır kapsamı politikalarda (yazma yalnız organizatörler). Kalem silinmez, yumuşak
-- silinir; ayar satırı plan başına tek.
GRANT SELECT ON trips.cost_manual_item TO app_api;
GRANT INSERT (id, trip_id, label, amount_kurus, scope, participant_count, created_by_member_id)
  ON trips.cost_manual_item TO app_api;
GRANT UPDATE (label, amount_kurus, scope, participant_count, deleted_at, version) ON trips.cost_manual_item TO app_api;
GRANT SELECT ON trips.cost_allocation TO app_api;
GRANT INSERT (trip_id, mode, plan_option_id, unit_allocation, activity_participants, set_by_member_id)
  ON trips.cost_allocation TO app_api;
GRANT UPDATE (mode, plan_option_id, unit_allocation, activity_participants, set_by_member_id, version)
  ON trips.cost_allocation TO app_api;
-- Karar anı maliyet görüntüsü (GRP-09 AC7): kilitte bir kez yazılır; UPDATE ve DELETE yok.
GRANT SELECT ON trips.cost_estimate TO app_api;
GRANT INSERT (trip_id, decision_id, headcount_going, headcount_maybe, allocation_mode, unit_allocation,
  allocation_options, manual_items, activity_participants, components, warnings,
  shared_per_person_min_kurus, shared_per_person_max_kurus, per_person_min_kurus,
  per_person_max_kurus, with_maybe_headcount, with_maybe_min_kurus, with_maybe_max_kurus,
  total_min_kurus, total_max_kurus)
  ON trips.cost_estimate TO app_api;
-- Ortak program (GRP-10): her etkin üye ekler ve düzenler; silme yumuşak (deleted_at), başkasınınkini yalnız
-- organizatörler siler (politika). Kaynak ve ekleyen değişmez.
GRANT SELECT ON trips.itinerary_item TO app_api;
GRANT INSERT (id, trip_id, day, start_time, title, note, place_id, experience_id, responsible_member_id,
  created_by_member_id, source, source_decision_id)
  ON trips.itinerary_item TO app_api;
GRANT UPDATE (day, start_time, title, note, place_id, experience_id, responsible_member_id, deleted_at, version)
  ON trips.itinerary_item TO app_api;
-- "Kim ne getiriyor" listesi (GRP-11): kural ortak programla aynı; şablon ve ekleyen değişmez.
GRANT SELECT ON trips.checklist_item TO app_api;
GRANT INSERT (id, trip_id, name, quantity, assignee_member_id, template_code, created_by_member_id)
  ON trips.checklist_item TO app_api;
GRANT UPDATE (name, quantity, assignee_member_id, done, deleted_at, version) ON trips.checklist_item TO app_api;
-- Davet (GRP-02): token hash'i ve amaç okunamaz (önizleme yalnız fonksiyonla); yalnız iptal sütunları güncellenir.
GRANT SELECT (id, trip_id, created_by_member_id, created_at, expires_at, max_uses, use_count, revoked_at,
              revoked_by_member_id)
  ON trips.trip_invite TO app_api;
GRANT INSERT (id, trip_id, token_hash, created_by_member_id, expires_at, max_uses) ON trips.trip_invite TO app_api;
GRANT UPDATE (revoked_at, revoked_by_member_id) ON trips.trip_invite TO app_api;

-- Masraf defteri (LED-01; 41 §3.7, §16.2). Her etkin üye harcama ekler; düzenleme ve silme ekleyene ve organizatörlere
-- (politika). Kimlik, plan, para birimi ve ekleyen güncellenemez. Paylar silinip yeniden yazılır (UPDATE yok).
-- Değişiklik kaydı ekle-yalnız ve api'ye okunmaz (admin ve destek sürecinde). Bütünlük denetimleri, sınır ve
-- birleştirme taşıması yalnız tetikleyicilerde; fonksiyonlara yetki verilmez.
REVOKE ALL ON ALL TABLES IN SCHEMA ledger FROM app_api, app_worker;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ledger FROM PUBLIC;
GRANT USAGE ON SCHEMA ledger TO app_api;
GRANT SELECT ON ledger.expense TO app_api;
GRANT INSERT (id, trip_id, payer_member_id, amount_kurus, description, category, spent_on, split_type,
  created_by_member_id)
  ON ledger.expense TO app_api;
GRANT UPDATE (payer_member_id, amount_kurus, description, category, spent_on, split_type, updated_by_member_id,
  deleted_at, deleted_by_member_id, version)
  ON ledger.expense TO app_api;
GRANT SELECT, INSERT, DELETE ON ledger.expense_share TO app_api;
-- Ödeyenler (LED-06, 0083): paylar gibi silinip yeniden yazılır; toplam ve en çok ödeyen kısıtta denetlenir.
GRANT SELECT, INSERT, DELETE ON ledger.expense_payer TO app_api;
GRANT INSERT (expense_id, trip_id, revision_no, change_type, changed_by_member_id, before, after)
  ON ledger.expense_revision TO app_api;
-- "Gönderdim / Aldım / Almadım" (LED-03): borçlu kendi adına açar; geçişleri iki taraf yapar (hangisinin hangisini
-- yaptığı tetikleyicide). Zamanlar, yeniden işaretleme sayısı ve geçersizleştirme yalnız veritabanında.
GRANT SELECT ON ledger.transfer TO app_api;
GRANT INSERT (id, trip_id, from_member_id, to_member_id, amount_kurus, note, created_by_member_id)
  ON ledger.transfer TO app_api;
GRANT UPDATE (status, note, confirmed_by_member_id, cancelled_by_member_id, cancel_reason, version)
  ON ledger.transfer TO app_api;
-- IBAN paylaşımı (LED-04): satır yalnız sahibince yazılır ve silinir; okuma kendi satırı ve aynı plandaki etkin
-- üyelerin satırı (politika). Şifre çözme anahtarı yalnız uygulamada; tabloda düz IBAN yok.
GRANT SELECT, DELETE ON ledger.payout_info TO app_api;
GRANT INSERT (user_id, iban_ciphertext, wrapped_dek, kek_key_id, key_version, iban_last4) ON ledger.payout_info TO app_api;
GRANT UPDATE (iban_ciphertext, wrapped_dek, kek_key_id, key_version, iban_last4, version) ON ledger.payout_info TO app_api;
-- Defter CSV bağlantısı (LED-05): organizatör ekler (politika); tablo okunmaz, bağlantı yalnız dar fonksiyonla tüketilir.
GRANT INSERT (trip_id, requested_by_member_id, token_hash) ON ledger.ledger_export TO app_api;
GRANT EXECUTE ON FUNCTION ledger.consume_ledger_export(bytea) TO app_api;
-- Borç bağlantısı (LED-07, 0083): token özeti api'ye okunmaz; kimliksiz uç yalnız dar fonksiyonla girer.
GRANT SELECT (id, trip_id, member_id, created_by_member_id, created_at, expires_at, last_used_at, revoked_at)
  ON ledger.settlement_link TO app_api;
GRANT INSERT (id, trip_id, member_id, created_by_member_id, token_hash) ON ledger.settlement_link TO app_api;
GRANT UPDATE (revoked_at, revoked_by_member_id) ON ledger.settlement_link TO app_api;
GRANT EXECUTE ON FUNCTION ledger.use_settlement_link(bytea) TO app_api;

-- Uygulama içi bildirim (NOT-01): api yalnız kendi bildirimini okur ve okundu işaretler (politika); worker yalnız
-- ekler ve alıcıları dar fonksiyonlarla hesaplar (plan ve defter tablolarına doğrudan yetki yok).
GRANT SELECT ON notifications.notification TO app_api;
GRANT UPDATE (read_at) ON notifications.notification TO app_api;
GRANT INSERT (recipient_user_id, recipient_member_id, type, trip_id, subject_id, title, body, dedupe_key)
  ON notifications.notification TO app_worker;
GRANT USAGE ON SCHEMA ledger TO app_worker;
GRANT EXECUTE ON FUNCTION trips.notice_audience(uuid, text), trips.notice_member(uuid), trips.notice_poll(uuid),
  trips.notice_decision(uuid), ledger.notice_expense(uuid, text), ledger.notice_transfer(uuid, text) TO app_worker;
-- Plan silindi bildirimi (0052): yalnız silinmiş planın kayıtlı üyeleri.
GRANT EXECUTE ON FUNCTION trips.notice_deleted_audience(uuid) TO app_worker;
-- Yeniden denenen iş kapanmış oylamayı duyurmasın (0073).
GRANT EXECUTE ON FUNCTION trips.notice_poll_is_open(uuid) TO app_worker;
-- E-posta bildirimleri ve günlük özet (NOT-02): worker işlem iletisi ekler (gizli yük yok), alıcının doğrulanmış
-- adresini yalnız fonksiyondan alır ve özet için bildirimleri okur.
GRANT INSERT (id, category, to_address, to_address_hmac, template_code, template_version, payload, dedupe_key,
  scope_user_id, scope_member_id, scope_trip_ids, not_after)
  ON notifications.email_outbox TO app_worker;
GRANT SELECT (id, recipient_user_id, recipient_member_id, type, trip_id, title, body, created_at, read_at, expires_at)
  ON notifications.notification TO app_worker;
GRANT EXECUTE ON FUNCTION notifications.notice_recipient_email(uuid, uuid) TO app_worker;
-- Haftalık tazelik özeti (0074, ADM-04): worker yalnız bölge ve alan başına sayı ile alıcı adreslerini alır.
GRANT EXECUTE ON FUNCTION catalog.freshness_digest(), identity.admin_digest_recipients() TO app_worker;
-- Bildirim kuyruğu (0078, ADM-06): worker süresi yaklaşan bildirimleri fonksiyonla alır (kimlik ve süre; metin ve tesis adı yok), alıcıları
-- ve bildirimin hâlâ açık olduğunu sorar; kapanan bildirimin sahibini yalnız sonuç haberi için görür.
GRANT EXECUTE ON FUNCTION catalog.claim_report_alerts(uuid, uuid[]), catalog.report_is_open(uuid), catalog.notice_report(uuid),
  identity.admin_report_recipients() TO app_worker;
-- Teslim anında güncel üyelik (D2-02, BUS-05): e-posta ve push gönderilmeden hemen önce alıcının planı yeniden sorulur.
GRANT EXECUTE ON FUNCTION notifications.recipient_active_trips(uuid, uuid, uuid[]) TO app_worker;
-- Zamanlanmış bildirimler ve plan yaşam döngüsü (NOT-J): oylamanın son 24 saati, tamamlanma ve arşivleme, "tarih
-- adayları geçti" ve hava uyarısı yalnız fonksiyonlarla; `trips.scheduled_notice` tablosuna yetki yok.
GRANT EXECUTE ON FUNCTION trips.due_poll_reminders(integer), trips.notice_poll_nonvoters(uuid),
  trips.complete_due_trips(integer), trips.archive_due_trips(integer), trips.due_dates_passed(integer),
  trips.weather_watch(numeric, numeric), trips.record_weather_alert(uuid, uuid, text),
  trips.due_booking_reminders(integer), trips.notice_booking(uuid, text, date),
  trips.due_nature_alerts(integer), trips.notice_nature(uuid, uuid), trips.schedule_idle_purges(integer),
  trips.notice_merge(uuid) TO app_worker;
-- Mobil push cihazları (NOT-03): api tabloya erişmez, kaydı ve silmeyi yalnız aktör bağlamıyla çalışan iki
-- fonksiyonla yapar (token geri okunamaz). worker gönderim için okur ve geçersiz token'ı iptal eder.
GRANT EXECUTE ON FUNCTION notifications.register_device(text, text, text, text), notifications.delete_device(uuid) TO app_api;
GRANT SELECT (id, user_id, platform, provider, token, revoked_at) ON notifications.device_token TO app_worker;
GRANT UPDATE (revoked_at) ON notifications.device_token TO app_worker;
-- Hesap silme (ACC-05): talep ve geri alma yalnız aktör bağlamıyla çalışan iki fonksiyonla; silme kaydı tablosuna
-- uygulama rollerinin yetkisi yok. Kalıcı hesap silme ve süresi dolan planın silinmesi yalnız worker'da, fonksiyonla.
GRANT EXECUTE ON FUNCTION identity.request_account_deletion(), identity.restore_account() TO app_api;
-- worker'ın identity şemasında yalnız bu iki fonksiyona yetkisi var; tablolara yok.
GRANT USAGE ON SCHEMA identity TO app_worker;
GRANT EXECUTE ON FUNCTION identity.due_account_deletions(integer), identity.purge_account(uuid),
  trips.purge_due_trips(integer) TO app_worker;

-- Rıza ve İYS (ACC-06): worker rıza tablosunu okuyamaz. Pazarlama iletisinden önce güncel rızayı, İYS aktarımı için
-- bekleyen pazarlama satırlarını yalnız bu fonksiyonlarla görür; yalnız aktarım durumunu yazar.
GRANT EXECUTE ON FUNCTION identity.due_iys_consents(integer), identity.mark_iys_consents(uuid[], text),
  identity.marketing_email_allowed(text) TO app_worker;
-- Telefon bildiriminin sonucu (0087, G-07): worker satırı yalnız bu fonksiyonla yazar, tabloyu okuyamaz.
GRANT EXECUTE ON FUNCTION notifications.record_push(uuid, uuid, text, text) TO app_worker;
-- 0059 (D5-07, D5-09): taşıyıcıya devirden hemen önce bağlantının bu alıcıya ait olduğu ve adresin güncel kararı.
GRANT EXECUTE ON FUNCTION identity.marketing_delivery_check(text, bytea) TO app_worker;

-- Veri dışa aktarma (ACC-07): tabloya yetki yok; talep ve bağlantı aktör bağlamıyla, indirme kimliksiz ve tek seferlik.
-- Belgeyi üreten `identity.data_export_document` yalnız sahibinindir.
GRANT EXECUTE ON FUNCTION identity.request_data_export(), identity.issue_data_export_link(uuid, uuid, bytea),
  identity.consume_data_export(bytea) TO app_api;

-- Analitik (PLT-01): uygulama rolleri analitik tablolarını okuyamaz ve doğrudan yazamaz. api olayı yalnız kayıt
-- fonksiyonuyla yazar (rıza kontrolü fonksiyonda) ve rıza geri alınınca kişinin satırlarını siler; worker yalnız
-- saklama süresi geçenleri siler. North Star görünümü yalnız sahibin (operatör raporu).
GRANT EXECUTE ON FUNCTION platform.record_analytics(text, text, uuid, bytea, bytea),
  platform.forget_analytics_actor(uuid, bytea) TO app_api;
GRANT EXECUTE ON FUNCTION platform.purge_analytics(integer) TO app_worker;

-- Saklama işi (0057; 41 §15): worker yalnız adım listesini, adım fonksiyonunu ve kayıt fonksiyonunu çağırır. Tablolara
-- silme yetkisi verilmez; bölüm düşürme fonksiyonu yalnız adım fonksiyonundan çağrılır.
GRANT EXECUTE ON FUNCTION platform.retention_steps(), platform.retention_step(text, integer),
  platform.record_retention_run(text, timestamptz, integer, text) TO app_worker;
-- 0058: 0057'nin adım fonksiyonu yeni adım fonksiyonunun içinden çağrılır; worker onu doğrudan çağıramaz.
REVOKE ALL ON FUNCTION platform.retention_step_0057(text, integer) FROM app_worker;
-- 0060: 0059'un adım fonksiyonu yeni adım fonksiyonunun içinden çağrılır (D5-08 ile aynı kural).
REVOKE ALL ON FUNCTION platform.retention_step_0059(text, integer) FROM app_worker;
-- 0063: 0060'ın adım fonksiyonu da yalnız yeni adım fonksiyonunun içinden.
REVOKE ALL ON FUNCTION platform.retention_step_0060(text, integer) FROM app_worker;
-- 0064: 0063'ün adım fonksiyonu da yalnız yeni adım fonksiyonunun içinden.
REVOKE ALL ON FUNCTION platform.retention_step_0063(text, integer) FROM app_worker;
-- 0065: 0064'ün adım fonksiyonu da yalnız yeni adım fonksiyonunun içinden.
REVOKE ALL ON FUNCTION platform.retention_step_0064(text, integer) FROM app_worker;
-- 0079: 0068'in adım fonksiyonu da yalnız yeni adım fonksiyonunun içinden.
REVOKE ALL ON FUNCTION platform.retention_step_0068(text, integer) FROM app_worker;
-- 0083: 0080'in adım fonksiyonu da yalnız yeni adım fonksiyonunun içinden (0079 dahil).
REVOKE ALL ON FUNCTION platform.retention_step_0079(text, integer) FROM app_worker;
REVOKE ALL ON FUNCTION platform.retention_step_0080(text, integer) FROM app_worker;

-- İş izleme (0063; ADM-10, A-14): worker iş sonucunu, kuyruk anlık görüntüsünü ve nabzını yalnız fonksiyonla yazar,
-- panel komutunu yalnız fonksiyonla alır ve sonuçlandırır; tablolara yetki yok. api yalnız kendi nabzını yazar.
GRANT EXECUTE ON FUNCTION platform.record_job_run(text, text, text, integer, text, text, integer),
  platform.record_job_snapshot(uuid, integer, boolean, jsonb), platform.claim_job_command(),
  platform.finish_job_command(uuid, boolean, text, integer) TO app_worker;
GRANT EXECUTE ON FUNCTION platform.record_api_heartbeat(uuid, integer, boolean) TO app_api;
-- Dış bağlantıların durumu (0082; ADM-12, A-16): her süreç yalnız kendi adına yazar; tabloyu yalnız panel okur.
GRANT EXECUTE ON FUNCTION platform.record_api_integrations(uuid, jsonb) TO app_api;
GRANT EXECUTE ON FUNCTION platform.record_worker_integrations(uuid, jsonb) TO app_worker;

-- Admin süreci (ADM-S, 0060; 40 §8.7, 41 §16): `app_admin` yalnız admin kimliği, oturumu ve SSO girişimi tablolarına
-- erişir. Rol ataması salt okunur: ADM-07 gelene kadar yalnız ilk kurulum fonksiyonu (migrator) yazar. Katalog, kullanıcı,
-- bildirim ve AI tablolarına erişim yok; genel bakış (A-01) yalnız sayı döndüren fonksiyonla. Denetim kaydı ve güvenlik
-- olayı yalnız eklenir. Oturum ve girişim sütunları dar: oluşturma anı, son kullanım ve iptal sütunları eklemede
-- verilmez (veritabanı varsayılanı), kimlik ve MFA kanıtı güncellenmez (tetikleyici).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_admin') THEN
    RAISE EXCEPTION 'app_admin rolü yok: önce uygulama rolleri kurulur (yerelde pnpm db:roles)' USING ERRCODE = '42704';
  END IF;
END
$$;
REVOKE ALL ON ALL TABLES IN SCHEMA catalog, identity, platform, notifications, outbound, trips, ledger, assistant, geo, media,
  radar, weather FROM app_admin;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA platform FROM app_admin;
GRANT USAGE ON SCHEMA identity, platform TO app_admin;
GRANT SELECT ON identity.admin_user TO app_admin;
GRANT INSERT (idp_issuer, idp_subject, email, display_name) ON identity.admin_user TO app_admin;
GRANT UPDATE (email, display_name, last_login_at) ON identity.admin_user TO app_admin;
GRANT SELECT ON identity.admin_role_assignment TO app_admin;
GRANT SELECT ON identity.admin_session TO app_admin;
GRANT INSERT (token_hash, admin_user_id, amr, acr, authenticated_at, idle_expires_at, absolute_expires_at)
  ON identity.admin_session TO app_admin;
GRANT UPDATE (last_seen_at, idle_expires_at, last_reauth_at, revoked_at, revoke_reason) ON identity.admin_session TO app_admin;
GRANT SELECT ON identity.admin_oidc_attempt TO app_admin;
GRANT INSERT (id, purpose, session_id, state_hash, binding_hash, nonce_hash, expires_at) ON identity.admin_oidc_attempt TO app_admin;
GRANT UPDATE (status, finished_at) ON identity.admin_oidc_attempt TO app_admin;
-- Şifreli giriş (0064; AUT-01, AUT-04, PWD-04): hesap, kullanıcı adı ve şifre yalnız operatör komutuyla (tablo sahibi)
-- yazılır; api-admin özeti okur ve yalnız maliyet yükseltmede yeniler (`password_hash`; değişim anı ve kullanıcı adı
-- verilmez). TOTP sırrı bir kez eklenir, yalnız kabul edilen adım ilerler; silme (sıfırlama) yok. Giriş bileti dar
-- sütunlarla açılır; bağlama, aşama ve süre güncellenmez (tetikleyici).
GRANT SELECT ON identity.admin_local_credential TO app_admin;
GRANT UPDATE (password_hash) ON identity.admin_local_credential TO app_admin;
GRANT SELECT ON identity.admin_totp TO app_admin;
GRANT INSERT (admin_user_id, secret_enc, last_step) ON identity.admin_totp TO app_admin;
GRANT UPDATE (last_step) ON identity.admin_totp TO app_admin;
GRANT SELECT ON identity.admin_password_attempt TO app_admin;
GRANT INSERT (id, admin_user_id, binding_hash, stage, pending_secret_enc, expires_at) ON identity.admin_password_attempt TO app_admin;
GRANT UPDATE (failed_count, status, finished_at, pending_secret_enc) ON identity.admin_password_attempt TO app_admin;
-- Kayıt ve e-postayla şifre yenileme (0065; AUT-02, AUT-04, MAIL-01): bağlantı ve kayıt dar sütunlarla açılır, yalnız
-- yeni istekle kapatılır (`superseded`); token'ın kendisi hiçbir tabloda yok. Kayıttaki şifre özeti ve token özeti
-- okunamaz. Bağlantıyı tüketip şifreyi değiştirmek, kaydı tamamlayıp hesap açmak ve güvenlik e-postasını kuyruğa
-- yazmak yalnız migrator sahipli fonksiyonlarla: api-admin hesap açamaz, `password_changed_at` yazamaz, bildirim ve olay
-- kutusuna doğrudan erişemez.
GRANT SELECT ON identity.admin_password_reset TO app_admin;
GRANT INSERT (id, admin_user_id, token_hash, expires_at) ON identity.admin_password_reset TO app_admin;
GRANT UPDATE (status, finished_at) ON identity.admin_password_reset TO app_admin;
GRANT SELECT (id, username, email, status, created_at, expires_at, finished_at) ON identity.admin_registration TO app_admin;
GRANT INSERT (id, token_hash, username, email, display_name, password_hash, expires_at) ON identity.admin_registration TO app_admin;
GRANT UPDATE (status, finished_at) ON identity.admin_registration TO app_admin;
GRANT EXECUTE ON FUNCTION identity.admin_reset_password(bytea, text), identity.admin_complete_registration(bytea), identity.admin_registration_password(bytea),
  identity.admin_enqueue_email(uuid, text, text, bytea, integer, bytea, bytea, integer, text, text, text) TO app_admin;
-- Telefonla giriş (0066; AUT-01, AUT-02, AZ-05): numarayı yalnız operatör komutu (tablo sahibi) bağlar; api-admin okur.
-- Kod girişimi dar sütunlarla açılır, yalnız sayaç ve durum değişir (bağlama ve süre tetikleyiciyle değişmez). SMS kutusuna
-- ve olay kutusuna doğrudan yazamaz: yalnız `identity.admin_enqueue_sms` (alıcıyı fonksiyon girişimin hesabından okur).
-- Bilet tablosunda birinci adım (`first_factor`) yalnız eklenirken yazılır.
GRANT SELECT ON identity.admin_phone TO app_admin;
GRANT SELECT ON identity.admin_phone_challenge TO app_admin;
GRANT INSERT (id, admin_user_id, challenge_hash, code_hash, expires_at) ON identity.admin_phone_challenge TO app_admin;
GRANT UPDATE (failed_count, status, finished_at) ON identity.admin_phone_challenge TO app_admin;
GRANT INSERT (first_factor) ON identity.admin_password_attempt TO app_admin;
GRANT EXECUTE ON FUNCTION identity.admin_enqueue_sms(uuid, uuid, bytea, bytea, integer, text, text) TO app_admin;
-- Giriş sağlayıcıları (0067; ADM-16, AZ-05, KEY-01): panel satırları okur ve yazar; satır eklenemez ve silinemez (üç satır
-- migration'da). Sağlayıcı adı ve sürüm kuralı tetikleyicide. Deneme SMS'i kutuya yalnız fonksiyonla: alıcı oturumdaki
-- admin rolündeki kişinin bağlı numarası.
GRANT SELECT ON platform.login_provider TO app_admin;
GRANT UPDATE (enabled, settings, secret_ciphertext, secret_wrapped_dek, secret_key_version, secret_hints, version, updated_by,
  updated_at) ON platform.login_provider TO app_admin;
GRANT EXECUTE ON FUNCTION identity.admin_enqueue_test_sms(uuid, uuid, text, text) TO app_admin;
-- Google ve Apple ile giriş (0068; ADM-16 Faz B; AUT-01, TOK-03, AZ-05): girişim dar sütunlarla açılır; bağlama, süre ve
-- sağlayıcı değişmez, durum tek yönlü (tetikleyici). Sağlayıcı kimliği yalnız yerel hesaba bağlanır (tetikleyici);
-- bağ değişmez, kişi kendi bağını siler. Hesap açma yetkisi bu akışta kullanılmaz (JIT yok).
GRANT SELECT ON identity.admin_social_attempt TO app_admin;
GRANT INSERT (id, provider, state_hash, binding_hash, nonce_hash, expires_at) ON identity.admin_social_attempt TO app_admin;
GRANT UPDATE (status, issuer, subject, email, email_verified, handoff_hash, handoff_expires_at, finished_at)
  ON identity.admin_social_attempt TO app_admin;
GRANT SELECT, DELETE ON identity.admin_external_identity TO app_admin;
GRANT INSERT (provider, issuer, subject, admin_user_id, email) ON identity.admin_external_identity TO app_admin;
GRANT UPDATE (last_login_at) ON identity.admin_external_identity TO app_admin;
GRANT INSERT ON platform.audit_log, platform.security_event TO app_admin;
GRANT EXECUTE ON FUNCTION platform.admin_overview() TO app_admin;
-- ADM-07 (0062): rol talebi, karar ve devre dışı bırakma yalnız migrator sahipli fonksiyonlarla; fonksiyon aktörü
-- oturumdan çözer (istemcinin söylediği kimlik kullanılmaz). Talep tablosu ve denetim kaydı salt okunur (A-17, A-18).
GRANT SELECT ON identity.admin_role_change_request TO app_admin;
GRANT SELECT ON platform.audit_log TO app_admin;
GRANT EXECUTE ON FUNCTION identity.admin_role_request(uuid, uuid, text, text, text, text, inet),
  identity.admin_role_decide(uuid, uuid, boolean, integer, text, text, inet),
  identity.admin_deactivate(uuid, uuid, integer, text, text, inet) TO app_admin;
-- ADM-10 parça 1 (0063, A-14): sistem durumu ve iş geçmişi salt okunur (kişisel veri yok; hata metni ve iş verisi
-- tutulmaz). Komut yalnız fonksiyonla: aktör oturumdan, yeniden doğrulama ve denetim kaydı fonksiyonda.
GRANT SELECT ON platform.job_run, platform.queue_state, platform.service_heartbeat, platform.job_command,
  platform.retention_run TO app_admin;
GRANT EXECUTE ON FUNCTION platform.admin_job_command(uuid, text, text, uuid, text, text, inet) TO app_admin;
-- ADM-10 parça 2 (0070, A-19): gönderim kutuları yalnız maskeli alıcı döndüren fonksiyonlarla; tablolara yetki yok.
GRANT EXECUTE ON FUNCTION platform.admin_delivery_summary(), platform.admin_email_deliveries(text, text, text, uuid, integer),
  platform.admin_sms_deliveries(text, uuid, integer), platform.admin_iys_deliveries(text, bigint, integer, uuid),
  platform.admin_push_deliveries(text, uuid, integer) TO app_admin;
-- Takılan İYS kararı ve adrese göre pazarlama kararı (0087; G-07, G-26): aktör oturumdan, denetim kaydı fonksiyonda.
GRANT EXECUTE ON FUNCTION identity.admin_iys_command(uuid, uuid, text, text, text, inet),
  identity.admin_marketing_lookup(uuid, text, text, inet) TO app_admin;
-- ADM-10 parça 3 (0071, A-20): analitik ve talep yalnız toplu sayı döndüren fonksiyonlarla; tablolara yetki yok.
GRANT EXECUTE ON FUNCTION platform.admin_north_star(integer), platform.admin_analytics_counters(integer),
  platform.admin_analytics_consented(integer), platform.admin_search_demand(integer, integer),
  platform.admin_saved_search_count(), platform.admin_place_questions(integer) TO app_admin;
-- ADM-01, ADM-02, ADM-03 (0072; AZ-05, BUS-01): panel yayın tablolarını yalnız okur. Taslak güncellenir (sürüm ve düzenleyen
-- tetikleyicide), satır fonksiyonla açılır. Yayına geçiş, karar, belge doğrulama, fiyat ve yayından kaldırma yalnız
-- migrator sahipli fonksiyonlarla; fonksiyon aktörü oturumdan çözer. Medya: yükleme bileti eklenir, yükleme anı ve
-- silme işareti yazılır; tarama sonucu ve dosya anahtarı yalnız worker'ın.
GRANT USAGE ON SCHEMA catalog, media, geo TO app_admin;
GRANT SELECT ON catalog.place, catalog.place_draft, catalog.revision, catalog.license, catalog.unit, catalog.experience,
  catalog.price_observation, catalog.place_media, catalog.subtype, catalog.tag, catalog.v_admin_region, geo.v_district TO app_admin;
GRANT UPDATE (document, license, license_version, license_entered_by_admin_id, editor_ids, version, updated_by_admin_id, updated_at)
  ON catalog.place_draft TO app_admin;
GRANT EXECUTE ON FUNCTION catalog.place_document(uuid), catalog.ensure_place_draft(uuid),
  catalog.region_covers(uuid, double precision, double precision),
  catalog.admin_create_place(uuid, uuid, text, jsonb, text, inet),
  catalog.admin_submit_revision(uuid, uuid, text, integer, text, text, inet),
  catalog.admin_decide_revision(uuid, uuid, text, integer, text, text, inet),
  catalog.admin_unpublish_place(uuid, uuid, text, text, text, integer, uuid, text, inet),
  catalog.admin_verify_license(uuid, uuid, integer, text, text, text, text, timestamptz, uuid, text, text, inet),
  catalog.admin_add_price(uuid, uuid, text, uuid, bigint, text, text, date, date, smallint, timestamptz, text, text, inet),
  catalog.admin_retract_price(uuid, uuid, text, inet) TO app_admin;
-- Tazelik panosu (0074, ADM-04): satırlar görünümden; fotoğraf gözden geçirmesi yalnız fonksiyonla.
GRANT SELECT ON catalog.v_freshness TO app_admin;
GRANT EXECUTE ON FUNCTION catalog.admin_review_photos(uuid, uuid, text, inet) TO app_admin;
-- Tatil takvimi (0085, A-24): okuma tablodan (iptal edilenler dahil), yazma yalnız fonksiyonla.
GRANT SELECT ON catalog.holiday, catalog.v_holiday TO app_admin;
GRANT EXECUTE ON FUNCTION catalog.admin_save_holiday(uuid, uuid, text, text, text, date, date, boolean, text, text, integer, text, inet) TO app_admin;
-- Doğa uyarıları (0086, A-25): okuma tablolardan (iptal edilen ve süresi geçen dahil), yazma yalnız fonksiyonla.
GRANT SELECT ON catalog.nature_alert, catalog.nature_alert_district TO app_admin;
GRANT EXECUTE ON FUNCTION catalog.nature_alert_place_count(uuid) TO app_admin;
GRANT EXECUTE ON FUNCTION catalog.admin_save_nature_alert(uuid, uuid, text, text, text, text, date, date, text, text, uuid[], text, integer, text, inet) TO app_admin;
-- Bildirim kuyruğu (0078, ADM-06): bildirenin kimliği yalnız takma adla, görünümden; `catalog.report` tablosuna yetki yok.
GRANT SELECT ON catalog.v_admin_report TO app_admin;
GRANT EXECUTE ON FUNCTION catalog.admin_create_official_notice(uuid, uuid, uuid, timestamptz, text, text, uuid, text, inet),
  catalog.admin_update_report(uuid, uuid, integer, text, boolean, uuid, text, text, text, inet),
  catalog.admin_bulk_takedown(uuid, uuid[], text, text, uuid, text, inet) TO app_admin;
-- Bayrak, ayar, sıralama ve kapalı beta (0079, ADM-09): panel değerleri ve geçmişi okur; yazma yalnız oturumu, rolü ve (sözleşmede yazıyorsa)
-- yeniden doğrulamayı denetleyen fonksiyonlarla. Davet kodunun HMAC'i ve bekleme listesindeki adres panele açık değil (LOG-02).
GRANT SELECT ON platform.feature_flag, platform.setting, platform.config_version TO app_admin;
GRANT USAGE ON SCHEMA radar TO app_admin;
GRANT SELECT ON radar.ranking_version TO app_admin;
GRANT SELECT ON identity.v_admin_beta_invite TO app_admin;
GRANT EXECUTE ON FUNCTION platform.admin_set_config(uuid, text, text, jsonb, text, integer, text, inet),
  platform.admin_rollback_config(uuid, uuid, integer, text, text, inet),
  radar.admin_create_ranking(uuid, uuid, numeric[], text, text, inet),
  radar.admin_activate_ranking(uuid, uuid, integer, text, text, inet),
  identity.admin_create_beta_invite(uuid, uuid, bytea, text, integer, timestamptz, text, text, inet),
  identity.admin_revoke_beta_invite(uuid, uuid, text, inet),
  identity.admin_waitlist(text, text, uuid, integer), identity.admin_waitlist_counts(),
  identity.admin_invite_waitlist(uuid, uuid[], integer, text, inet),
  identity.admin_set_waitlist_removed(uuid, uuid, boolean, text, inet) TO app_admin;
-- AI yönetimi (0081, ADM-11; AI-03, API-02): defter kişisiz görünümden, sayaç yalnız toplam olarak; fiyat ve devre kesici yalnız fonksiyonla yazılır.
GRANT USAGE ON SCHEMA assistant TO app_admin;
GRANT SELECT ON assistant.model_price, assistant.narration_breaker, assistant.service_state, assistant.v_admin_ai_call, assistant.v_admin_ai_spend TO app_admin;
GRANT EXECUTE ON FUNCTION assistant.admin_add_price(uuid, uuid, text, text, text, bigint, bigint, bigint, bigint, numeric, text, timestamptz, uuid, text, text, inet),
  assistant.admin_close_breaker(uuid, integer, text, text, inet) TO app_admin;
-- Entegrasyonlar ve güvenlik (0082, ADM-12; LOG-02, API-02): güvenlik olayı tablosu değil, IP'si maskeli ve adres özeti olmayan görünüm.
GRANT SELECT ON platform.integration_state, platform.v_admin_security_event TO app_admin;
GRANT EXECUTE ON FUNCTION platform.record_admin_integrations(uuid, jsonb) TO app_admin;
-- Davetin kodunu ve e-postasını worker yazar (0079): adresi yalnız davet anında, tek kayıt için görür.
GRANT EXECUTE ON FUNCTION identity.claim_waitlist_invite(uuid, bytea, text), identity.confirm_waitlist_invite(uuid) TO app_worker;
-- Silme bildirimi gönderilmeden hemen önce talebin hâlâ beklediği sorulur (0084).
GRANT EXECUTE ON FUNCTION identity.deletion_notice_is_live(uuid) TO app_worker;
-- Davet kodu iletinin şifreli yükünde gider (KEY-01). Worker bu sütunları zaten güncelleyebiliyordu; ekleme hakkı yeni bilgi açmaz.
GRANT INSERT (secret_payload_ciphertext, secret_wrapped_dek, secret_key_version) ON notifications.email_outbox TO app_worker;
-- Destek görünümü (0080, ADM-08; AZ-04, API-02, LOG-01): kullanıcı, plan ve masraf tablolarına yetki yok; yalnız maskeli dönen ve her
-- çağrıyı denetim kaydına yazan fonksiyonlar. `trips` şemasında panelin başka hiçbir yetkisi yoktur.
GRANT USAGE ON SCHEMA trips TO app_admin;
GRANT EXECUTE ON FUNCTION identity.admin_support_find_user(uuid, text, text, inet), identity.admin_support_get_user(uuid, uuid, text, inet),
  identity.admin_support_unmask(uuid, uuid, text, text, text, inet),
  identity.admin_support_request_deletion(uuid, uuid, text, text, text, text, inet),
  trips.admin_support_trip(uuid, uuid, text, inet),
  trips.admin_support_merge_members(uuid, uuid, uuid, uuid, text, text, integer, text, text, text, inet) TO app_admin;
-- Destekten silinen hesap: e-postanın alıcısını worker (tek satır), analitik takma kimliğini yalnız api bilir.
GRANT EXECUTE ON FUNCTION identity.support_deletion_recipient(uuid) TO app_worker;
GRANT EXECUTE ON FUNCTION identity.support_deletions_to_forget(integer), identity.forget_support_deletion(uuid, bytea) TO app_api;
-- Dış bağlantılar (0075, ADM-05; EXT-01, AZ-04): panel yalnız görünümleri ve alan adı isteklerini okur, temel tabloları ve tıklama
-- satırlarını göremez. Yazma yalnız migrator sahipli fonksiyonlarla; fonksiyon aktörü oturumdan çözer.
GRANT USAGE ON SCHEMA outbound TO app_admin;
GRANT SELECT ON outbound.v_admin_link, outbound.v_admin_partner, outbound.v_admin_domain, outbound.domain_request TO app_admin;
GRANT EXECUTE ON FUNCTION outbound.admin_create_partner(uuid, text, text, text, text, text[], boolean, boolean, text, inet),
  outbound.admin_update_partner(uuid, uuid, text, text, text, text[], boolean, boolean, integer, text, inet),
  outbound.admin_request_domain(uuid, text, text, text, text, inet),
  outbound.admin_decide_domain(uuid, uuid, text, text, text, inet),
  outbound.admin_revoke_domain(uuid, text, text, text, inet),
  outbound.admin_create_link(uuid, uuid, uuid, text, uuid, text, text, text, inet),
  outbound.admin_update_link(uuid, uuid, text, text, boolean, integer, text, inet),
  outbound.admin_delete_link(uuid, uuid, integer, text, inet) TO app_admin;

-- ADM-18 (0077): sağlayıcılar. Panel anahtarın zarfını okuyamaz (yalnız görünüm ve fonksiyon); app_api hiçbirini göremez.
GRANT SELECT ON outbound.v_admin_provider, outbound.v_admin_provider_product, outbound.v_admin_provider_request, outbound.provider_destination,
  outbound.provider_call, outbound.provider_booking TO app_admin;
GRANT EXECUTE ON FUNCTION outbound.admin_save_provider(uuid, text, integer, jsonb, uuid, bytea, bytea, integer, text, boolean, text, inet),
  outbound.admin_request_provider(uuid, uuid, text, text, uuid, uuid, text, text, text, text, inet),
  outbound.admin_link_product(uuid, uuid, text, uuid, text, text, inet) TO app_admin;
GRANT USAGE ON SCHEMA outbound TO app_worker;
GRANT SELECT ON outbound.provider, outbound.provider_request, outbound.provider_product, outbound.provider_call TO app_worker;
GRANT UPDATE (blocked_until, last_ok_at, last_error_at, last_error_code, destinations_at, bookings_at) ON outbound.provider TO app_worker;
GRANT UPDATE (status, error_code, retry_at, total, result, finished_at, expires_at) ON outbound.provider_request TO app_worker;
GRANT UPDATE (status, checked_at, from_price, currency, rating, review_count, offer_at, offer_expires_at) ON outbound.provider_product TO app_worker;
GRANT INSERT ON outbound.provider_call TO app_worker;
GRANT SELECT, INSERT, DELETE ON outbound.provider_destination TO app_worker;
GRANT EXECUTE ON FUNCTION outbound.record_provider_booking(text, text, text, text, date, text, timestamptz), outbound.sweep_provider_data() TO app_worker;
-- Aday tesisler (0076, ADM-17; İL-11, AZ-05): kaynak kayıtlarının tamamını (`source_place`) panel okumaz, tür kodlarını fonksiyonla
-- görür. Yazma yalnız fonksiyonlarla. Worker yalnız zamanı gelen kuralı çalıştırır; app_api şemayı hiç göremez.
REVOKE ALL ON ALL TABLES IN SCHEMA research FROM app_api, app_worker, app_admin;
GRANT USAGE ON SCHEMA research TO app_admin, app_worker;
GRANT SELECT ON research.source, research.import_rule, research.import_run, research.v_candidate TO app_admin;
GRANT EXECUTE ON FUNCTION research.source_codes(text, uuid),
  research.admin_save_rule(uuid, uuid, integer, jsonb, text, inet),
  research.admin_delete_rule(uuid, uuid, integer, text, inet),
  research.admin_run_rule(uuid, uuid, text, inet),
  research.admin_decide_candidate(uuid, uuid, integer, text, text, text, inet),
  research.admin_convert_candidate(uuid, uuid, integer, uuid, text, inet) TO app_admin;
GRANT EXECUTE ON FUNCTION research.run_next_rule() TO app_worker;
GRANT SELECT ON media.media TO app_admin;
GRANT INSERT (id, kind, quarantine_key, uploaded_by_admin_id, place_id, declared_mime, extension, size_bytes, sha256, rights_source,
  rights_document_media_id, rights_note, review_due_at, upload_expires_at) ON media.media TO app_admin;
GRANT UPDATE (uploaded_at, deleted_at, updated_at, version) ON media.media TO app_admin;
-- Kanıt ve izin belgesinin silinmesi (0093, G-113): kullanım denetimi, yeniden doğrulama ve kayıt fonksiyonda.
GRANT EXECUTE ON FUNCTION media.admin_erase_document(uuid, uuid, integer, text, text, inet) TO app_admin;
-- Olay kutusu yalnız eklenir ve yalnız yayın ve medya olayları (tetikleyici, 0072); idempotency satırları satır düzeyi güvenlikle yalnız admin'in (G-29).
GRANT INSERT ON platform.outbox TO app_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON platform.idempotency_key TO app_admin;
-- Üretim koruması (OPS-01): admin süreci de sentetik fikstürlü üretim veritabanında başlamaz (yalnız sayım).
GRANT USAGE ON SCHEMA catalog TO app_admin;
GRANT EXECUTE ON FUNCTION catalog.synthetic_place_count() TO app_admin;
-- Firma paneli (0095, G-107; AZ-01, AZ-02): tablolara doğrudan yetki yok. Aktör oturum bağlamından (`app.user_id`) ya da yönetici
-- oturumundan alınır; belgelerin dosyası biletle iner.
GRANT EXECUTE ON FUNCTION catalog.place_role(uuid),
  catalog.business_start_claim(uuid, uuid, jsonb, text, text, text, text, text, text, text),
  catalog.business_update_claim(uuid, integer, jsonb, text, text, text, text, text, text, text),
  catalog.business_add_document(uuid, uuid, text, text, text, integer, text),
  catalog.business_remove_document(uuid, uuid),
  catalog.business_submit_claim(uuid, integer),
  catalog.business_withdraw_claim(uuid, integer),
  catalog.business_appeal_claim(uuid, integer, text),
  catalog.my_business_claims(uuid), catalog.my_business_places(uuid) TO app_api;
GRANT USAGE ON SCHEMA media TO app_api;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA media FROM PUBLIC;
GRANT EXECUTE ON FUNCTION media.finish_user_upload(uuid, integer, bytea) TO app_api;
GRANT EXECUTE ON FUNCTION catalog.admin_business_claims(uuid, text, uuid, integer), catalog.admin_business_claim(uuid, uuid),
  catalog.admin_check_claim_phone(uuid, uuid, integer, text, text, text, text, inet),
  catalog.admin_decide_business_claim(uuid, uuid, integer, text, text[], text, text, text, uuid, text, inet),
  catalog.admin_place_members(uuid, uuid, text, uuid, integer),
  catalog.admin_revoke_place_member(uuid, uuid, integer, text, text, inet) TO app_admin;
GRANT EXECUTE ON FUNCTION catalog.notice_business_claim(uuid), catalog.notice_place_name(uuid) TO app_worker;
REVOKE ALL ON FUNCTION platform.retention_step_0093(text, integer) FROM app_worker;
-- İşletmenin önerileri (0096, G-107): üyenin okuması ve yazması, yönetimin kuyruğu ve kararı; tabloya doğrudan yetki yok.
GRANT EXECUTE ON FUNCTION catalog.my_business_place(uuid), catalog.my_business_change(uuid),
  catalog.my_business_changes(uuid, text, uuid, integer), catalog.business_photo_key(uuid),
  catalog.business_propose_info(uuid, uuid, jsonb, text),
  catalog.business_propose_file(uuid, uuid, uuid, text, text, text, text, text, text, integer, text),
  catalog.business_cancel_upload(uuid), catalog.business_withdraw_change(uuid, integer) TO app_api;
GRANT EXECUTE ON FUNCTION catalog.admin_business_changes(uuid, text, text, uuid, uuid, integer), catalog.admin_business_change(uuid, uuid),
  catalog.admin_decide_business_change(uuid, uuid, integer, text, text[], text, text, text, text, inet),
  catalog.admin_business_queue() TO app_admin;
GRANT EXECUTE ON FUNCTION catalog.notice_business_change(uuid) TO app_worker;
REVOKE ALL ON FUNCTION platform.retention_step_0095(text, integer) FROM app_worker;

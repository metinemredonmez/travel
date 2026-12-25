// Arka uçtan gelen sabit kodların panelde okunan karşılığı (ADM-10; A-14, A-19, A-20), TR ve EN.
// Yalnız veri ve saf fonksiyon: API'nin sözleşme testi (apps/api/test/contract/panel-labels.unit.test.ts) bu dosyayı
// okur ve arka uçtaki her kuyruk, saklama adımı, şablon ve ölçüm olayının iki dilde karşılığı olduğunu denetler.
// Bilinmeyen kod gizlenmez: kodun kendisi yazılır (`label`, `reasonText`).

export interface Described {
  name: string;
  what: string;
}

export interface OpsCodes {
  services: Record<string, string>;
  serviceState: Record<string, string>;
  queues: Record<string, Described>;
  health: Record<string, Described>;
  trigger: Record<string, string>;
  outcome: Record<string, string>;
  commandKind: Record<string, string>;
  commandStatus: Record<string, string>;
  commandResult: Record<string, string>;
  retention: Record<string, string>;
  templates: Record<string, string>;
  category: Record<string, string>;
  emailStatus: Record<string, string>;
  smsStatus: Record<string, string>;
  iysStatus: Record<string, string>;
  iysDecision: Record<string, string>;
  iysSource: Record<string, string>;
  channel: Record<string, string>;
  reasons: Record<string, string>;
  /** Kodu değişken olan hatalar (ör. `smtp_rcpt_550`): `n` koddaki sayı ya da ek. */
  smtpReply: (n: string) => string;
  sendmailExit: (n: string) => string;
  smsProvider: (name: string, n: string) => string;
  events: Record<string, Described>;
  dimensions: Record<string, string>;
  dimensionValues: Record<string, string>;
  accommodation: Record<string, string>;
  /** Tesis soru-cevabının konuları (AI-06). */
  questionTopics: Record<string, string>;
  schedule: {
    minute: string;
    everyMinutes: (n: number) => string;
    hourly: (minute: string) => string;
    everyHours: (n: number, minute: string) => string;
    daily: (time: string) => string;
    window: (from: string, to: string) => string;
    /** `weekday`: cron sırası, 0 pazar. */
    weekly: (weekday: number, time: string) => string;
  };
}

export const opsCodesTr: OpsCodes = {
  services: { api: 'Uygulama sunucusu', worker: 'Arka plan işçisi', ai: 'AI servisi', admin: 'Yönetim sunucusu', database: 'Veritabanı', valkey: 'Kuyruk deposu' },
  serviceState: { up: 'Çalışıyor', degraded: 'Sorunlu', down: 'Durdu', unknown: 'Bilinmiyor', not_configured: 'Kurulmadı' },
  queues: {
    'email-send': { name: 'E-posta gönderimi', what: 'Sıradaki e-postaları gönderir; hata olursa artan aralıkla yeniden dener.' },
    'email-sweep': { name: 'E-posta süpürme', what: 'Takılan e-postayı yeniden sıraya alır, süresi geçeni kapatır.' },
    'license-expiry': { name: 'Belge süresi kontrolü', what: 'Süresi biten işletme belgelerini kapatır, yaklaşanlar için görev açar.' },
    'report-alert': { name: 'Bildirim uyarısı', what: 'Gelen resmî yazıyı ve belge sorunu bildirimini moderatörlere ve yöneticilere hemen e-postayla haber verir.' },
    'report-sla-watch': { name: 'Bildirim süresi takibi', what: 'Bekleyen bildirimlerin 24 saatlik süresini izler; 12, 20 ve 24 saat dolunca ekibe e-posta gönderir.' },
    'waitlist-invite': { name: 'Bekleme listesi daveti', what: 'Davet edilen kişiye tek kullanımlık kod üretir ve davet e-postasını sıraya koyar.' },
    'account-deletion-notice': { name: 'Hesap silme haberi', what: 'Destekten silinmesi planlanan hesabın sahibine tarihi ve vazgeçme yolunu e-postayla bildirir.' },
    'weekly-freshness-digest': { name: 'Haftalık tazelik özeti', what: 'Geciken ve yaklaşan bilgi kontrollerini editör, doğrulayıcı ve yöneticilere e-postayla bildirir; kontrol yoksa göndermez.' },
    'provider-request': { name: 'Sağlayıcı isteği', what: 'Panelden istenen bağlantı denemesini, ürün aramasını ve fiyatı sağlayıcıya sorar.' },
    'provider-sync': { name: 'Sağlayıcı takibi', what: 'Bağlı ürünler satışta mı diye bakar, satış bildirimlerini alır, yer listesini haftada bir yeniler, süresi dolan fiyatı siler.' },
    'candidate-import': { name: 'Aday tesis toplama', what: 'Zamanı gelen toplama kurallarını çalıştırır, bulduğu yerleri aday havuzuna yazar; tesis açmaz.' },
    'media-process': { name: 'Yüklenen görseli denetleme', what: 'Yüklenen dosyanın türünü denetler, görseli baştan kaydeder, konum ve cihaz bilgisini siler.' },
    'media-sweep': { name: 'Medya süpürme', what: 'Yarım kalan yüklemeleri kapatır, silinen ve reddedilen dosyaları diskten kaldırır, takılan denetimi yeniden başlatır.' },
    'partition-maintenance': { name: 'Tablo bölümü bakımı', what: 'Denetim, güvenlik olayı ve tıklama tablolarının önümüzdeki üç ayını hazırlar.' },
    'weather-prewarm': { name: 'Hava tahmini hazırlığı', what: 'Yayındaki tesislerin hava tahminini önceden alır.' },
    'travel-matrix-prewarm': { name: 'Sürüş süresi hazırlığı', what: 'İlçelerden konaklamalara sürüş sürelerini gece hesaplar.' },
    'travel-time-invalidate': { name: 'Sürüş süresi yenileme', what: 'Konumu değişen tesisin eski sürüş sürelerini siler.' },
    'radar-retention': { name: 'Arama geçmişi temizliği', what: '30 günü dolan aramaları siler.' },
    'poll-close': { name: 'Oylama kapatma', what: 'Son tarihi gelen oylamaları kapatır.' },
    'trip-place-listing': { name: 'Yayından kalkan tesis', what: 'Tesis yayından kalkınca ya da dönünce karar verilmiş planları işaretler.' },
    'notify-fanout': { name: 'Bildirim dağıtımı', what: 'Uygulama içi bildirimleri plan üyelerine dağıtır.' },
    'notification-digest': { name: 'Günlük özet', what: 'Akşam özet e-postasını hazırlar.' },
    'poll-reminder': { name: 'Oylama hatırlatması', what: 'Oylamanın son 24 saatinde oy vermeyenlere hatırlatır.' },
    'trip-lifecycle': { name: 'Plan yaşam döngüsü', what: 'Biten planları tamamlar ve arşivler.' },
    'trip-weather-alert': { name: 'Hava uyarısı', what: 'Yaklaşan planların havasını kontrol eder, kötüyse uyarır.' },
    'trip-booking-reminder': { name: 'Rezervasyon hatırlatması', what: 'Kapora ve ücretsiz iptal için son günleri hatırlatır.' },
    'nature-earthquakes': { name: 'Deprem kaydı', what: 'Son üç günün depremlerini alır, doğa uyarılarına ekler.' },
    'trip-nature-alert': { name: 'Doğa uyarısı bildirimi', what: 'Yaklaşan planların yerinde doğa uyarısı varsa üyelere bildirir.' },
    'push-send': { name: 'Telefon bildirimi', what: 'Mobil uygulamaya bildirim gönderir.' },
    'sms-send': { name: 'SMS gönderimi', what: 'Panel giriş kodunu SMS ile gönderir.' },
    'account-purge': { name: 'Hesap silme', what: 'Bekleme süresi dolan hesapları kalıcı siler.' },
    'trip-purge': { name: 'Plan silme', what: 'Silme zamanı gelen planları kalıcı siler.' },
    'iys-sync': { name: 'İYS aktarımı', what: 'Pazarlama izinlerini İleti Yönetim Sistemi’ne aktarır.' },
    'analytics-retention': { name: 'Ölçüm temizliği', what: 'Süresi dolan ölçüm kayıtlarını siler.' },
    'ai-reference': { name: 'AI başvuru paketi', what: 'AI servisinin etiket, ilçe ve bölge listesini hazırlar.' },
    'ai-ledger-sweep': { name: 'AI harcama kapanışı', what: 'Yarım kalan AI çağrılarının maliyetini kapatır.' },
    'data-retention': { name: 'Saklama temizliği', what: 'Süresi dolan kısa ömürlü kayıtları siler ya da anonimleştirir.' },
  },
  health: {
    ok: { name: 'Çalışıyor', what: 'Son deneme başarılı, bilgi güncel.' },
    paused: { name: 'Duraklatıldı', what: 'Yeni iş alınır ama çalıştırılmaz; sürdürülünce kaldığı yerden devam eder.' },
    failing: { name: 'Son deneme hatalı', what: 'Biten son deneme başarısız oldu.' },
    late: { name: 'Gecikti', what: 'Zamanı geldiği hâlde çalışmadı.' },
    no_consumer: { name: 'Çalıştıran yok', what: 'Bu kuyruğu işleyen bir arka plan işçisi bağlı değil.' },
    stale: { name: 'Bilgi eski', what: 'Arka plan işçisi son 90 saniyede bilgi yazmadı.' },
    unknown: { name: 'Bilgi yok', what: 'Bu kuyruk için henüz bilgi yazılmadı.' },
  },
  trigger: { schedule: 'Zamanlanmış', event: 'Olay', manual: 'Elle' },
  outcome: { ok: 'Başarılı', retry: 'Yeniden denenecek', dead: 'Başarısız' },
  commandKind: { pause: 'Duraklat', resume: 'Sürdür', run_now: 'Şimdi çalıştır', retry_failed: 'Başarısızları yeniden dene', retry_job: 'İşi yeniden dene' },
  commandStatus: { pending: 'Bekliyor', running: 'Uygulanıyor', done: 'Tamamlandı', failed: 'Yapılamadı', expired: 'Süresi doldu' },
  commandResult: {
    paused: 'Kuyruk duraklatıldı',
    resumed: 'Kuyruk sürdürüldü',
    queued: 'İş sıraya alındı',
    requeued: 'Yeniden sıraya alındı',
    nothing_to_retry: 'Yeniden denenecek iş yoktu',
    job_not_found: 'İş kuyrukta bulunamadı',
    job_not_failed: 'İş başarısız durumda değildi',
    not_scheduled: 'Bu iş elle çalıştırılamaz',
    command_failed: 'Komut uygulanırken hata oluştu',
    timeout: 'Komut zamanında bitmedi; sonradan uygulanmış olabilir, kuyruğun durumuna bakın',
    not_claimed: 'Arka plan işçisi komutu almadı',
    requester_not_admin: 'İsteyen kişinin yöneticiliği düştü; komut uygulanmadı',
    worker_lost: 'Arka plan işçisi komut sırasında durdu',
    unknown_queue: 'Kuyruk tanınmadı',
    unknown_kind: 'Komut tanınmadı',
  },
  retention: {
    otp_challenge: 'Giriş kodları',
    oidc_attempt: 'Google ve Apple giriş denemeleri',
    device_link_code: 'Cihaz bağlama kodları',
    ledger_export: 'Masraf dökümü dosyaları',
    session: 'Biten oturumlar',
    refresh_token_family: 'Mobil oturum anahtarları',
    data_export_request: 'Veri dışa aktarma dosyaları',
    waitlist_invited: 'Davet edilen bekleme listesi kayıtları',
    waitlist_removed: 'Listeden çıkarılan bekleme listesi kayıtları',
    support_deletion: 'Destekten silinen hesabın ölçüm kayıtları',
    settlement_link: 'Süresi geçen borç bağlantıları',
    notification: 'Eski bildirimler',
    email_outbox_address: 'Gönderilen e-postanın adresi',
    email_outbox_row: 'E-posta satırları',
    idempotency_key: 'Tekrar önleme anahtarları',
    outbox: 'İşlenmiş olaylar',
    processed_event: 'Olay işleme kayıtları',
    travel_time_cache: 'Sürüş süresi önbelleği',
    ai_budget_counter: 'AI bütçe sayaçları',
    outbound_click_anonymize: 'Dış tıklama anonimleştirme',
    partitions: 'Süresi dolan tablo bölümleri',
    marketing_unsubscribe_token: 'E-posta çıkma bağlantıları',
    admin_oidc_attempt: 'Panel kurumsal giriş denemeleri',
    admin_session: 'Biten panel oturumları',
    job_run: 'İş geçmişi',
    admin_password_attempt: 'Panel şifre denemeleri',
    admin_password_reset: 'Panel şifre yenileme bağlantıları',
    admin_registration: 'Onaylanmamış panel kayıtları',
    admin_phone_challenge: 'Panel SMS kodları',
    sms_outbox: 'SMS satırları',
    admin_social_attempt: 'Panel Google ve Apple giriş denemeleri',
  },
  templates: {
    login_code: 'Giriş kodu',
    guest_upgrade_code: 'Hesap açma kodu',
    guest_rejoin_code: 'Plana dönüş kodu',
    guest_merge_code: 'Kayıt birleştirme kodu',
    link_identity_code: 'Hesap bağlama kodu',
    account_deletion_scheduled: 'Hesap silme bildirimi',
    password_changed: 'Şifre değişikliği bildirimi',
    trip_notice: 'Plan bildirimi',
    daily_digest: 'Günlük özet',
    waitlist_marketing_confirm: 'Bekleme listesi onayı',
    waitlist_invite: 'Bekleme listesi daveti',
    admin_register_verify: 'Panel kaydı onayı',
    admin_register_exists: 'Panel: adres zaten kayıtlı',
    admin_password_reset: 'Panel şifre yenileme',
    admin_password_changed: 'Panel şifresi değişti',
    admin_login_code: 'Panel giriş kodu',
    admin_provider_test: 'SMS sağlayıcısı denemesi',
    admin_freshness_digest: 'Haftalık tazelik özeti',
    admin_report_alert: 'Bildirim uyarısı',
  },
  category: { security: 'Güvenlik', transactional: 'İşlem', marketing: 'Pazarlama' },
  emailStatus: { pending: 'Bekliyor', sending: 'Gönderiliyor', sent: 'Gönderildi', failed: 'Başarısız', suppressed: 'Gönderilmedi', expired: 'Süresi doldu' },
  smsStatus: { queued: 'Bekliyor', sending: 'Gönderiliyor', sent: 'Gönderildi', failed: 'Başarısız', expired: 'Süresi doldu' },
  iysStatus: { pending: 'Aktarılacak', synced: 'Aktarıldı', failed: 'Aktarılamadı', not_applicable: 'Aktarım gerekmez' },
  iysDecision: { granted: 'İzin verdi', withdrawn: 'İzni geri aldı' },
  iysSource: { account: 'Hesap ayarı', waitlist: 'Bekleme listesi', link: 'E-postadaki çıkma bağlantısı' },
  channel: { web: 'Web', mobile: 'Mobil' },
  reasons: {
    unsubscribe_missing: 'Çıkma bağlantısı olmayan pazarlama iletisi gönderilmez',
    unsubscribe_invalid: 'Çıkma bağlantısı geçersiz',
    unsubscribe_token_invalid: 'Çıkma bağlantısı geçersiz',
    unsubscribe: 'Alıcı listeden çıktı',
    consent_withdrawn: 'Alıcı iznini geri aldı',
    no_consent: 'Alıcının pazarlama izni yok',
    suppressed: 'Alıcı gönderim engelinde',
    hard_bounce: 'Adres e-posta kabul etmiyor',
    complaint: 'Alıcı istenmeyen e-posta bildirdi',
    scope_lost: 'Alıcı artık plan üyesi değil ya da panel yetkisi kalktı',
    scope_missing: 'İletinin plan bilgisi eksik',
    too_late: 'Geçerlilik süresi doldu',
    expired: 'Geçerlilik süresi doldu',
    smtp_timeout: 'E-posta sunucusu zamanında yanıt vermedi',
    smtp_protocol: 'E-posta sunucusunun yanıtı anlaşılmadı',
    smtp_unreachable: 'E-posta sunucusuna ulaşılamadı',
    smtp_io: 'E-posta bağlantısı koptu',
    smtp_closed: 'E-posta sunucusu bağlantıyı kapattı',
    sendmail_missing: 'Sunucuda e-posta programı bulunamadı',
    sendmail_spawn: 'Sunucudaki e-posta programı başlatılamadı',
    sendmail_timeout: 'Sunucudaki e-posta programı zamanında bitmedi',
    sendmail_signal: 'Sunucudaki e-posta programı durduruldu',
    header_injection: 'İleti başlığı güvenlik nedeniyle reddedildi',
    address_unsupported: 'Adres biçimi desteklenmiyor',
    provider_missing: 'Gönderim sağlayıcısı bağlı değil',
    sms_provider_missing: 'SMS sağlayıcısı bağlı değil',
    iletimerkezi_number_unsupported: 'Numara SMS sağlayıcısında desteklenmiyor',
    netgsm_number_unsupported: 'Numara SMS sağlayıcısında desteklenmiyor',
    invalid_message_id: 'SMS sağlayıcısı geçerli bir kayıt numarası vermedi',
    network: 'Sağlayıcıya bağlanılamadı',
    timeout: 'Sağlayıcı zamanında yanıt vermedi',
    send_failed: 'Gönderim başarısız',
    push_disabled: 'Telefon bildirimi servisi bağlı değil',
    template_data_invalid: 'İleti bilgisi eksik ya da hatalı',
    template_unknown: 'İleti şablonu bulunamadı',
    template_version: 'İleti şablonunun sürümü bulunamadı',
    template_origin_missing: 'Panel adresi ayarlı değil',
    secret_unreadable: 'Şifreli ileti bilgisi okunamadı',
    key_version_mismatch: 'Şifreli ileti eski bir anahtarla yazılmış',
    invalid_ciphertext: 'Şifreli ileti bilgisi bozuk',
    media_unknown: 'Dosya kaydı bulunamadı',
    media_file_missing: 'Yüklenen dosya diskte bulunamadı',
    media_sizes_failed: 'Fotoğrafın site boyları üretilemedi',
    image_start_failed: 'Görsel denetleme programı başlatılamadı',
    image_job_failed: 'Görsel denetlenirken program durdu ya da süre doldu',
    job_timeout: 'İş süre sınırını aştı',
    job_stalled: 'İş yarıda kaldı (işçi durdu)',
    invalid_job_data: 'İşin bilgisi hatalı',
    unsupported_event: 'Olay türü tanınmadı',
    no_tags: 'Etiket sözlüğü boş',
    ECONNREFUSED: 'Bağlantı reddedildi',
    ECONNRESET: 'Bağlantı koptu',
    ETIMEDOUT: 'Bağlantı zaman aşımına uğradı',
    ENOTFOUND: 'Sunucu adı çözülemedi',
    Error: 'Beklenmeyen hata (ayrıntı sunucu kaydında)',
  },
  smtpReply: (n) => `E-posta sunucusu reddetti (${n})`,
  sendmailExit: (n) => `Sunucudaki e-posta programı hata verdi (${n})`,
  smsProvider: (name, n) => `${name} hata döndü (${n})`,
  events: {
    radar_search_submitted: { name: 'Arama yapıldı', what: 'Keşif araması gönderildi.' },
    plan_viewed: { name: 'Plan önerisi açıldı', what: 'Arama sonucundaki bir öneri incelendi.' },
    plan_reason_expanded: { name: 'Öneri nedeni açıldı', what: '“Neden bu plan” açıklaması okundu.' },
    trip_created: { name: 'Grup planı açıldı', what: 'Yeni bir grup planı oluşturuldu.' },
    invite_link_created: { name: 'Davet bağlantısı oluşturuldu', what: 'Organizatör davet bağlantısı aldı.' },
    invite_opened: { name: 'Davet açıldı', what: 'Davet bağlantısı ziyaret edildi.' },
    trip_joined: { name: 'Plana katılım', what: 'Bir kişi plana katıldı (hesapla ya da misafir).' },
    rsvp_set: { name: 'Katılım yanıtı', what: 'Üye geliyorum, belki ya da gelmiyorum dedi.' },
    vote_cast: { name: 'Oy verildi', what: 'Tarih ya da plan oylamasında oy kullanıldı.' },
    trip_decided: { name: 'Plan kararlaştı', what: 'Grup tarihi ve yeri kesinleştirdi.' },
    trip_reopened: { name: 'Karar yeniden açıldı', what: 'Kesinleşmiş plan yeniden oylamaya açıldı.' },
    itinerary_item_added: { name: 'Programa madde eklendi', what: 'Ortak programa yeni bir madde yazıldı.' },
    expense_added: { name: 'Masraf eklendi', what: 'Ortak masrafa yeni bir kalem yazıldı.' },
    expense_edited: { name: 'Masraf düzeltildi', what: 'Var olan bir masraf değiştirildi.' },
    transfer_marked_sent: { name: 'Ödeme gönderildi işareti', what: 'Üye borcunu gönderdiğini işaretledi.' },
    transfer_confirmed: { name: 'Ödeme onayı', what: 'Alacaklı ödemeyi aldığını onayladı.' },
    transfer_disputed: { name: 'Ödeme itirazı', what: 'Alacaklı ödemeyi almadığını bildirdi.' },
    trip_archived: { name: 'Plan arşivlendi', what: 'Biten plan arşive alındı.' },
    guest_upgraded: { name: 'Misafir hesap açtı', what: 'Misafir üye planını hesabına bağladı.' },
    cost_estimate_viewed: { name: 'Kişi başı maliyete bakıldı', what: 'Tahmini maliyet ekranı açıldı.' },
    outbound_clicked: { name: 'Dış bağlantıya gidildi', what: 'Tesis ya da rezervasyon bağlantısına tıklandı.' },
    report_submitted: { name: 'Sorun bildirildi', what: 'Kullanıcı bir tesis bilgisini bildirdi.' },
    ai_parse_used: { name: 'AI ile arama', what: 'Serbest metin AI ile aramaya çevrildi.' },
    ai_parse_corrected: { name: 'AI araması düzeltildi', what: 'Kullanıcı AI’ın anladığını değiştirdi.' },
  },
  dimensions: {
    '': 'Ayrım yok',
    as: 'Katılım türü',
    basis: 'Hesap temeli',
    category: 'Masraf türü',
    outcome: 'Sonuç',
    poll: 'Oylama türü',
    reason: 'Bildirim nedeni',
    rsvp: 'Yanıt',
    surface: 'Tıklanan yer',
  },
  dimensionValues: {
    'as=user': 'Hesapla',
    'as=guest': 'Misafir',
    'basis=live': 'Güncel bilgi',
    'basis=decision': 'Karar anındaki bilgi',
    'category=accommodation': 'Konaklama',
    'category=food': 'Yemek',
    'category=groceries': 'Market',
    'category=fuel': 'Yakıt',
    'category=activity': 'Aktivite',
    'category=transport': 'Ulaşım',
    'category=other': 'Diğer',
    'outcome=linked': 'Hesaba bağlandı',
    'outcome=merged': 'Var olan üyelikle birleşti',
    'outcome=already_member': 'Zaten üyeydi',
    'poll=date': 'Tarih',
    'poll=plan': 'Plan',
    'reason=price': 'Fiyat yanlış',
    'reason=closed': 'Tesis kapalı',
    'reason=license': 'Belge sorunu',
    'reason=contact': 'İletişim bilgisi yanlış',
    'reason=photo': 'Fotoğraf sorunu',
    'reason=official': 'Resmî bildirim',
    'reason=other': 'Diğer',
    'rsvp=pending': 'Yanıt yok',
    'rsvp=going': 'Geliyor',
    'rsvp=maybe': 'Belki',
    'rsvp=not_going': 'Gelmiyor',
    'surface=plan_card': 'Öneri kartı',
    'surface=plan_detail': 'Öneri ayrıntısı',
    'surface=place_page': 'Tesis sayfası',
    'surface=trip_decision': 'Grup kararı',
    'surface=share_page': 'Paylaşım sayfası',
  },
  accommodation: { bungalow: 'Bungalov', campsite: 'Kamp alanı', glamping: 'Glamping', hotel: 'Otel', guesthouse: 'Pansiyon', tiny_house: 'Tiny house' },
  questionTopics: {
    pets: 'Evcil hayvan', kids: 'Çocuk', accessible: 'Erişilebilirlik', parking: 'Otopark', breakfast: 'Kahvaltı', kitchen: 'Mutfak', vegetarian: 'Vejetaryen', pool: 'Havuz', hot_tub: 'Jakuzi', fireplace: 'Şömine', bbq: 'Mangal', campfire: 'Ateş yakma', tent: 'Çadır', caravan: 'Karavan', electricity: 'Elektrik', shower_wc: 'Duş ve tuvalet', waterside: 'Su kenarı', activities: 'Aktiviteler', price: 'Fiyat', deposit: 'Kapora', cancellation: 'İptal', capacity: 'Kapasite', opening: 'Açık olduğu dönem', contact: 'İletişim', license: 'Belge', wifi: 'İnternet', check_in: 'Giriş ve çıkış saati', payment: 'Ödeme yolu', transport: 'Ulaşım', alcohol: 'Alkol',
  },
  schedule: {
    minute: 'Her dakika',
    everyMinutes: (n) => `${n} dakikada bir`,
    hourly: (minute) => `Saatte bir (:${minute})`,
    everyHours: (n, minute) => `${n} saatte bir (:${minute})`,
    daily: (time) => `Her gün ${time}`,
    window: (from, to) => `Her gün ${from}–${to}, saatte bir`,
    weekly: (weekday, time) => `Her ${['pazar', 'pazartesi', 'salı', 'çarşamba', 'perşembe', 'cuma', 'cumartesi'][weekday] ?? ''} ${time}`,
  },
};

export const opsCodesEn: OpsCodes = {
  services: { api: 'Application server', worker: 'Background worker', ai: 'AI service', admin: 'Admin server', database: 'Database', valkey: 'Queue store' },
  serviceState: { up: 'Running', degraded: 'Degraded', down: 'Stopped', unknown: 'Unknown', not_configured: 'Not set up' },
  queues: {
    'email-send': { name: 'Email sending', what: 'Sends queued emails; retries with growing delays on error.' },
    'email-sweep': { name: 'Email sweep', what: 'Puts stuck emails back in the queue and closes expired ones.' },
    'license-expiry': { name: 'Licence expiry check', what: 'Closes expired business licences and opens tasks for upcoming ones.' },
    'report-alert': { name: 'Report alert', what: 'Emails moderators and administrators at once when an official notice or a licence problem report arrives.' },
    'report-sla-watch': { name: 'Report deadline watch', what: 'Watches the 24-hour deadline of waiting reports and emails the team after 12, 20 and 24 hours.' },
    'waitlist-invite': { name: 'Waitlist invite', what: 'Makes a single-use code for the invited person and queues the invite email.' },
    'account-deletion-notice': { name: 'Account deletion notice', what: 'Emails the owner of an account that support scheduled for deletion, with the date and how to cancel.' },
    'weekly-freshness-digest': { name: 'Weekly freshness summary', what: 'Emails overdue and upcoming detail checks to editors, verifiers and administrators; sends nothing when there are none.' },
    'provider-request': { name: 'Provider request', what: 'Sends connection tests, product searches and price checks requested in the panel to the provider.' },
    'provider-sync': { name: 'Provider tracking', what: 'Checks that linked products are still on sale, fetches sale reports, refreshes the list of areas weekly and deletes expired prices.' },
    'candidate-import': { name: 'Place candidate import', what: 'Runs the import rules that are due and puts what they find in the candidate pool; never opens a place.' },
    'media-process': { name: 'Uploaded image check', what: 'Checks the type of an uploaded file, re-saves the image and removes location and device data.' },
    'media-sweep': { name: 'Media sweep', what: 'Closes unfinished uploads, removes deleted and rejected files from disk and restarts stuck checks.' },
    'partition-maintenance': { name: 'Table partition upkeep', what: 'Prepares the next three months of the audit, security event and click tables.' },
    'weather-prewarm': { name: 'Weather preparation', what: 'Fetches forecasts for published places ahead of time.' },
    'travel-matrix-prewarm': { name: 'Drive time preparation', what: 'Computes drive times from districts to stays at night.' },
    'travel-time-invalidate': { name: 'Drive time refresh', what: 'Removes old drive times when a place moves.' },
    'radar-retention': { name: 'Search history cleanup', what: 'Deletes searches older than 30 days.' },
    'poll-close': { name: 'Poll closing', what: 'Closes polls that reached their deadline.' },
    'trip-place-listing': { name: 'Unlisted places', what: 'Flags decided trips when their place is unlisted or comes back.' },
    'notify-fanout': { name: 'Notification fan-out', what: 'Delivers in-app notifications to trip members.' },
    'notification-digest': { name: 'Daily digest', what: 'Prepares the evening digest email.' },
    'poll-reminder': { name: 'Poll reminder', what: 'Reminds members who have not voted in the last 24 hours of a poll.' },
    'trip-lifecycle': { name: 'Trip lifecycle', what: 'Completes and archives finished trips.' },
    'trip-weather-alert': { name: 'Weather alert', what: 'Checks the weather of upcoming trips and warns if it is bad.' },
    'trip-booking-reminder': { name: 'Booking reminder', what: 'Reminds people of deposit and free cancellation deadlines.' },
    'nature-earthquakes': { name: 'Earthquake records', what: 'Fetches the earthquakes of the last three days and adds them to nature alerts.' },
    'trip-nature-alert': { name: 'Nature alert notice', what: 'Tells members when there is a nature alert at the place of an upcoming trip.' },
    'push-send': { name: 'Phone notification', what: 'Sends notifications to the mobile app.' },
    'sms-send': { name: 'SMS sending', what: 'Sends the panel sign-in code by SMS.' },
    'account-purge': { name: 'Account deletion', what: 'Permanently deletes accounts whose waiting period ended.' },
    'trip-purge': { name: 'Trip deletion', what: 'Permanently deletes trips that are due for deletion.' },
    'iys-sync': { name: 'IYS sync', what: 'Sends marketing consents to the Turkish message consent registry (IYS).' },
    'analytics-retention': { name: 'Analytics cleanup', what: 'Deletes analytics records past their retention period.' },
    'ai-reference': { name: 'AI reference pack', what: 'Prepares the tag, district and region list for the AI service.' },
    'ai-ledger-sweep': { name: 'AI spend closing', what: 'Closes the cost of unfinished AI calls.' },
    'data-retention': { name: 'Retention cleanup', what: 'Deletes or anonymises short-lived records past their period.' },
  },
  health: {
    ok: { name: 'Running', what: 'The last attempt succeeded and the information is current.' },
    paused: { name: 'Paused', what: 'New jobs are accepted but not run; they continue once resumed.' },
    failing: { name: 'Last attempt failed', what: 'The most recent attempt failed.' },
    late: { name: 'Late', what: 'It did not run when it was due.' },
    no_consumer: { name: 'Nothing running it', what: 'No background worker is connected to this queue.' },
    stale: { name: 'Outdated', what: 'The background worker has not reported in the last 90 seconds.' },
    unknown: { name: 'No information', what: 'Nothing has been reported for this queue yet.' },
  },
  trigger: { schedule: 'Scheduled', event: 'Event', manual: 'Manual' },
  outcome: { ok: 'Succeeded', retry: 'Will retry', dead: 'Failed' },
  commandKind: { pause: 'Pause', resume: 'Resume', run_now: 'Run now', retry_failed: 'Retry failed jobs', retry_job: 'Retry job' },
  commandStatus: { pending: 'Waiting', running: 'In progress', done: 'Done', failed: 'Not done', expired: 'Expired' },
  commandResult: {
    paused: 'Queue paused',
    resumed: 'Queue resumed',
    queued: 'Job queued',
    requeued: 'Queued again',
    nothing_to_retry: 'There was nothing to retry',
    job_not_found: 'The job was not found in the queue',
    job_not_failed: 'The job was not in a failed state',
    not_scheduled: 'This job cannot be run manually',
    command_failed: 'The command failed',
    timeout: 'The command did not finish in time; it may still have been applied, check the queue',
    not_claimed: 'The background worker did not pick up the command',
    requester_not_admin: 'The requester is no longer an admin; the command was not applied',
    worker_lost: 'The background worker stopped during the command',
    unknown_queue: 'Unknown queue',
    unknown_kind: 'Unknown command',
  },
  retention: {
    otp_challenge: 'Sign-in codes',
    oidc_attempt: 'Google and Apple sign-in attempts',
    device_link_code: 'Device linking codes',
    ledger_export: 'Expense export files',
    session: 'Ended sessions',
    refresh_token_family: 'Mobile session keys',
    data_export_request: 'Data export files',
    waitlist_invited: 'Invited waitlist entries',
    waitlist_removed: 'Waitlist entries removed from the list',
    support_deletion: 'Analytics of accounts deleted through support',
    settlement_link: 'Expired debt links',
    notification: 'Old notifications',
    email_outbox_address: 'Addresses of sent emails',
    email_outbox_row: 'Email rows',
    idempotency_key: 'Duplicate-prevention keys',
    outbox: 'Processed events',
    processed_event: 'Event processing records',
    travel_time_cache: 'Drive time cache',
    ai_budget_counter: 'AI budget counters',
    outbound_click_anonymize: 'Outbound click anonymisation',
    partitions: 'Expired table partitions',
    marketing_unsubscribe_token: 'Email unsubscribe links',
    admin_oidc_attempt: 'Panel SSO attempts',
    admin_session: 'Ended panel sessions',
    job_run: 'Job history',
    admin_password_attempt: 'Panel password attempts',
    admin_password_reset: 'Panel password reset links',
    admin_registration: 'Unconfirmed panel registrations',
    admin_phone_challenge: 'Panel SMS codes',
    sms_outbox: 'SMS rows',
    admin_social_attempt: 'Panel Google and Apple sign-in attempts',
  },
  templates: {
    login_code: 'Sign-in code',
    guest_upgrade_code: 'Account creation code',
    guest_rejoin_code: 'Trip rejoin code',
    guest_merge_code: 'Record merge code',
    link_identity_code: 'Account linking code',
    account_deletion_scheduled: 'Account deletion notice',
    password_changed: 'Password change notice',
    trip_notice: 'Trip notice',
    daily_digest: 'Daily digest',
    waitlist_marketing_confirm: 'Waitlist confirmation',
    waitlist_invite: 'Waitlist invite',
    admin_register_verify: 'Panel registration confirmation',
    admin_register_exists: 'Panel: address already registered',
    admin_password_reset: 'Panel password reset',
    admin_password_changed: 'Panel password changed',
    admin_login_code: 'Panel sign-in code',
    admin_provider_test: 'SMS provider test',
    admin_freshness_digest: 'Weekly freshness summary',
    admin_report_alert: 'Report alert',
  },
  category: { security: 'Security', transactional: 'Transactional', marketing: 'Marketing' },
  emailStatus: { pending: 'Waiting', sending: 'Sending', sent: 'Sent', failed: 'Failed', suppressed: 'Not sent', expired: 'Expired' },
  smsStatus: { queued: 'Waiting', sending: 'Sending', sent: 'Sent', failed: 'Failed', expired: 'Expired' },
  iysStatus: { pending: 'To be synced', synced: 'Synced', failed: 'Not synced', not_applicable: 'No sync needed' },
  iysDecision: { granted: 'Gave consent', withdrawn: 'Withdrew consent' },
  iysSource: { account: 'Account setting', waitlist: 'Waitlist', link: 'Unsubscribe link in email' },
  channel: { web: 'Web', mobile: 'Mobile' },
  reasons: {
    unsubscribe_missing: 'Marketing email without an unsubscribe link is not sent',
    unsubscribe_invalid: 'Invalid unsubscribe link',
    unsubscribe_token_invalid: 'Invalid unsubscribe link',
    unsubscribe: 'The recipient unsubscribed',
    consent_withdrawn: 'The recipient withdrew consent',
    no_consent: 'The recipient has not given marketing consent',
    suppressed: 'The recipient is blocked from sending',
    hard_bounce: 'The address does not accept email',
    complaint: 'The recipient reported spam',
    scope_lost: 'The recipient is no longer a trip member or lost panel access',
    scope_missing: 'The message has no trip information',
    too_late: 'The validity period ended',
    expired: 'The validity period ended',
    smtp_timeout: 'The email server did not reply in time',
    smtp_protocol: 'The email server reply was not understood',
    smtp_unreachable: 'The email server could not be reached',
    smtp_io: 'The email connection was lost',
    smtp_closed: 'The email server closed the connection',
    sendmail_missing: 'The mail program was not found on the server',
    sendmail_spawn: 'The mail program on the server could not be started',
    sendmail_timeout: 'The mail program on the server did not finish in time',
    sendmail_signal: 'The mail program on the server was stopped',
    header_injection: 'The message header was rejected for security',
    address_unsupported: 'The address format is not supported',
    provider_missing: 'No delivery provider is connected',
    sms_provider_missing: 'No SMS provider is connected',
    iletimerkezi_number_unsupported: 'The SMS provider does not support this number',
    netgsm_number_unsupported: 'The SMS provider does not support this number',
    invalid_message_id: 'The SMS provider did not return a valid message id',
    network: 'Could not connect to the provider',
    timeout: 'The provider did not reply in time',
    send_failed: 'Sending failed',
    push_disabled: 'The phone notification service is not connected',
    template_data_invalid: 'Message data is missing or wrong',
    template_unknown: 'Message template not found',
    template_version: 'Message template version not found',
    template_origin_missing: 'The panel address is not configured',
    secret_unreadable: 'The encrypted message data could not be read',
    key_version_mismatch: 'The encrypted message was written with an older key',
    invalid_ciphertext: 'The encrypted message data is damaged',
    media_unknown: 'The file record was not found',
    media_file_missing: 'The uploaded file was not found on disk',
    media_sizes_failed: 'The site sizes of the photo could not be produced',
    image_start_failed: 'The image check could not start',
    image_job_failed: 'The image check stopped or ran out of time',
    job_timeout: 'The job exceeded its time limit',
    job_stalled: 'The job was left unfinished (worker stopped)',
    invalid_job_data: 'The job data is wrong',
    unsupported_event: 'Unknown event type',
    no_tags: 'The tag dictionary is empty',
    ECONNREFUSED: 'Connection refused',
    ECONNRESET: 'Connection lost',
    ETIMEDOUT: 'Connection timed out',
    ENOTFOUND: 'Server name could not be resolved',
    Error: 'Unexpected error (details in the server log)',
  },
  smtpReply: (n) => `The email server rejected it (${n})`,
  sendmailExit: (n) => `The mail program on the server failed (${n})`,
  smsProvider: (name, n) => `${name} returned an error (${n})`,
  events: {
    radar_search_submitted: { name: 'Search made', what: 'A discovery search was submitted.' },
    plan_viewed: { name: 'Suggestion opened', what: 'A suggestion in the search results was viewed.' },
    plan_reason_expanded: { name: 'Reason opened', what: 'The “why this plan” text was read.' },
    trip_created: { name: 'Group trip created', what: 'A new group trip was created.' },
    invite_link_created: { name: 'Invite link created', what: 'The organiser created an invite link.' },
    invite_opened: { name: 'Invite opened', what: 'The invite link was visited.' },
    trip_joined: { name: 'Joined a trip', what: 'Someone joined a trip (with an account or as a guest).' },
    rsvp_set: { name: 'RSVP', what: 'A member answered going, maybe or not going.' },
    vote_cast: { name: 'Vote cast', what: 'A vote was cast in a date or plan poll.' },
    trip_decided: { name: 'Trip decided', what: 'The group fixed the date and place.' },
    trip_reopened: { name: 'Decision reopened', what: 'A decided trip was opened for voting again.' },
    itinerary_item_added: { name: 'Itinerary item added', what: 'A new item was added to the shared itinerary.' },
    expense_added: { name: 'Expense added', what: 'A new shared expense was added.' },
    expense_edited: { name: 'Expense edited', what: 'An existing expense was changed.' },
    transfer_marked_sent: { name: 'Transfer marked as sent', what: 'A member marked their debt as sent.' },
    transfer_confirmed: { name: 'Transfer confirmed', what: 'The receiver confirmed the transfer.' },
    transfer_disputed: { name: 'Transfer disputed', what: 'The receiver said the transfer did not arrive.' },
    trip_archived: { name: 'Trip archived', what: 'A finished trip was archived.' },
    guest_upgraded: { name: 'Guest created an account', what: 'A guest member linked the trip to an account.' },
    cost_estimate_viewed: { name: 'Cost per person viewed', what: 'The cost estimate was opened.' },
    outbound_clicked: { name: 'Outbound link followed', what: 'A place or booking link was clicked.' },
    report_submitted: { name: 'Problem reported', what: 'A user reported incorrect place information.' },
    ai_parse_used: { name: 'Search with AI', what: 'Free text was turned into a search by AI.' },
    ai_parse_corrected: { name: 'AI search corrected', what: 'The user changed what AI understood.' },
  },
  dimensions: {
    '': 'No breakdown',
    as: 'Join type',
    basis: 'Estimate basis',
    category: 'Expense type',
    outcome: 'Result',
    poll: 'Poll type',
    reason: 'Report reason',
    rsvp: 'Answer',
    surface: 'Clicked place',
  },
  dimensionValues: {
    'as=user': 'With an account',
    'as=guest': 'Guest',
    'basis=live': 'Current information',
    'basis=decision': 'Information at decision time',
    'category=accommodation': 'Accommodation',
    'category=food': 'Food',
    'category=groceries': 'Groceries',
    'category=fuel': 'Fuel',
    'category=activity': 'Activity',
    'category=transport': 'Transport',
    'category=other': 'Other',
    'outcome=linked': 'Linked to an account',
    'outcome=merged': 'Merged with an existing membership',
    'outcome=already_member': 'Already a member',
    'poll=date': 'Date',
    'poll=plan': 'Plan',
    'reason=price': 'Wrong price',
    'reason=closed': 'Place closed',
    'reason=license': 'Licence problem',
    'reason=contact': 'Wrong contact details',
    'reason=photo': 'Photo problem',
    'reason=official': 'Official notice',
    'reason=other': 'Other',
    'rsvp=pending': 'No answer',
    'rsvp=going': 'Going',
    'rsvp=maybe': 'Maybe',
    'rsvp=not_going': 'Not going',
    'surface=plan_card': 'Suggestion card',
    'surface=plan_detail': 'Suggestion details',
    'surface=place_page': 'Place page',
    'surface=trip_decision': 'Group decision',
    'surface=share_page': 'Share page',
  },
  accommodation: { bungalow: 'Bungalow', campsite: 'Campsite', glamping: 'Glamping', hotel: 'Hotel', guesthouse: 'Guesthouse', tiny_house: 'Tiny house' },
  questionTopics: {
    pets: 'Pets', kids: 'Children', accessible: 'Accessibility', parking: 'Parking', breakfast: 'Breakfast', kitchen: 'Kitchen', vegetarian: 'Vegetarian food', pool: 'Pool', hot_tub: 'Hot tub', fireplace: 'Fireplace', bbq: 'Barbecue', campfire: 'Campfire', tent: 'Tents', caravan: 'Caravans', electricity: 'Electricity', shower_wc: 'Shower and toilet', waterside: 'By the water', activities: 'Activities', price: 'Price', deposit: 'Deposit', cancellation: 'Cancellation', capacity: 'Capacity', opening: 'Opening season', contact: 'Contact', license: 'Licence', wifi: 'Internet', check_in: 'Check-in and check-out time', payment: 'Payment methods', transport: 'Getting there', alcohol: 'Alcohol',
  },
  schedule: {
    minute: 'Every minute',
    everyMinutes: (n) => `Every ${n} minutes`,
    hourly: (minute) => `Hourly (:${minute})`,
    everyHours: (n, minute) => `Every ${n} hours (:${minute})`,
    daily: (time) => `Daily at ${time}`,
    window: (from, to) => `Daily ${from}–${to}, hourly`,
    weekly: (weekday, time) => `${['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'][weekday] ?? ''} at ${time}`,
  },
};

/** Kodun karşılığı; bilinmeyen kod olduğu gibi yazılır. */
export function label(map: Record<string, string>, code: string): string {
  return Object.hasOwn(map, code) ? (map[code] as string) : code;
}

export function described(map: Record<string, Described>, code: string): Described {
  return Object.hasOwn(map, code) ? (map[code] as Described) : { name: code, what: '' };
}

/** Hata kodunun okunur nedeni. Değişken kodlar (`smtp_rcpt_550`, `sendmail_exit_67`, `netgsm_30`) kalıptan çözülür. */
export function reasonText(c: OpsCodes, code: string): string {
  if (Object.hasOwn(c.reasons, code)) return c.reasons[code] as string;
  const smtp = /^smtp_[a-z]+_([0-9]{3})$/.exec(code);
  if (smtp) return c.smtpReply(smtp[1] as string);
  const exit = /^sendmail_exit_([a-z0-9]+)$/.exec(code);
  if (exit) return c.sendmailExit(exit[1] as string);
  const sms = /^(netgsm|iletimerkezi)_(?:http_)?([a-z0-9_]+)$/.exec(code);
  if (sms) return c.smsProvider(sms[1] === 'netgsm' ? 'NetGSM' : 'İleti Merkezi', sms[2] as string);
  return code;
}

const two = (n: string): string => n.padStart(2, '0');

/** Zamanlama kalıbı (beş alanlı cron) → okunur metin. Tanınmayan kalıp olduğu gibi yazılır. */
export function scheduleText(c: OpsCodes, pattern: string): string {
  const s = c.schedule;
  const [minute = '', hour = '', ...rest] = pattern.split(' ');
  const [dayOfMonth = '', month = '', weekday = ''] = rest;
  if (rest.length !== 3 || month !== '*' || dayOfMonth !== '*') return pattern;
  if (weekday !== '*') return /^[0-6]$/.test(weekday) && /^[0-9]+$/.test(hour) && /^[0-9]+$/.test(minute) ? s.weekly(Number(weekday), `${two(hour)}:${two(minute)}`) : pattern;
  if (hour === '*') {
    if (minute === '*') return s.minute;
    const step = /^\*\/([0-9]+)$/.exec(minute);
    if (step) return s.everyMinutes(Number(step[1]));
    // Yarım saatte bir ama saat başında değil: `7,37`.
    const half = /^([0-9]+),([0-9]+)$/.exec(minute);
    if (half && Number(half[2]) - Number(half[1]) === 30) return s.everyMinutes(30);
    return /^[0-9]+$/.test(minute) ? s.hourly(two(minute)) : pattern;
  }
  if (!/^[0-9]+$/.test(minute)) return pattern;
  const every = /^\*\/([0-9]+)$/.exec(hour);
  if (every) return s.everyHours(Number(every[1]), two(minute));
  const span = /^([0-9]+)-([0-9]+)$/.exec(hour);
  if (span) return s.window(`${two(span[1] as string)}:${two(minute)}`, `${two(span[2] as string)}:${two(minute)}`);
  return /^[0-9]+$/.test(hour) ? s.daily(`${two(hour)}:${two(minute)}`) : pattern;
}

/** `poll=date` → `{ key: 'poll', text: 'Tarih' }`; ayrımı olmayan toplam satırında `key` boştur. */
export function dimensionText(c: OpsCodes, dimension: string): { key: string; text: string } {
  const eq = dimension.indexOf('=');
  if (eq < 0) return { key: '', text: dimension === '' ? label(c.dimensions, '') : dimension };
  return { key: dimension.slice(0, eq), text: Object.hasOwn(c.dimensionValues, dimension) ? (c.dimensionValues[dimension] as string) : dimension.slice(eq + 1) };
}

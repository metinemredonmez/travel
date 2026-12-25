// Kuyruk kataloğu, olay → kuyruk yönlendirmesi ve zamanlanmış işler (40 §12.2–12.4; BUS-05, ARC-05).
// Yalnız veri: BullMQ'yu içe aktarmaz. api süreci bu dosyayı yükleyebilir ama kuyruğa bağlanmaz;
// kuyruk bağlantısı yalnız worker sürecindedir (platform/worker/).
//
// Kurallar (unit testte zorlanır): her kuyrukta sonlu deneme (≤ 10), süre sınırı ve eşzamanlılık var;
// iş gövdesi yalnız kimlik taşır (kişisel veri Redis'e yazılmaz, LOG-02); jobId ':' içermez.
import type { EventPayloads, EventType } from './events.js';

export interface QueueDefinition {
  /** Toplam deneme sayısı (ilk çalışma dahil). Sonsuz retry yok. */
  attempts: number;
  /** Üstel bekleme tabanı: 1., 2., 3. yeniden denemede taban × 1, 2, 4... */
  backoffMs: number;
  concurrency: number;
  /** En uzun çalışma süresi; aşımda iş başarısız sayılır ve yeniden denenir. */
  timeoutMs: number;
}

export const QUEUES = {
  // 5 deneme: 30 sn, 1, 2, 4 dk bekleme. Giriş kodunda 10 dakikalık son geçerlilik (not_after) ayrıca keser.
  'email-send': { attempts: 5, backoffMs: 30_000, concurrency: 5, timeoutMs: 30_000 },
  // Takılan e-postayı yeniden kuyruğa alır, süresi geçeni kapatır. Her dakika; kaçan çalışma bir sonrakinde telafi edilir.
  'email-sweep': { attempts: 1, backoffMs: 0, concurrency: 1, timeoutMs: 50_000 },
  // Saatlik belge süresi süpürmesi (41 §4.1 katman 3; 40 §12.2: 3 deneme). Görünüm süresi geçen belgeyi
  // zaten gizler; bu iş durumu kalıcılaştırır, olay ve denetim kaydı üretir, 150. gün görevini açar.
  'license-expiry': { attempts: 3, backoffMs: 60_000, concurrency: 1, timeoutMs: 120_000 },
  // Günlük bölüm bakımı (41 §14.4, §16.2): denetim, güvenlik olayı ve dış tıklama tablolarında önümüzdeki
  // 3 ayın bölümü hazır tutulur. DEFAULT bölüm yoktur; eksik bölüm yazmayı durdurur, bu yüzden üç ay pay bırakılır.
  'partition-maintenance': { attempts: 3, backoffMs: 60_000, concurrency: 1, timeoutMs: 60_000 },
  // 3 saatte bir hava ön ısıtması (40 §11.1, §12.2: 2 deneme, sabit 1 dk). Yayındaki tesislerin hücreleri;
  // son 2,5 saatte alınan hücre atlanır, bu yüzden yeniden deneme çift çağrı üretmez. 48 saatten eski satırı siler.
  // İş 100 sn bütçeyle durur (kalan hücreler sonraki çalışmaya kalır); süre sınırı bütçe + son çağrı payı.
  'weather-prewarm': { attempts: 2, backoffMs: 60_000, concurrency: 1, timeoutMs: 120_000 },
  // Gece sürüş süresi ön hesabı (40 §10.2, §12.2: 3 deneme / üstel). İstanbul ilçe merkezleri + son 30 günün
  // hücreleri × yayındaki konaklamalar. 2 günden uzun geçerli çiftler atlanır: yeniden deneme ve gece içindeki
  // tekrar çalışmalar çift çağrı üretmez. 100 sn bütçe; kalan hücreler aynı gecenin sonraki çalışmasına kalır.
  'travel-matrix-prewarm': { attempts: 3, backoffMs: 60_000, concurrency: 1, timeoutMs: 120_000 },
  // Tesis konumu değişince o tesisin sürüş süreleri silinir (41 §6.4). Silme idempotenttir.
  'travel-time-invalidate': { attempts: 5, backoffMs: 30_000, concurrency: 2, timeoutMs: 30_000 },
  // Günlük radar araması saklaması (41 §15, NFR-10: 30 gün). Süresi geçen kayıtlar 1.000'lik gruplarla silinir;
  // bir çalışma en çok 50 grup siler, kalanı ertesi güne kalır. Silme idempotenttir.
  'radar-retention': { attempts: 3, backoffMs: 60_000, concurrency: 1, timeoutMs: 120_000 },
  // Son tarihi gelen oylamaları kapatır (GRP-06 AC4). Her dakika; kaçan çalışma bir sonrakinde telafi edilir.
  // Kapanma ile `poll.closed` olayı aynı transaction'da; kapalı oylama yeniden seçilmez (idempotent).
  'poll-close': { attempts: 1, backoffMs: 0, concurrency: 1, timeoutMs: 50_000 },
  // Karardaki tesis yayından kalkınca ya da geri gelince kilitli planları işaretler (GRP-08 AC3). Olayın yönüne değil
  // tesisin güncel yayın durumuna bakar: sıra karışsa ya da olay tekrar gelse de sonuç aynı, bildirim tekrar etmez.
  'trip-place-listing': { attempts: 5, backoffMs: 30_000, concurrency: 2, timeoutMs: 30_000 },
  // Uygulama içi bildirim dağıtımı (NOT-01; 40 §12.2: 5 deneme / üstel). Alıcılar işin çalıştığı anda hesaplanır;
  // bildirim satırı olay + alıcı anahtarıyla tekildir, yeniden deneme ikinci bildirim üretmez.
  'notify-fanout': { attempts: 5, backoffMs: 30_000, concurrency: 5, timeoutMs: 30_000 },
  // Günlük bildirim özeti e-postası (NOT-02): akşam 19:00; alıcı başına gün tekil anahtarı, tekrar çalışma ikinci özet
  // üretmez.
  'notification-digest': { attempts: 3, backoffMs: 60_000, concurrency: 1, timeoutMs: 120_000 },
  // Oylamanın son 24 saati (NOT-J; 40 §12.2 `poll-reminder`): 5 dakikada bir süpürme. Planlanan gecikmeli iş yerine
  // süpürme: son tarih değişince iptal edilecek iş yok. Hatırlatma kaydı ve olay aynı transaction'da; bir kez.
  'poll-reminder': { attempts: 1, backoffMs: 0, concurrency: 1, timeoutMs: 120_000 },
  // Saatlik plan yaşam döngüsü (NOT-J; 40 §12.2 `trip-lifecycle`, 3 deneme): tamamlanma, arşivleme ve "tarih adayları
  // geçti" hatırlatması. Her geçiş ve kayıt bir kez seçilir; yeniden deneme çift olay üretmez.
  'trip-lifecycle': { attempts: 3, backoffMs: 60_000, concurrency: 1, timeoutMs: 120_000 },
  // Günlük hava uyarısı kontrolü (NOT-J; PRD §11): başlangıcına 0–3 gün kalan kilitli planlar, önbellekteki taze
  // tahminden. Dış çağrı yok (ön ısıtma ayrı iş). Karar ve uyarı kümesi başına bir kez.
  'trip-weather-alert': { attempts: 3, backoffMs: 60_000, concurrency: 1, timeoutMs: 120_000 },
  // Günlük kapora ve ücretsiz iptal hatırlatması (G-12): son güne 0–2 gün kalan kilitli kararlar. Tarih başına bir kez;
  // hatırlatma kaydı ve olay aynı transaction'da.
  'trip-booking-reminder': { attempts: 3, backoffMs: 60_000, concurrency: 1, timeoutMs: 120_000 },
  // Yarım saatte bir son 3 günün depremleri (WX-02): EMSC, Türkiye çevresi, büyüklük ≥ 4,5. Aynı deprem bir kez yazılır; kapalıysa
  // çağrı yapılmaz. Başarısız çalışma bir sonrakinde telafi edilir (pencere 3 gün).
  'nature-earthquakes': { attempts: 2, backoffMs: 60_000, concurrency: 1, timeoutMs: 60_000 },
  // Saatlik doğa uyarısı kontrolü (WX-02): girişine en çok 7 gün kalan ya da süren kilitli planlar. Karar ve uyarı başına bir kez;
  // hatırlatma kaydı ve olay aynı transaction'da.
  'trip-nature-alert': { attempts: 3, backoffMs: 60_000, concurrency: 1, timeoutMs: 120_000 },
  // Mobil push (NOT-03; 40 §12.2 `push-send`: 3 deneme, üstel). Bildirim × cihaz başına bir iş; sağlayıcı hatasında
  // sınırlı yeniden deneme, sonra bırakılır (40 §15: bildirim uygulama içinde ve e-postada kalır).
  'push-send': { attempts: 3, backoffMs: 30_000, concurrency: 5, timeoutMs: 30_000 },
  // SMS (ADM-15; panel giriş kodu): 3 deneme, 10 sn taban. Kod 5 dakika geçerli; son geçerlilik (`not_after`) geçen
  // satır gönderilmez. Sağlayıcı yokken (`none`) satır ilk denemede `failed` kapanır, yeniden denenmez.
  'sms-send': { attempts: 3, backoffMs: 10_000, concurrency: 5, timeoutMs: 30_000 },
  // Hesap kalıcı silme (ACC-05; 41 §15.2): saatlik. Zamanı gelen her hesap kendi transaction'ında tümüyle silinir;
  // başarısız olan hesap bekler, sonraki çalışma baştan dener (yarım silme yok). 14 gün + en çok birkaç saat gecikme
  // Yönetmelik md. 12(1)(a)'daki 30 günün içinde kalır.
  'account-purge': { attempts: 1, backoffMs: 0, concurrency: 1, timeoutMs: 120_000 },
  // Silme zamanı gelen planlar (ACC-05, PRD §6.5 organizatörsüz plan; 41 §15): günlük. Plan, defteri ve misafir verisiyle
  // birlikte tek transaction'da silinir; kalan sonraki güne kalır.
  'trip-purge': { attempts: 3, backoffMs: 60_000, concurrency: 1, timeoutMs: 120_000 },
  // İYS aktarımı (ACC-06 AC3): 15 dakikada bir, en çok 500 pazarlama rızası satırı eskiden yeniye. Başarısız satır
  // `failed` kalır, sonraki çalışma yeniden dener. Yönetmelik süresi üç iş günü; aralık bunun çok altında.
  'iys-sync': { attempts: 1, backoffMs: 0, concurrency: 1, timeoutMs: 120_000 },
  // Günlük analitik saklaması (PLT-01; 41 §15): 13 aydan eski olay satırı ve 25 aydan eski günlük sayaç, 1.000'lik
  // gruplarla ve çalışma başına en çok 50 grup silinir; kalanı ertesi güne kalır. Silme idempotenttir.
  'analytics-retention': { attempts: 3, backoffMs: 60_000, concurrency: 1, timeoutMs: 120_000 },
  // İmzalı AI referans paketi (AI-S; 42 §2): gece etiket sözlüğü, ilçe ve bölge listesi, maskeleme sözlükleri. İçerik
  // değişmediyse dosya yeniden yazılmaz (sürüm içerikten). Yazma atomik (geçici dosya + yeniden adlandırma).
  'ai-reference': { attempts: 3, backoffMs: 60_000, concurrency: 1, timeoutMs: 60_000 },
  // AI defteri süpürmesi (AI-03; 42 §10): 5 dakikada bir, 2 dakikadan eski açık rezervasyonlar `unknown` olur ve
  // rezervasyon tutarı maliyet sayılır (api çöktüyse ya da kapanış yazılamadıysa). İdempotent.
  'ai-ledger-sweep': { attempts: 1, backoffMs: 0, concurrency: 1, timeoutMs: 60_000 },
  // Saklama (41 §15, 0057; DAT-01, DAT-05): saatlik. Kısa ömürlü kimlik kayıtları, süresi biten oturumlar, e-posta
  // adresleri, olay kutusu, tüketici kaydı, önbellek; dış tıklama anonimleştirme ve süresi dolan bölümler. Adım başına
  // en çok 10 grup × 1.000 satır, kalanı sonraki saate kalır. Silme idempotenttir.
  'data-retention': { attempts: 3, backoffMs: 60_000, concurrency: 1, timeoutMs: 120_000 },
  // Yüklenen görselin taraması (ADM-03; FIL-01, FIL-02): imza denetimi, ayrı alt süreçte yeniden kodlama, EXIF silme.
  // Eşzamanlılık 1: büyük görselin çözülmesi bellek ister (RES-01). Karar koşullu geçişle bir kez yazılır (idempotent).
  'media-process': { attempts: 3, backoffMs: 30_000, concurrency: 1, timeoutMs: 75_000 },
  // Medya deposu süpürmesi (ADM-03): terk edilen yükleme kapanır, takılan tarama yeniden kuyruğa girer, silinen ve
  // reddedilen dosyalar depodan kaldırılır. Bir çalışma en çok 200 kayıt işler; kalan sonraki çalışmaya kalır.
  'media-sweep': { attempts: 1, backoffMs: 0, concurrency: 1, timeoutMs: 60_000 },
  // Haftalık tazelik özeti (ADM-04 AC2): pazartesi 08:00. Alıcı başına hafta tekil anahtarı; tekrar çalışma ikinci özet
  // üretmez.
  'weekly-freshness-digest': { attempts: 3, backoffMs: 60_000, concurrency: 1, timeoutMs: 60_000 },
  // Bildirim kuyruğu (ADM-06): resmî yazı ve belge sorunu gelince ekibe hemen haber. Uyarının kaydı ile ileti aynı
  // transaction'da; yeniden deneme ikinci ileti yazmaz.
  'report-alert': { attempts: 5, backoffMs: 30_000, concurrency: 1, timeoutMs: 30_000 },
  // Resmî yazının 24 saatlik süresi (ADM-06 AC3; 40 §12.2): 15 dakikada bir; 12. saatte uyarı, 20. saatte alarm, süre dolunca bir
  // ileti daha. Kaçan çalışma bir sonrakinde telafi edilir.
  'report-sla-watch': { attempts: 1, backoffMs: 0, concurrency: 1, timeoutMs: 60_000 },
  // Aday tesis toplama (ADM-17): 15 dakikada bir zamanı gelen kurallar. Kuralın sırası çalışınca ileri gider; tekrar deneme
  // aynı kuralı ikinci kez çalıştırmaz.
  'candidate-import': { attempts: 2, backoffMs: 60_000, concurrency: 1, timeoutMs: 120_000 },
  // Bekleme listesi daveti (ADM-09, ACC-03): tek kullanımlık kod üretilir ve e-postası yazılır. Davet satırdan bir kez alınır;
  // tekrar çalışma ikinci kod ya da ileti üretmez.
  'waitlist-invite': { attempts: 5, backoffMs: 30_000, concurrency: 1, timeoutMs: 30_000 },
  // Destekten planlanan hesap silme (ADM-08, ACC-05): hesap sahibine tarihi ve geri alma yolunu yazar. Talep başına tek ileti.
  'account-deletion-notice': { attempts: 5, backoffMs: 30_000, concurrency: 1, timeoutMs: 30_000 },
  // Panelin sağlayıcı isteği (ADM-18: bağlantı denemesi, ürün arama, fiyat). Sonuç ve sağlayıcı hatası istek satırına yazılır;
  // sağlayıcı hatasında iş yeniden denenmez, düğmeye yeniden basılır. İkinci deneme yalnız altyapı hatası içindir.
  'provider-request': { attempts: 2, backoffMs: 5_000, concurrency: 1, timeoutMs: 75_000 },
  // Sağlayıcı bakımı (ADM-18): 15 dakikada bir. Süresi dolan sonuç ve fiyat silinir; yer listesi haftalık, bağlı ürünün satışta
  // olup olmadığı günlük, satış bildirimi saatlik. 90 sn bütçe; kalan sonraki çalışmaya kalır.
  'provider-sync': { attempts: 1, backoffMs: 0, concurrency: 1, timeoutMs: 120_000 },
} as const satisfies Record<string, QueueDefinition>;

export type QueueName = keyof typeof QUEUES;

export interface JobData {
  'email-send': { emailOutboxId: string };
  'email-sweep': Record<string, never>;
  'license-expiry': Record<string, never>;
  'partition-maintenance': Record<string, never>;
  'weather-prewarm': Record<string, never>;
  'travel-matrix-prewarm': Record<string, never>;
  'travel-time-invalidate': { placeId: string };
  'radar-retention': Record<string, never>;
  'poll-close': Record<string, never>;
  'trip-place-listing': { placeId: string };
  /** Olay kimliği, türü ve kayıt şemasıyla doğrulanmış yükü (yalnız kimlikler ve sabit kümeler). */
  'notify-fanout': { eventId: string; eventType: EventType; payload: Record<string, unknown> };
  'notification-digest': Record<string, never>;
  'poll-reminder': Record<string, never>;
  'trip-lifecycle': Record<string, never>;
  'trip-weather-alert': Record<string, never>;
  'trip-booking-reminder': Record<string, never>;
  'nature-earthquakes': Record<string, never>;
  'trip-nature-alert': Record<string, never>;
  'push-send': { notificationId: string; deviceId: string };
  'sms-send': { smsOutboxId: string };
  'account-purge': Record<string, never>;
  'trip-purge': Record<string, never>;
  'iys-sync': Record<string, never>;
  'analytics-retention': Record<string, never>;
  'ai-reference': Record<string, never>;
  'ai-ledger-sweep': Record<string, never>;
  'data-retention': Record<string, never>;
  'media-process': { mediaId: string };
  'media-sweep': Record<string, never>;
  'weekly-freshness-digest': Record<string, never>;
  'report-alert': { reportId: string };
  'report-sla-watch': Record<string, never>;
  'candidate-import': Record<string, never>;
  'waitlist-invite': { waitlistEntryId: string };
  'account-deletion-notice': { deletionRequestId: string };
  'provider-request': { providerRequestId: string };
  'provider-sync': Record<string, never>;
}

export interface Route<T extends EventType> {
  queue: QueueName;
  /** Verilirse yalnız koşula uyan olay kuyruğa girer. */
  when?: (payload: EventPayloads[T]) => boolean;
  /** BullMQ tekilleştirme anahtarı: aynı kimlik kuyrukta varken ikinci ekleme yok sayılır. */
  jobId: (payload: EventPayloads[T], eventId: string) => string;
  data: (payload: EventPayloads[T], eventId: string) => JobData[QueueName];
  /** 1 en yüksek. */
  priority?: (payload: EventPayloads[T]) => number;
}

/** Olayın tüketicisi yoksa liste boştur; röle olayı yine yayımlanmış sayar. */
export const ROUTES: { [T in EventType]: Route<T>[] } = {
  'email.queued': [
    {
      queue: 'email-send',
      // E-posta satırı kimliği: takılan satırı tarayan iş de aynı anahtarla ekler; çift gönderim olmaz.
      jobId: (p) => p.emailOutboxId,
      data: (p) => ({ emailOutboxId: p.emailOutboxId }),
      // Giriş kodu yüksek öncelikli (40 §12.2).
      priority: (p) => (p.category === 'security' ? 1 : 10),
    },
  ],
  // Yöneticiye haber tazelik panosu ve haftalık özetle (ADM-04); radar/trips rozetleri sonraki dilimlerde (41 §12.3).
  'license.expired': [],
  'license.expiring': [],
  // Karardaki tesis (GRP-08 AC3); radar rozetleri sonraki dilimlerde.
  'place.unpublished': [
    {
      queue: 'trip-place-listing',
      jobId: (_p, eventId) => `place-unlisted-${eventId}`,
      data: (p) => ({ placeId: p.placeId }),
    },
  ],
  'place.published': [
    {
      queue: 'trip-place-listing',
      jobId: (_p, eventId) => `place-listed-${eventId}`,
      data: (p) => ({ placeId: p.placeId }),
    },
  ],
  'place.location_changed': [
    {
      queue: 'travel-time-invalidate',
      // Olay kimliği: aynı olay iki kez yayımlansa da tek iş; ardışık iki konum değişikliği iki iş (ikisi de siler).
      jobId: (_p, eventId) => `place-moved-${eventId}`,
      data: (p) => ({ placeId: p.placeId }),
    },
  ],
  // Belge sorunu (p1) ekibe hemen haber verilir; öteki bildirimler kuyrukta bekler (ADM-06).
  'report.created': [
    {
      queue: 'report-alert',
      when: (p) => p.priority !== 'p2',
      jobId: (p) => `report-${p.reportId}`,
      data: (p) => ({ reportId: p.reportId }),
    },
  ],
  'report.official_received': [
    {
      queue: 'report-alert',
      jobId: (p) => `report-${p.reportId}`,
      data: (p) => ({ reportId: p.reportId }),
    },
  ],
  // Bildiren kişiye sonuç (PLC-04, ADM-06): yalnız uygulama içi.
  'report.closed': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'report.closed', payload: { ...p } }),
    },
  ],
  // Firma paneli (G-107): bugünkü sahibe itiraz, başvurana karar, erişimi biten kişiye haber.
  'business.claim_disputed': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'business.claim_disputed', payload: { ...p } }),
    },
  ],
  'business.claim_decided': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'business.claim_decided', payload: { ...p } }),
    },
  ],
  'business.change_decided': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'business.change_decided', payload: { ...p } }),
    },
  ],
  'business.access_ended': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'business.access_ended', payload: { ...p } }),
    },
  ],
  // Tüketici bildirim dilimiyle (NOT-01): organizatöre "oylama kapandı" bildirimi.
  'poll.closed': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'poll.closed', payload: { ...p } }),
    },
  ],
  // Tüketici bildirim dilimiyle (NOT-01): üyelere "karar kilitlendi" ve "karar yeniden açıldı".
  'trip.decided': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'trip.decided', payload: { ...p } }),
    },
  ],
  'trip.reopened': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'trip.reopened', payload: { ...p } }),
    },
  ],
  // Tüketici bildirim dilimiyle (NOT-01): organizatöre "Tesis artık listelenmiyor" ve "Tesis yeniden yayında".
  'trip.place_unlisted': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'trip.place_unlisted', payload: { ...p } }),
    },
  ],
  'trip.place_relisted': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'trip.place_relisted', payload: { ...p } }),
    },
  ],
  // Uygulama içi bildirim (NOT-01): plan, oylama, karar, defter ve transfer olayları dağıtım işine gider.
  'member.joined': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'member.joined', payload: { ...p } }),
    },
  ],
  'member.merge_requested': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'member.merge_requested', payload: { ...p } }),
    },
  ],
  'poll.opened': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'poll.opened', payload: { ...p } }),
    },
  ],
  'expense.added': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'expense.added', payload: { ...p } }),
    },
  ],
  'expense.updated': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'expense.updated', payload: { ...p } }),
    },
  ],
  'expense.deleted': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'expense.deleted', payload: { ...p } }),
    },
  ],
  'transfer.marked_sent': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'transfer.marked_sent', payload: { ...p } }),
    },
  ],
  'transfer.confirmed': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'transfer.confirmed', payload: { ...p } }),
    },
  ],
  'transfer.disputed': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'transfer.disputed', payload: { ...p } }),
    },
  ],
  'transfer.cancelled': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'transfer.cancelled', payload: { ...p } }),
    },
  ],
  // Zamanlanmış bildirimler (NOT-J): oylamanın son 24 saati, plan tamamlandı, tarih adayları geçti, hava uyarısı.
  'poll.closing_soon': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'poll.closing_soon', payload: { ...p } }),
    },
  ],
  'trip.completed': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'trip.completed', payload: { ...p } }),
    },
  ],
  'trip.dates_passed': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'trip.dates_passed', payload: { ...p } }),
    },
  ],
  'trip.booking_deadline': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'trip.booking_deadline', payload: { ...p } }),
    },
  ],
  'trip.nature_alert': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'trip.nature_alert', payload: { ...p } }),
    },
  ],
  'trip.weather_alert': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'trip.weather_alert', payload: { ...p } }),
    },
  ],
  'trip.orphaned': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'trip.orphaned', payload: { ...p } }),
    },
  ],
  'trip.purge_scheduled': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'trip.purge_scheduled', payload: { ...p } }),
    },
  ],
  'trip.deleted': [
    {
      queue: 'notify-fanout',
      jobId: (_p, eventId) => `notify-${eventId}`,
      data: (p, eventId) => ({ eventId, eventType: 'trip.deleted', payload: { ...p } }),
    },
  ],
  'push.queued': [
    {
      queue: 'push-send',
      // Olay bildirim × cihaz başına bir kez yazılır; olay kimliği iş kimliğidir.
      jobId: (_p, eventId) => `push-${eventId}`,
      data: (p) => ({ notificationId: p.notificationId, deviceId: p.deviceId }),
    },
  ],
  'sms.queued': [
    {
      queue: 'sms-send',
      // SMS satırı kimliği: aynı olay iki kez yayımlansa da tek iş.
      jobId: (p) => `sms-${p.smsOutboxId}`,
      data: (p) => ({ smsOutboxId: p.smsOutboxId }),
      // Giriş kodu yüksek öncelikli (e-postadaki güvenlik iletisiyle aynı).
      priority: () => 1,
    },
  ],
  'provider.requested': [
    {
      queue: 'provider-request',
      // İstek satırının kimliği: aynı olay iki kez yayımlansa da tek iş.
      jobId: (p) => `provider-${p.providerRequestId}`,
      data: (p) => ({ providerRequestId: p.providerRequestId }),
    },
  ],
  'waitlist.invited': [
    {
      queue: 'waitlist-invite',
      // Olay kimliği: süresi geçen davet yenilenince aynı kişi için yeni iş açılır.
      jobId: (_p, eventId) => `waitlist-${eventId}`,
      data: (p) => ({ waitlistEntryId: p.waitlistEntryId }),
    },
  ],
  'account.deletion_scheduled': [
    {
      queue: 'account-deletion-notice',
      jobId: (p) => `account-deletion-${p.deletionRequestId}`,
      data: (p) => ({ deletionRequestId: p.deletionRequestId }),
    },
  ],
  'media.uploaded': [
    {
      queue: 'media-process',
      // Yükleme bir kez tamamlanır; olay kimliği iş kimliğidir (süpürme kendi kimliğiyle ekler).
      jobId: (_p, eventId) => `media-${eventId}`,
      data: (p) => ({ mediaId: p.mediaId }),
    },
  ],
};

export interface ScheduleDefinition {
  /** Zamanlayıcı kimliği; mutabakat bu kimlikle yapılır. */
  id: string;
  queue: QueueName;
  /** Cron deseni; zaman dilimi her zaman Europe/Istanbul (40 §12.4). */
  pattern: string;
}

/** Kodda tanımlı zamanlanmış işler. Başlangıçta Redis'teki zamanlayıcılar bu listeyle eşitlenir. */
export const SCHEDULES: readonly ScheduleDefinition[] = [
  { id: 'email-sweep', queue: 'email-sweep', pattern: '* * * * *' },
  { id: 'license-expiry', queue: 'license-expiry', pattern: '5 * * * *' },
  { id: 'partition-maintenance', queue: 'partition-maintenance', pattern: '15 3 * * *' },
  { id: 'weather-prewarm', queue: 'weather-prewarm', pattern: '20 */3 * * *' },
  // Gece 01:10–06:10 arası saatte bir (40 §10.2 "gece"; her çalışma 100 sn bütçeli, idempotent).
  { id: 'travel-matrix-prewarm', queue: 'travel-matrix-prewarm', pattern: '10 1-6 * * *' },
  { id: 'radar-retention', queue: 'radar-retention', pattern: '45 3 * * *' },
  { id: 'poll-close', queue: 'poll-close', pattern: '* * * * *' },
  { id: 'notification-digest', queue: 'notification-digest', pattern: '0 19 * * *' },
  { id: 'poll-reminder', queue: 'poll-reminder', pattern: '*/5 * * * *' },
  { id: 'trip-lifecycle', queue: 'trip-lifecycle', pattern: '25 * * * *' },
  { id: 'trip-weather-alert', queue: 'trip-weather-alert', pattern: '0 8 * * *' },
  { id: 'trip-booking-reminder', queue: 'trip-booking-reminder', pattern: '5 9 * * *' },
  { id: 'nature-earthquakes', queue: 'nature-earthquakes', pattern: '7,37 * * * *' },
  // Gece bildirim gitmesin diye 08–21 arası, saatte bir.
  { id: 'trip-nature-alert', queue: 'trip-nature-alert', pattern: '12 8-21 * * *' },
  { id: 'account-purge', queue: 'account-purge', pattern: '40 * * * *' },
  { id: 'trip-purge', queue: 'trip-purge', pattern: '50 3 * * *' },
  { id: 'iys-sync', queue: 'iys-sync', pattern: '*/15 * * * *' },
  { id: 'analytics-retention', queue: 'analytics-retention', pattern: '55 3 * * *' },
  { id: 'ai-reference', queue: 'ai-reference', pattern: '35 2 * * *' },
  { id: 'ai-ledger-sweep', queue: 'ai-ledger-sweep', pattern: '*/5 * * * *' },
  { id: 'data-retention', queue: 'data-retention', pattern: '35 * * * *' },
  { id: 'media-sweep', queue: 'media-sweep', pattern: '*/10 * * * *' },
  { id: 'weekly-freshness-digest', queue: 'weekly-freshness-digest', pattern: '0 8 * * 1' },
  { id: 'report-sla-watch', queue: 'report-sla-watch', pattern: '*/15 * * * *' },
  { id: 'candidate-import', queue: 'candidate-import', pattern: '*/15 * * * *' },
  { id: 'provider-sync', queue: 'provider-sync', pattern: '*/15 * * * *' },
];

export const SCHEDULE_TZ = 'Europe/Istanbul';

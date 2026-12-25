// Sistem durumu (A-14), gönderimler (A-19) ve raporlar (A-20) ekranlarının metinleri; lib/i18n.tsx bunları birleştirir.
// Kodların karşılığı (kuyruk adı, hata nedeni, şablon, olay) ops-codes.ts'te.
import { type OpsCodes, opsCodesEn, opsCodesTr } from './ops-codes.ts';

export interface OpsMessages {
  codes: OpsCodes;
  /** Üç ekranın ortak sözcükleri. */
  ops: {
    all: string;
    from: string;
    apply: string;
    reset: string;
    loadMore: string;
    exportCsv: string;
    none: string;
    never: string;
    details: string;
    updated: (t: string) => string;
    last24h: string;
    last7d: string;
    last30d: string;
    range: string;
    status: string;
    queue: string;
    attempts: string;
    reasonCode: string;
    duration: (seconds: number) => string;
    ago: (t: string) => string;
    later: (t: string) => string;
    justNow: string;
    ms: (ms: number) => string;
    showTable: string;
    showChart: string;
    /** Grafiğin klavye açıklaması. */
    chartHint: string;
  };
  command: {
    title: Record<'pause' | 'resume' | 'run_now' | 'retry_failed' | 'retry_job', string>;
    body: Record<'pause' | 'resume' | 'run_now' | 'retry_failed' | 'retry_job', string>;
    reason: string;
    reasonHint: string;
    reauthNeeded: string;
    reauthButton: string;
    cancel: string;
    sent: string;
    errors: { reauth: string; invalid: string; notFound: string; tooMany: string; generic: string };
  };
  systemPage: {
    title: string;
    sub: string;
    services: string;
    lastSeen: string;
    since: string;
    instances: (n: number) => string;
    outbox: string;
    outboxPending: (n: string) => string;
    outboxOldest: (t: string) => string;
    outboxEmpty: string;
    tabs: Record<'kuyruklar' | 'gecmis' | 'komutlar' | 'saklama', string>;
    problems: (n: number) => string;
    allGood: string;
    schedule: string;
    onEvent: string;
    lastOk: string;
    nextRun: string;
    waiting: string;
    active: string;
    delayed: string;
    failed: string;
    day: string;
    dayText: (ok: string, retry: string, dead: string) => string;
    avgDuration: string;
    concurrency: string;
    timeout: string;
    lastFailure: string;
    openCommand: string;
    captured: string;
    openHistory: string;
    code: string;
    emptyQueues: string;
    trigger: string;
    outcome: string;
    started: string;
    finished: string;
    took: string;
    attempt: string;
    jobId: string;
    emptyRuns: string;
    runsNote: string;
    command: string;
    requestedBy: string;
    requestedAt: string;
    closedAt: string;
    result: string;
    affected: string;
    reason: string;
    emptyCommands: string;
    step: string;
    lastRun: string;
    lastResult: string;
    resultOk: string;
    resultError: string;
    lastAffected: string;
    affected7d: string;
    errors7d: string;
    emptyRetention: string;
    retentionNote: string;
  };
  deliveriesPage: {
    title: string;
    sub: string;
    email: string;
    sms: string;
    push: string;
    iys: string;
    waiting: string;
    retrying: string;
    failed: string;
    sent24h: string;
    suppressed24h: string;
    expired24h: string;
    failed24h: string;
    retry24h: string;
    synced24h: string;
    pending: string;
    oldest: string;
    digest: string;
    digestLast: string;
    pushHistory: string;
    iysHistory: string;
    tabs: Record<'e-posta' | 'sms' | 'iys', string>;
    category: string;
    template: string;
    recipient: string;
    created: string;
    nextAttempt: string;
    validUntil: string;
    sentAt: string;
    closedAt: string;
    finishedAt: string;
    addressDeleted: string;
    decision: string;
    source: string;
    channel: string;
    decidedAt: string;
    syncedAt: string;
    emptyEmail: string;
    emptySms: string;
    emptyIys: string;
    masked: string;
    noRetry: string;
  };
  analyticsPage: {
    title: string;
    sub: string;
    tabs: Record<'olcum' | 'talep' | 'sorular', string>;
    northStar: string;
    northStarSub: string;
    thisWeek: string;
    lastWeek: string;
    weekOf: string;
    decided: string;
    weeks: string;
    weekOption: (n: number) => string;
    dayOption: (n: number) => string;
    days: string;
    events: string;
    eventsSub: string;
    event: string;
    total: string;
    daily: string;
    consentedEvents: string;
    consentedActors: string;
    consentNote: string;
    breakdown: string;
    value: string;
    noBreakdown: string;
    noEvents: string;
    demandNote: (min: number) => string;
    searches: string;
    empty: string;
    withResult: string;
    uncovered: string;
    group: string;
    share: (p: string) => string;
    dailySearches: string;
    dailySearchesSub: string;
    origins: string;
    regions: string;
    vibes: string;
    accommodation: string;
    drive: string;
    driveUpTo: (min: string) => string;
    other: string;
    unknown: Record<'origins' | 'regions' | 'vibes' | 'accommodation' | 'drive', string>;
    emptyDemand: string;
    noSearches: string;
    day: string;
    savedSearches: string;
    savedSearchesSub: string;
    asked: string;
    answered: string;
    unanswered: string;
    askedShare: (p: string) => string;
    topics: string;
    topicsSub: string;
    topic: string;
    gaps: string;
    gapsSub: string;
    place: string;
    noGaps: string;
    noQuestions: string;
    questionNote: string;
  };
}

const minutesTr = (s: number): string => {
  if (s < 60) return `${s} sn`;
  if (s < 3600) return `${Math.round(s / 60)} dk`;
  return s < 172_800 ? `${Math.round(s / 3600)} sa` : `${Math.round(s / 86_400)} gün`;
};
const minutesEn = (s: number): string => {
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  return s < 172_800 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86_400)} days`;
};

export const opsTr: OpsMessages = {
  codes: opsCodesTr,
  ops: {
    all: 'Hepsi',
    from: 'Aralık',
    apply: 'Süz',
    reset: 'Temizle',
    loadMore: 'Daha eskileri getir',
    exportCsv: 'CSV indir',
    none: '—',
    never: 'Henüz yok',
    details: 'Ayrıntı',
    updated: (t) => `Güncelleme: ${t}`,
    last24h: 'Son 24 saat',
    last7d: 'Son 7 gün',
    last30d: 'Son 30 gün',
    range: 'Zaman',
    status: 'Durum',
    queue: 'İş',
    attempts: 'Deneme',
    reasonCode: 'Neden',
    duration: minutesTr,
    ago: (t) => `${t} önce`,
    later: (t) => `${t} sonra`,
    justNow: 'şimdi',
    ms: (v) => (v < 1000 ? `${v} ms` : `${(v / 1000).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} sn`),
    showTable: 'Tablo göster',
    showChart: 'Grafik göster',
    chartHint: 'Sağ ve sol ok tuşlarıyla sütunlar arasında gezinin.',
  },
  command: {
    title: {
      pause: 'Kuyruğu duraklat',
      resume: 'Kuyruğu sürdür',
      run_now: 'Şimdi çalıştır',
      retry_failed: 'Başarısızları yeniden dene',
      retry_job: 'İşi yeniden dene',
    },
    body: {
      pause: 'Kuyruk durur; gelen işler bekler ve siz sürdürene kadar çalışmaz.',
      resume: 'Bekleyen işler kaldığı yerden çalışmaya başlar.',
      run_now: 'Zamanlanmış iş beklemeden bir kez çalışır; sonraki zamanı değişmez.',
      retry_failed: 'Kuyrukta duran başarısız işler (en çok 1.000) yeniden sıraya alınır.',
      retry_job: 'Bu iş baştan, tam deneme hakkıyla yeniden sıraya alınır.',
    },
    reason: 'Gerekçe',
    reasonHint: 'En az 10 karakter; denetim kaydına yazılır.',
    reauthNeeded: 'Bu işlem için kimliğinizi yeniden doğrulayın.',
    reauthButton: 'Kimliğimi doğrula',
    cancel: 'Vazgeç',
    sent: 'Komut arka plan işçisine verildi',
    errors: {
      reauth: 'Kimliğinizi yeniden doğrulayın, sonra tekrar gönderin.',
      invalid: 'Bu işlem şu an yapılamıyor: kuyrukta bekleyen başka bir komut olabilir ya da iş artık yeniden denenemez.',
      notFound: 'Kuyruk ya da iş bulunamadı.',
      tooMany: 'Çok sık denendi. Bir dakika sonra yeniden deneyin.',
      generic: 'İşlem yapılamadı. Yeniden deneyin.',
    },
  },
  systemPage: {
    title: 'Sistem durumu',
    sub: 'Sunucular, arka plan işleri ve saklama temizliği.',
    services: 'Sunucular',
    lastSeen: 'Son bilgi',
    since: 'Açık kaldığı süre',
    instances: (n) => `${n} kopya`,
    outbox: 'Olay kutusu',
    outboxPending: (n) => `${n} olay bekliyor`,
    outboxOldest: (t) => `En eskisi ${t} bekliyor`,
    outboxEmpty: 'Bekleyen yok',
    tabs: { kuyruklar: 'Kuyruklar', gecmis: 'İş geçmişi', komutlar: 'Komutlar', saklama: 'Saklama' },
    problems: (n) => `${n} iş bakılmalı`,
    allGood: 'Bütün işler çalışıyor',
    schedule: 'Zamanı',
    onEvent: 'Olay gelince',
    lastOk: 'Son başarılı',
    nextRun: 'Sonraki',
    waiting: 'Bekleyen',
    active: 'Çalışan',
    delayed: 'Ertelenen',
    failed: 'Başarısız',
    day: 'Son 24 saat',
    dayText: (ok, retry, dead) => `${ok} başarılı · ${retry} yeniden · ${dead} başarısız`,
    avgDuration: 'Ortalama süre',
    concurrency: 'Aynı anda çalışan',
    timeout: 'Süre sınırı',
    lastFailure: 'Son hata',
    openCommand: 'Bekleyen komut',
    captured: 'Bilginin saati',
    openHistory: 'Geçmişini aç',
    code: 'Kod',
    emptyQueues: 'Kuyruk bilgisi yok.',
    trigger: 'Başlatan',
    outcome: 'Sonuç',
    started: 'Başladı',
    finished: 'Bitti',
    took: 'Süre',
    attempt: 'Kaçıncı deneme',
    jobId: 'İş numarası',
    emptyRuns: 'Bu süzgeçle eşleşen çalışma yok.',
    runsNote: 'Çalışmalar 30 gün saklanır.',
    command: 'Komut',
    requestedBy: 'İsteyen',
    requestedAt: 'İstendi',
    closedAt: 'Kapandı',
    result: 'Sonuç',
    affected: 'Etkilenen iş',
    reason: 'Gerekçe',
    emptyCommands: 'Henüz komut verilmedi. Bir kuyruğu açıp duraklatabilir, sürdürebilir ya da yeniden çalıştırabilirsiniz.',
    step: 'Temizlenen kayıt',
    lastRun: 'Son çalışma',
    lastResult: 'Son sonuç',
    resultOk: 'Başarılı',
    resultError: 'Hata',
    lastAffected: 'Son çalışmada',
    affected7d: '7 günde silinen',
    errors7d: '7 günde hata',
    emptyRetention: 'Saklama temizliği henüz çalışmadı.',
    retentionNote: 'Temizlik saatte bir çalışır; süresi dolan kayıt silinir ya da anonimleştirilir.',
  },
  deliveriesPage: {
    title: 'Gönderimler',
    sub: 'E-posta, SMS, telefon bildirimi ve İYS aktarımı.',
    email: 'E-posta',
    sms: 'SMS',
    push: 'Telefon bildirimi',
    iys: 'İYS aktarımı',
    waiting: 'Bekleyen',
    retrying: 'Yeniden denenecek',
    failed: 'Başarısız',
    sent24h: 'Son 24 saatte gönderilen',
    suppressed24h: 'Gönderilmeyen (engel)',
    expired24h: 'Süresi dolan',
    failed24h: 'Son 24 saatte başarısız',
    retry24h: 'Yeniden denenen',
    synced24h: 'Son 24 saatte aktarılan',
    pending: 'Aktarılacak',
    oldest: 'En eski bekleyen',
    digest: 'Günlük özet',
    digestLast: 'Günlük özetin son başarılı çalışması',
    pushHistory: 'Bildirim geçmişi',
    iysHistory: 'Aktarım geçmişi',
    tabs: { 'e-posta': 'E-posta', sms: 'SMS', iys: 'İYS' },
    category: 'Tür',
    template: 'İleti',
    recipient: 'Alıcı',
    created: 'Oluşturuldu',
    nextAttempt: 'Sonraki deneme',
    validUntil: 'Geçerlilik sonu',
    sentAt: 'Gönderildi',
    closedAt: 'Kapandı',
    finishedAt: 'Kapandı',
    addressDeleted: 'Adres silindi',
    decision: 'Karar',
    source: 'Kaynak',
    channel: 'Kanal',
    decidedAt: 'Karar zamanı',
    syncedAt: 'Aktarıldı',
    emptyEmail: 'Bu süzgeçle eşleşen e-posta yok.',
    emptySms: 'Bu süzgeçle eşleşen SMS yok.',
    emptyIys: 'Bu süzgeçle eşleşen pazarlama izni yok.',
    masked: 'Alıcı maskeli gösterilir; iletinin içeriği panele gelmez.',
    noRetry: 'Bu ileti panelden yeniden denenemez.',
  },
  analyticsPage: {
    title: 'Analitik',
    sub: 'Haftalık kararlar, ürün ölçümleri, arama talebi ve tesislere sorulanlar.',
    tabs: { olcum: 'Ürün ölçümleri', talep: 'Talep haritası', sorular: 'Tesis soruları' },
    northStar: 'Haftalık kararlaşan plan',
    northStarSub: 'O hafta tarihi ve yeri kesinleşen, en az üç kişinin geliyorum dediği grup planları.',
    thisWeek: 'Bu hafta',
    lastWeek: 'Geçen hafta',
    weekOf: 'Hafta başlangıcı',
    decided: 'Kararlaşan plan',
    weeks: 'Hafta',
    weekOption: (n) => `Son ${n} hafta`,
    dayOption: (n) => `Son ${n} gün`,
    days: 'Gün',
    events: 'Olaylar',
    eventsSub: 'Sayılar herkesi kapsar; kişi sayısı yalnız ölçüme izin verenlerden.',
    event: 'Olay',
    total: 'Toplam',
    daily: 'Günlük',
    consentedEvents: 'İzinli kayıt',
    consentedActors: 'İzin veren kişi',
    consentNote: 'İzin vermeyen kullanıcıda yalnız toplam sayılır; kişiye bağlı kayıt tutulmaz.',
    breakdown: 'Dağılım',
    value: 'Değer',
    noBreakdown: 'Bu olayın alt dağılımı yok.',
    noEvents: 'Bu aralıkta kayıt yok.',
    demandNote: (min) => `${min} aramanın altındaki satırlar “Diğer” altında toplanır; kimse tek başına görünmez.`,
    searches: 'Arama',
    empty: 'Boş sonuç',
    withResult: 'Sonuç bulundu',
    uncovered: 'Bölge dışı',
    group: 'Grup planından',
    share: (p) => `aramaların %${p}`,
    dailySearches: 'Günlük arama',
    dailySearchesSub: 'Sütunun alt parçası boş sonuç veren aramalar.',
    origins: 'Nereden',
    regions: 'Nereye',
    vibes: 'Ne arıyorlar',
    accommodation: 'Konaklama türü',
    drive: 'En uzun sürüş',
    driveUpTo: (min) => `${min} dakikaya kadar`,
    other: 'Diğer (az sayıda)',
    unknown: { origins: 'Bilinmiyor', regions: 'Bölgelerimizin dışı', vibes: 'Belirtilmedi', accommodation: 'Belirtilmedi', drive: 'Sınır yok' },
    emptyDemand: 'Bu aralıkta yeterli arama yok.',
    noSearches: 'Bu aralıkta arama yapılmadı. Uygulamada arama yapıldıkça burası dolar.',
    day: 'Gün',
    savedSearches: 'Kayıtlı arama',
    savedSearchesSub: 'Şu an saklı olan; aralığa bağlı değil.',
    asked: 'Sorulan',
    answered: 'Yanıtlanan',
    unanswered: 'Bilgisi olmayan',
    askedShare: (p) => `soruların %${p}`,
    topics: 'Neler soruluyor',
    topicsSub: 'Çubuğun koyu parçası yanıt veremediğimiz sorular.',
    topic: 'Konu',
    gaps: 'Eksik bilgiler',
    gapsSub: 'Sorulup kayıtta bulunmayan bilgi. Tesisi açıp tamamlayın.',
    place: 'Tesis',
    noGaps: 'Bu aralıkta yanıtsız kalan soru yok.',
    noQuestions: 'Bu aralıkta soru sorulmadı.',
    questionNote: 'Yalnız konu sayılır; soru metni ve soran kişi hiçbir yerde tutulmaz.',
  },
};

export const opsEn: OpsMessages = {
  codes: opsCodesEn,
  ops: {
    all: 'All',
    from: 'Range',
    apply: 'Filter',
    reset: 'Clear',
    loadMore: 'Load older',
    exportCsv: 'Download CSV',
    none: '—',
    never: 'Not yet',
    details: 'Details',
    updated: (t) => `Updated: ${t}`,
    last24h: 'Last 24 hours',
    last7d: 'Last 7 days',
    last30d: 'Last 30 days',
    range: 'Time',
    status: 'Status',
    queue: 'Job',
    attempts: 'Attempts',
    reasonCode: 'Reason',
    duration: minutesEn,
    ago: (t) => `${t} ago`,
    later: (t) => `in ${t}`,
    justNow: 'now',
    ms: (v) => (v < 1000 ? `${v} ms` : `${(v / 1000).toLocaleString('en-GB', { maximumFractionDigits: 1 })} s`),
    showTable: 'Show table',
    showChart: 'Show chart',
    chartHint: 'Use the left and right arrow keys to move between columns.',
  },
  command: {
    title: {
      pause: 'Pause queue',
      resume: 'Resume queue',
      run_now: 'Run now',
      retry_failed: 'Retry failed jobs',
      retry_job: 'Retry job',
    },
    body: {
      pause: 'The queue stops; new jobs wait and do not run until you resume it.',
      resume: 'Waiting jobs start running again from where they stopped.',
      run_now: 'The scheduled job runs once right away; its next time does not change.',
      retry_failed: 'Failed jobs still in the queue (up to 1,000) are queued again.',
      retry_job: 'This job is queued again from the start with all its attempts.',
    },
    reason: 'Reason',
    reasonHint: 'At least 10 characters; written to the audit log.',
    reauthNeeded: 'Verify your identity again for this action.',
    reauthButton: 'Verify my identity',
    cancel: 'Cancel',
    sent: 'Command given to the background worker',
    errors: {
      reauth: 'Verify your identity again, then resend.',
      invalid: 'This cannot be done now: another command may be waiting for the queue, or the job can no longer be retried.',
      notFound: 'Queue or job not found.',
      tooMany: 'Tried too often. Try again in a minute.',
      generic: 'The action failed. Try again.',
    },
  },
  systemPage: {
    title: 'System status',
    sub: 'Servers, background jobs and retention cleanup.',
    services: 'Servers',
    lastSeen: 'Last report',
    since: 'Running for',
    instances: (n) => `${n} ${n === 1 ? 'instance' : 'instances'}`,
    outbox: 'Event outbox',
    outboxPending: (n) => `${n} events waiting`,
    outboxOldest: (t) => `Oldest waiting ${t}`,
    outboxEmpty: 'Nothing waiting',
    tabs: { kuyruklar: 'Queues', gecmis: 'Job history', komutlar: 'Commands', saklama: 'Retention' },
    problems: (n) => `${n} ${n === 1 ? 'job needs' : 'jobs need'} attention`,
    allGood: 'All jobs are running',
    schedule: 'Schedule',
    onEvent: 'On event',
    lastOk: 'Last success',
    nextRun: 'Next',
    waiting: 'Waiting',
    active: 'Running',
    delayed: 'Delayed',
    failed: 'Failed',
    day: 'Last 24 hours',
    dayText: (ok, retry, dead) => `${ok} succeeded · ${retry} retried · ${dead} failed`,
    avgDuration: 'Average duration',
    concurrency: 'Running at once',
    timeout: 'Time limit',
    lastFailure: 'Last error',
    openCommand: 'Pending command',
    captured: 'Information from',
    openHistory: 'Open history',
    code: 'Code',
    emptyQueues: 'No queue information.',
    trigger: 'Started by',
    outcome: 'Result',
    started: 'Started',
    finished: 'Finished',
    took: 'Duration',
    attempt: 'Attempt number',
    jobId: 'Job number',
    emptyRuns: 'No runs match this filter.',
    runsNote: 'Runs are kept for 30 days.',
    command: 'Command',
    requestedBy: 'Requested by',
    requestedAt: 'Requested',
    closedAt: 'Closed',
    result: 'Result',
    affected: 'Jobs affected',
    reason: 'Reason',
    emptyCommands: 'No commands yet. Open a queue to pause, resume or run it again.',
    step: 'Records cleaned',
    lastRun: 'Last run',
    lastResult: 'Last result',
    resultOk: 'Succeeded',
    resultError: 'Error',
    lastAffected: 'In the last run',
    affected7d: 'Removed in 7 days',
    errors7d: 'Errors in 7 days',
    emptyRetention: 'Retention cleanup has not run yet.',
    retentionNote: 'Cleanup runs hourly; records past their period are deleted or anonymised.',
  },
  deliveriesPage: {
    title: 'Deliveries',
    sub: 'Email, SMS, phone notifications and IYS sync.',
    email: 'Email',
    sms: 'SMS',
    push: 'Phone notifications',
    iys: 'IYS sync',
    waiting: 'Waiting',
    retrying: 'To be retried',
    failed: 'Failed',
    sent24h: 'Sent in the last 24 hours',
    suppressed24h: 'Not sent (blocked)',
    expired24h: 'Expired',
    failed24h: 'Failed in the last 24 hours',
    retry24h: 'Retried',
    synced24h: 'Synced in the last 24 hours',
    pending: 'To be synced',
    oldest: 'Oldest waiting',
    digest: 'Daily digest',
    digestLast: 'Last successful run of the daily digest',
    pushHistory: 'Notification history',
    iysHistory: 'Sync history',
    tabs: { 'e-posta': 'Email', sms: 'SMS', iys: 'IYS' },
    category: 'Type',
    template: 'Message',
    recipient: 'Recipient',
    created: 'Created',
    nextAttempt: 'Next attempt',
    validUntil: 'Valid until',
    sentAt: 'Sent',
    closedAt: 'Closed',
    finishedAt: 'Closed',
    addressDeleted: 'Address deleted',
    decision: 'Decision',
    source: 'Source',
    channel: 'Channel',
    decidedAt: 'Decided',
    syncedAt: 'Synced',
    emptyEmail: 'No emails match this filter.',
    emptySms: 'No SMS match this filter.',
    emptyIys: 'No marketing consents match this filter.',
    masked: 'Recipients are masked; message content never reaches the panel.',
    noRetry: 'This message cannot be retried from the panel.',
  },
  analyticsPage: {
    title: 'Analytics',
    sub: 'Weekly decisions, product measurements, search demand and questions about places.',
    tabs: { olcum: 'Product measurements', talep: 'Demand map', sorular: 'Place questions' },
    northStar: 'Trips decided per week',
    northStarSub: 'Group trips whose date and place were fixed that week, with at least three people going.',
    thisWeek: 'This week',
    lastWeek: 'Last week',
    weekOf: 'Week starting',
    decided: 'Decided trips',
    weeks: 'Weeks',
    weekOption: (n) => `Last ${n} weeks`,
    dayOption: (n) => `Last ${n} days`,
    days: 'Days',
    events: 'Events',
    eventsSub: 'Counts include everyone; the number of people covers only those who allowed measurement.',
    event: 'Event',
    total: 'Total',
    daily: 'Daily',
    consentedEvents: 'Consented records',
    consentedActors: 'Consenting people',
    consentNote: 'Without consent only the total is counted; no record is tied to the person.',
    breakdown: 'Breakdown',
    value: 'Value',
    noBreakdown: 'This event has no breakdown.',
    noEvents: 'No records in this range.',
    demandNote: (min) => `Rows with fewer than ${min} searches are grouped under “Other”; nobody appears alone.`,
    searches: 'Searches',
    empty: 'No results',
    withResult: 'Results found',
    uncovered: 'Outside coverage',
    group: 'From group trips',
    share: (p) => `${p}% of searches`,
    dailySearches: 'Searches per day',
    dailySearchesSub: 'The lower part of each bar is searches without results.',
    origins: 'From',
    regions: 'To',
    vibes: 'What they look for',
    accommodation: 'Stay type',
    drive: 'Longest drive',
    driveUpTo: (min) => `Up to ${min} minutes`,
    other: 'Other (few)',
    unknown: { origins: 'Unknown', regions: 'Outside our regions', vibes: 'Not stated', accommodation: 'Not stated', drive: 'No limit' },
    emptyDemand: 'Not enough searches in this range.',
    noSearches: 'No searches in this range. This fills up as people search in the app.',
    day: 'Day',
    savedSearches: 'Saved searches',
    savedSearchesSub: 'Stored right now, whatever the range.',
    asked: 'Asked',
    answered: 'Answered',
    unanswered: 'Not on record',
    askedShare: (p) => `${p}% of questions`,
    topics: 'What people ask',
    topicsSub: 'The dark part of each bar is questions we could not answer.',
    topic: 'Topic',
    gaps: 'Missing information',
    gapsSub: 'Asked for, but not in the record. Open the place and fill it in.',
    place: 'Place',
    noGaps: 'No unanswered questions in this range.',
    noQuestions: 'No questions in this range.',
    questionNote: 'Only topics are counted; the question text and the person are never stored.',
  },
};

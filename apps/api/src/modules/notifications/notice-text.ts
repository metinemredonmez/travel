// Uygulama içi bildirim metinleri (NOT-01; PRD §11 bildirim olayları). Saf fonksiyonlar.
// - Başlık planın adıdır; metin tek satır ve en çok 300 karakterdir (veritabanı kısıtı).
// - Dil kuralı (İL-03): "öde", "bakiye", "cüzdan" yok; transferler "gönderdi / aldı" diye anlatılır.
// - Kullanıcı metni (harcama açıklaması) kısaltılır; IBAN ve e-posta biçimleri temizlenir (LOG-02).
import type { BackupReason, WeatherAlertDay } from '../../platform/events.js';
import { scrubText } from '../../platform/redaction.js';

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const TITLE_MAX = 120;
const BODY_MAX = 300;
const SNIPPET_MAX = 60;
/** Hava uyarısı metninde gösterilen en çok gün; kalanlar "ve N gün daha". */
const WEATHER_DAYS_SHOWN = 4;
const LOCAL_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' });
const LOCAL_TIME = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** "15–16 Mayıs", "30 Mayıs – 1 Haziran", "15 Mayıs"; yıl yalnız aralık yıl değiştiriyorsa yazılır. */
export function dateLabel(start: string, end: string): string {
  const [sy, sm, sd] = start.split('-').map(Number) as [number, number, number];
  const [ey, em, ed] = end.split('-').map(Number) as [number, number, number];
  const month = (m: number): string => MONTHS[m - 1] ?? '';
  if (start === end) return `${sd} ${month(sm)}`;
  if (sy !== ey) return `${sd} ${month(sm)} ${sy} – ${ed} ${month(em)} ${ey}`;
  if (sm === em) return `${sd}–${ed} ${month(sm)}`;
  return `${sd} ${month(sm)} – ${ed} ${month(em)}`;
}

/** Kuruş → "1.234,56 TL" (Türkçe gruplama). */
export function money(kurus: number): string {
  const abs = Math.abs(kurus);
  const lira = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${kurus < 0 ? '-' : ''}${lira},${String(abs % 100).padStart(2, '0')} TL`;
}

/** Tek satır, kırpılmış ve temizlenmiş kısa metin. */
export function snippet(text: string, max = SNIPPET_MAX): string {
  const flat = scrubText(text).replace(/\s+/g, ' ').trim();
  return [...flat].length > max ? `${[...flat].slice(0, max - 1).join('')}…` : flat;
}

/** Anın Türkiye saatiyle "15 Mayıs 18:00" gösterimi. */
export function moment(at: Date): string {
  const day = LOCAL_DATE.format(at);
  return `${dateLabel(day, day)} ${LOCAL_TIME.format(at)}`;
}

export function title(tripTitle: string): string {
  return snippet(tripTitle, TITLE_MAX) || 'Grup planı';
}

function body(text: string): string {
  return snippet(text, BODY_MAX);
}

export type NoticeType =
  | 'member_joined'
  | 'member_merge_requested'
  | 'poll_opened'
  | 'poll_closing_soon'
  | 'poll_closed'
  | 'decision_locked'
  | 'decision_reopened'
  | 'rsvp_confirmation_requested'
  | 'place_unpublished'
  | 'place_relisted'
  | 'expense_added'
  | 'expense_updated'
  | 'expense_deleted'
  | 'transfer_marked_sent'
  | 'transfer_confirmed'
  | 'transfer_disputed'
  | 'transfer_cancelled'
  | 'weather_alert'
  | 'trip_reminder'
  | 'booking_deadline'
  | 'nature_alert'
  | 'trip_deleted'
  | 'report_reviewed'
  | 'business_claim'
  | 'business_dispute'
  | 'business_access'
  | 'business_change';

const BACKUP_WHY: Record<BackupReason, string> = {
  weather: 'Plan günlerinde hava bozuyor',
  nature: 'Plan günleri için doğa uyarısı var',
  place_unlisted: 'Karardaki tesis artık listelenmiyor',
  other: 'Karar yeniden açıldı',
};

export const TEXTS = {
  memberJoined: (name: string) => body(`${snippet(name, 40)} plana katıldı.`),
  /** İki cihazdan iki kez katılan kişi (ACC-04): kaynak kayıt hedefe taşınır; onay bu iki kayıttan birinden gelir. */
  mergeRequested: (source: string, target: string, expiresAt: Date) =>
    body(`Organizatör "${snippet(source, 40)}" ve "${snippet(target, 40)}" kayıtlarını birleştirmeyi önerdi. İkisi de sensen ${moment(expiresAt)} tarihine kadar onayla.`),
  /** B planı oylamasında (GRP-15) neyin bozulduğu da yazılır; karar bu bildirimle birlikte yeniden açılmıştır. */
  pollOpened: (pollType: string, backup?: BackupReason) =>
    body(backup === undefined ? `${pollType === 'date' ? 'Tarih' : 'Plan'} oylaması açıldı. Oyunu ver.` : `${BACKUP_WHY[backup]}: aynı günler için B planı oylaması açıldı. Oyunu ver.`),
  pollClosed: (pollType: string) => body(`${pollType === 'date' ? 'Tarih' : 'Plan'} oylaması kapandı.`),
  pollClosingSoon: (pollType: string, closesAt: Date) =>
    body(`${pollType === 'date' ? 'Tarih' : 'Plan'} oylaması kapanmak üzere (son: ${moment(closesAt)}). Oyunu ver.`),
  tripCompleted: () => body('Plan tamamlandı. Harcamaları ekle ve hesaplaşmayı kontrol et.'),
  tripOrphaned: (purgeOn: string) =>
    body(`Organizatör hesabını sildi ve planda başka kayıtlı üye yok. Plan ${dateLabel(purgeOn, purgeOn)} tarihinde silinecek.`),
  /** Saklama süresi dolan plan (41 §15.1): masraf dökümü silmeden önce indirilebilir. */
  tripPurgeScheduled: (purgeOn: string) =>
    body(`Bu plan iki yıldır kullanılmadı; ${dateLabel(purgeOn, purgeOn)} tarihinde masraflarıyla birlikte silinecek. Gerekiyorsa masraf dökümünü o güne kadar indir.`),
  /** "Bu bilgi yanlış" bildiriminin sonucu (ADM-06): başlık tesisin adıdır; iç not yazılmaz. */
  reportReviewed: (resolution: string) => {
    const outcome: Record<string, string> = {
      content_removed: 'tesis yayından kaldırıldı',
      data_corrected: 'bilgi düzeltildi',
      no_action: 'bilgi kontrol edildi, değişiklik gerekmedi',
      duplicate: 'aynı konu daha önce bildirilmişti',
    };
    return body(`Bildirimin incelendi: ${outcome[resolution] ?? 'sonuçlandı'}. Teşekkürler.`);
  },
  /** İşletme başvurusunun kararı (G-107): başlık tesisin adıdır. Gerekçe ve yönetimin yazdığı açıklama panelde okunur. */
  businessClaim: (outcome: string) => {
    const lines: Record<string, string> = {
      approved: 'İşletme başvurun onaylandı. Tesisini İşletme panelinden yönetebilirsin.',
      rejected: 'İşletme başvurun kabul edilmedi. Nedenini ve itiraz yolunu İşletme panelinde görebilirsin.',
      info_requested: 'İşletme başvurun için ek bilgi istendi. Ayrıntı İşletme panelinde.',
    };
    return body(lines[outcome] ?? 'İşletme başvurunda gelişme var.');
  },
  businessDispute: () =>
    body('Yönettiğin tesis için başka biri başvurdu. Karar en erken 7 gün sonra verilir. Tesis sana aitse iletişim sayfasından bize yaz.'),
  /** Öneri kabul edilince yayına çıkmaz; taslağa girer ve ikinci bir kişinin onayını bekler (ADM-02). */
  businessChange: (kind: string, outcome: string) => {
    const what = kind === 'photo' ? 'Yüklediğin fotoğraf' : kind === 'document' ? 'Yüklediğin belge' : 'Bilgi önerin';
    if (outcome === 'rejected') return body(`${what} kabul edilmedi. Nedenini İşletme panelinde görebilirsin.`);
    return body(kind === 'document' ? `${what} incelendi ve kabul edildi.` : `${what} kabul edildi; son denetimden sonra yayına girer.`);
  },
  businessAccess: (reason: string) =>
    body(
      reason === 'replaced'
        ? 'Tesisin yönetimi başka bir sahibe geçti; bu tesisteki erişimin kapandı. Bir yanlışlık varsa iletişim sayfasından bize yaz.'
        : 'Bu tesisteki yönetim erişimin kapatıldı. Bir yanlışlık varsa iletişim sayfasından bize yaz.',
    ),
  tripDeleted: () => body('Organizatör planı sildi. Planın oylamaları, programı ve masraf defteri de silindi.'),
  datesPassed: (lastDate: string) =>
    body(`Son tarih adayı (${dateLabel(lastDate, lastDate)}) geçti ve karar verilmedi. Yeni tarih oylaması açabilir ya da planı iptal edebilirsin.`),
  weatherAlert: (days: readonly WeatherAlertDay[]) => {
    const parts = days.slice(0, WEATHER_DAYS_SHOWN).map((d) => {
      const measures = [
        d.windKmh !== undefined ? `rüzgâr ${d.windKmh} km/sa` : null,
        d.precipPct !== undefined ? `yağış olasılığı %${d.precipPct}` : null,
      ].filter((m): m is string => m !== null);
      return `${dateLabel(d.date, d.date)}: ${measures.join(', ')}`;
    });
    const more = days.length > WEATHER_DAYS_SHOWN ? ` ve ${days.length - WEATHER_DAYS_SHOWN} gün daha` : '';
    return body(`Hava uyarısı — ${parts.join('; ')}${more}. Hazırlığını buna göre yap.`);
  },
  /** Doğa uyarısı (WX-02): başlık ve kaynak uyarının kendisinden; yönlendirme genel, talimat kaynağındadır. */
  natureAlert: (alertTitle: string, source: string, place: string | null) =>
    body(`${place ? `${snippet(place, 60)}: ` : ''}${snippet(alertTitle, 120)}. Kaynak: ${snippet(source, 60)}. Gitmeden önce resmî duyuruyu kontrol et.`),
  /** Kapora ya da ücretsiz iptalin son günleri (G-12); platform rezervasyon yapmaz, tesisin kendi koşulu geçerlidir. */
  bookingDeadline: (kind: 'deposit' | 'cancellation', dueOn: string, place: string | null, depositPercent: number | null) => {
    const day = dateLabel(dueOn, dueOn);
    const what = kind === 'cancellation' ? (place ? 'ücretsiz iptalin' : 'Ücretsiz iptalin') : depositPercent !== null ? `%${depositPercent} kaporanın` : place ? 'kaporanın' : 'Kaporanın';
    const next = kind === 'deposit' ? 'Gönderdiysen planda işaretle.' : 'Koşulu tesisten doğrula.';
    return body(`${place ? `${snippet(place, 60)} için ` : ''}${what} son günü ${day}. ${next}`);
  },
  decisionLocked: (start: string, end: string, place: string | null) =>
    body(`Karar kilitlendi: ${dateLabel(start, end)}${place ? `, ${snippet(place, 60)}` : ''}.`),
  rsvpConfirmation: (start: string, end: string) => body(`Karar tarihleri ${dateLabel(start, end)}. Katılımını teyit et.`),
  decisionReopened: () => body('Karar yeniden açıldı; plan yeniden oylamada.'),
  placeUnpublished: (place: string | null) => body(`Karardaki tesis artık listelenmiyor${place ? `: ${snippet(place, 60)}` : ''}.`),
  placeRelisted: (place: string | null) => body(`Karardaki tesis yeniden yayında${place ? `: ${snippet(place, 60)}` : ''}.`),
  expense: (kind: 'added' | 'updated' | 'deleted', actor: string, description: string, amountKurus: number) => {
    const verb = kind === 'added' ? 'harcama ekledi' : kind === 'updated' ? 'harcamayı düzenledi' : 'harcamayı sildi';
    return body(`${snippet(actor, 40)} ${verb}: ${snippet(description)} (${money(amountKurus)}).`);
  },
  transfer: (kind: 'marked_sent' | 'confirmed' | 'disputed' | 'cancelled', actor: string, amountKurus: number) => {
    const who = snippet(actor, 40);
    const amount = money(amountKurus);
    if (kind === 'marked_sent') return body(`${who} sana ${amount} gönderdiğini işaretledi. Aldıysan onayla.`);
    if (kind === 'confirmed') return body(`${who} ${amount} aldığını onayladı.`);
    if (kind === 'disputed') return body(`${who} ${amount} almadığını bildirdi.`);
    return body(`${who} ${amount} için "Gönderdim" işaretini geri aldı.`);
  },
} as const;

/**
 * Mobil push metinleri (NOT-03; PRD §11 "Push (S)" sütunu; 40 §9: bildirim metninde kişisel veri yok). Kilit
 * ekranında ve yurt dışındaki push servisinde görünür: kişi, tesis ve plan adı, tutar ve tarih yazılmaz; ayrıntı
 * uygulamada. Tabloda olmayan tür (oylama kapandı, harcamalar, geri alınan transfer, hatırlatmalar) push üretmez.
 */
export const PUSH_TEXTS: Readonly<Partial<Record<NoticeType, { title: string; body: string }>>> = {
  member_joined: { title: 'Yeni üye', body: 'Planına yeni bir üye katıldı.' },
  member_merge_requested: { title: 'Onayın bekleniyor', body: 'Bir plandaki iki kaydını birleştirmek için onayın isteniyor.' },
  poll_opened: { title: 'Oylama açıldı', body: 'Planında yeni bir oylama açıldı. Oyunu ver.' },
  poll_closing_soon: { title: 'Oylamanın son 24 saati', body: 'Bir oylama kapanmak üzere. Oyunu ver.' },
  decision_locked: { title: 'Karar kilitlendi', body: 'Planının tarihi ve yeri kesinleşti.' },
  decision_reopened: { title: 'Karar yeniden açıldı', body: 'Planın yeniden oylamada.' },
  rsvp_confirmation_requested: { title: 'Katılımını teyit et', body: 'Karar tarihleri için katılımını teyit et.' },
  place_unpublished: { title: 'Tesis listelenmiyor', body: 'Karardaki tesis artık listelenmiyor.' },
  place_relisted: { title: 'Tesis yeniden yayında', body: 'Karardaki tesis yeniden yayında.' },
  transfer_marked_sent: { title: 'Ödeme işaretlendi', body: 'Sana bir ödeme gönderildi olarak işaretlendi. Aldıysan onayla.' },
  transfer_confirmed: { title: 'Ödeme onaylandı', body: 'Gönderdiğin ödeme alındı olarak onaylandı.' },
  transfer_disputed: { title: 'Ödeme alınmadı', body: 'Gönderdiğin bir ödeme için "almadım" bildirildi.' },
  booking_deadline: { title: 'Rezervasyon hatırlatması', body: 'Planındaki rezervasyon için son günler. Ayrıntı uygulamada.' },
  nature_alert: { title: 'Doğa uyarısı', body: 'Planının yeri için bir doğa uyarısı var. Ayrıntı uygulamada.' },
  weather_alert: { title: 'Hava uyarısı', body: 'Planının günleri için hava uyarısı var. Ayrıntı uygulamada.' },
};

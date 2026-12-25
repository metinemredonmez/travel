// E-posta şablonları (ACC-01 AC1, AC5; MAIL-01). Bağlantılar sabit APP_PUBLIC_ORIGIN'den üretilir; istekteki
// Host kullanılmaz. Şablon sürümü satırda saklanır: metin değişince eski satırlar eski sürümle gönderilir.
import { moment } from './notice-text.js';

export interface RenderedEmail {
  subject: string;
  text: string;
}

export interface RenderContext {
  appPublicOrigin: string;
  /**
   * Yönetim panelinin sabit origin'i (worker `ADMIN_PUBLIC_ORIGIN`; MAIL-01). Yalnız admin e-postaları (0065, 0074)
   * kullanır; yoksa bu e-postalar `template_origin_missing` ile gönderilmez.
   */
  adminPublicOrigin?: string | null;
}

type Renderer = (payload: Record<string, unknown>, secret: Record<string, unknown>, ctx: RenderContext) => RenderedEmail;

/** Tek kullanımlık kod e-postası. Plan adı ve üye bilgisi yazılmaz: adres yanlış kişiye aitse plan sızmasın. */
function codeEmail(subject: string, label: string, ignoreNote: string, page: string): Renderer {
  return (payload, secret, ctx) => {
    const code = secret.code;
    const minutes = payload.validMinutes;
    if (typeof code !== 'string' || !/^[0-9]{6}$/.test(code) || typeof minutes !== 'number') throw new Error('template_data_invalid');
    return {
      subject,
      text: [
        `${label}: ${code}`,
        '',
        `Kod ${minutes} dakika geçerlidir ve yalnız bir kez kullanılabilir.`,
        ignoreNote,
        '',
        `Giriş sayfası: ${ctx.appPublicOrigin}${page}`,
        '',
      ].join('\r\n'),
    };
  };
}

/**
 * Bağlantılı giriş kodu (D2-01). Bağlantı `#` sonrasında: sunucuya, vekile ve e-posta tarayıcılarının ön yüklemesine
 * gitmez; sayfa yalnız "Giriş yap" tıklamasıyla gönderir. Bağlantı da kod gibi tek kullanımlık ve aynı süreli.
 */
function loginCodeWithLink(payload: Record<string, unknown>, secret: Record<string, unknown>, ctx: RenderContext): RenderedEmail {
  const code = secret.code;
  const link = secret.link;
  const minutes = payload.validMinutes;
  if (typeof code !== 'string' || !/^[0-9]{6}$/.test(code) || typeof minutes !== 'number') throw new Error('template_data_invalid');
  if (typeof link !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(link)) throw new Error('template_data_invalid');
  return {
    subject: 'Giriş kodun',
    text: [
      `Giriş kodun: ${code}`,
      '',
      'Kodu yazmak yerine bu bağlantıyı açıp "Giriş yap" düğmesine de basabilirsin:',
      `${ctx.appPublicOrigin}/giris/baglanti#${link}`,
      '',
      `Kod ve bağlantı ${minutes} dakika geçerlidir; biri kullanılınca ikisi de geçersiz olur.`,
      'Bu isteği sen yapmadıysan bu e-postayı yok say; hesabında değişiklik yapılmadı. Bağlantıyı kimseyle paylaşma.',
      '',
    ].join('\r\n'),
  };
}

/**
 * Bekleme listesi pazarlama onayı (0056, D4-04; çift onay). Bağlantı `#` sonrasında: e-posta tarayıcılarının ön
 * yüklemesi onay vermez; sayfa yalnız "Onaylıyorum" tıklamasıyla gönderir. Adres ya da şehir yazılmaz.
 */
function waitlistMarketingConfirm(payload: Record<string, unknown>, secret: Record<string, unknown>, ctx: RenderContext): RenderedEmail {
  const link = secret.link;
  const days = payload.validDays;
  if (typeof link !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(link)) throw new Error('template_data_invalid');
  if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 30) throw new Error('template_data_invalid');
  return {
    subject: 'Kampanya e-postası iznini onayla',
    text: [
      'Bekleme listesine katılırken kampanya ve duyuru e-postaları almak istediğini belirttin.',
      '',
      'Onaylamak için bu bağlantıyı açıp "Onaylıyorum" düğmesine bas:',
      `${ctx.appPublicOrigin}/bekleme/onay#${link}`,
      '',
      `Bağlantı ${days} gün geçerlidir ve yalnız bir kez kullanılabilir.`,
      'Bu isteği sen yapmadıysan bu e-postayı yok say; onaylamadıkça sana kampanya e-postası gönderilmez.',
      '',
    ].join('\r\n'),
  };
}

/** Kapalı beta daveti (ADM-09; ACC-03): kişinin bekleme listesi başvurusuna yanıt. Tanıtım metni yok; ad ve şehir yazılmaz. */
function waitlistInvite(payload: Record<string, unknown>, secret: Record<string, unknown>, ctx: RenderContext): RenderedEmail {
  const code = secret.code;
  const until = typeof payload.expiresAt === 'string' ? new Date(payload.expiresAt) : null;
  if (typeof code !== 'string' || !/^BETA(-[0-9A-Z]{4}){4}$/.test(code) || until === null || Number.isNaN(until.getTime())) throw new Error('template_data_invalid');
  return {
    subject: 'Davet kodun hazır',
    text: [
      'Bekleme listesine katılmıştın; hesap açman için bir davet kodu ayırdık.',
      '',
      `Davet kodun: ${code}`,
      '',
      `Giriş sayfasında e-posta adresini yaz, sorulduğunda bu kodu gir: ${ctx.appPublicOrigin}/giris`,
      `Kod bir hesap açar ve ${moment(until)} tarihine kadar geçerlidir.`,
      '',
      'Listeye sen katılmadıysan bu e-postayı yok say; kod kullanılmadıkça hesap açılmaz.',
      'Bu davetten başka ileti göndermeyiz; adresin 12 ay sonra bekleme listesinden silinir.',
      '',
    ].join('\r\n'),
  };
}

const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length > 0 && v.length <= max && !/[\r\n]/.test(v) ? v : null);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Bildirim türü → konu (NOT-02). Konu sabit metin + plan adı; kullanıcı metni konuya yalnız plan adı olarak girer. */
const NOTICE_SUBJECTS: Record<string, string> = {
  poll_opened: 'Oylama açıldı',
  poll_closing_soon: 'Oylamanın son 24 saati',
  decision_locked: 'Karar kilitlendi',
  decision_reopened: 'Karar yeniden açıldı',
  rsvp_confirmation_requested: 'Katılımını teyit et',
  place_unpublished: 'Karardaki tesis listelenmiyor',
  place_relisted: 'Karardaki tesis yeniden yayında',
  weather_alert: 'Hava uyarısı',
  booking_deadline: 'Rezervasyon için son günler',
  nature_alert: 'Doğa uyarısı',
  member_merge_requested: 'Onayın bekleniyor',
};

const NOTICE_FOOTER = [
  'Bu e-posta üyesi olduğun grup planındaki bir gelişme için gönderildi; pazarlama iletisi değildir.',
  'Platform para tutmaz ve aktarmaz; ödeme yapmanı isteyen bir e-postaya güvenme.',
];

/** Tek bildirim e-postası (NOT-02): başlık (plan adı), uygulama içi bildirimin metni ve plan bağlantısı. */
const tripNotice: Renderer = (payload, _secret, ctx) => {
  const kind = typeof payload.kind === 'string' ? payload.kind : '';
  const subject = NOTICE_SUBJECTS[kind];
  const title = str(payload.tripTitle, 120);
  const body = str(payload.body, 300);
  const tripId = typeof payload.tripId === 'string' && UUID.test(payload.tripId) ? payload.tripId : null;
  if (!subject || !title || !body || !tripId) throw new Error('template_data_invalid');
  // Birleştirme önerisi yalnız kendi bildiriminden onaylanır; öneri kimliği e-postaya yazılmaz.
  const link = kind === 'member_merge_requested' ? `Bildirimlerini aç: ${ctx.appPublicOrigin}/bildirimler` : `Planı aç: ${ctx.appPublicOrigin}/planlar/${tripId}`;
  return {
    subject: `${subject}: ${title}`,
    text: [title, '', body, '', link, '', ...NOTICE_FOOTER, ''].join('\r\n'),
  };
};

/**
 * İşletme paneli haberi (G-107; docs/58 §6). Tesis adı, karar ve gerekçe e-postada yoktur: içerik yalnız panelde okunur. Şifre,
 * kod ya da belge istenmez; oltalama iletisi bununla karışmasın diye metin bunu açıkça söyler (MAIL-01).
 */
const BUSINESS_SUBJECTS: Record<string, string> = {
  business_claim: 'İşletme başvurunda gelişme var',
  business_dispute: 'Yönettiğin tesis için başka biri başvurdu',
  business_access: 'Bir tesisteki yönetim erişimin kapandı',
  business_change: 'Tesis önerin sonuçlandı',
};
const businessNotice: Renderer = (payload, _secret, ctx) => {
  const kind = typeof payload.kind === 'string' ? payload.kind : '';
  const subject = Object.hasOwn(BUSINESS_SUBJECTS, kind) ? BUSINESS_SUBJECTS[kind] : undefined;
  if (subject === undefined) throw new Error('template_data_invalid');
  return {
    subject,
    text: [
      `${subject}. Ayrıntı bildirimlerinde ve İşletme panelinde.`,
      '',
      `İşletme paneli: ${ctx.appPublicOrigin}/isletme/giris`,
      `Bize yaz: ${ctx.appPublicOrigin}/iletisim`,
      '',
      'Bu e-posta tesis yönetimiyle ilgili bir işlem için gönderildi; pazarlama iletisi değildir.',
      'E-postayla şifre, giriş kodu, belge ya da ödeme istemeyiz.',
      '',
    ].join('\r\n'),
  };
};

/** Günlük özet (NOT-02; PRD §11: yeni üye ve harcama değişiklikleri). Plan başına satırlar; fazlası sayıyla. */
const dailyDigest: Renderer = (payload, _secret, ctx) => {
  const date = typeof payload.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(payload.date) ? payload.date : null;
  const groups = Array.isArray(payload.groups) ? payload.groups : null;
  const more = typeof payload.more === 'number' && Number.isInteger(payload.more) && payload.more >= 0 ? payload.more : null;
  if (!date || !groups || groups.length === 0 || more === null) throw new Error('template_data_invalid');
  const lines: string[] = ['Planlarındaki son 24 saatin özeti:', ''];
  for (const g of groups as Record<string, unknown>[]) {
    const title = str(g.tripTitle, 120);
    const tripId = typeof g.tripId === 'string' && UUID.test(g.tripId) ? g.tripId : null;
    const items = Array.isArray(g.lines) ? g.lines.map((l) => str(l, 300)) : [];
    if (!title || !tripId || items.length === 0 || items.some((l) => l === null)) throw new Error('template_data_invalid');
    lines.push(title, ...items.map((l) => `- ${l}`), `Planı aç: ${ctx.appPublicOrigin}/planlar/${tripId}`, '');
  }
  if (more > 0) lines.push(`Uygulamada ${more} bildirim daha var.`, '');
  return { subject: 'Günlük özet: planlarında neler oldu', text: [...lines, ...NOTICE_FOOTER, ''].join('\r\n') };
};

/**
 * Hesap silme planlandı (ACC-05; güvenlik iletisi). Kalıcı silme anı İstanbul saatiyle; geri alma yolu. Talebi sahibi
 * yapmadıysa (oturumu ele geçirilmiş) bu ileti tek uyarıdır, bu yüzden pazarlama iletisi değil, güvenlik kategorisidir.
 */
export const ACCOUNT_DELETION_TEMPLATE = 'account_deletion_scheduled';
const ACCOUNT_DELETION_DATE = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'long', timeStyle: 'short' });
const accountDeletionScheduled: Renderer = (payload, _secret, ctx) => {
  const raw = typeof payload.effectiveAt === 'string' ? payload.effectiveAt : '';
  const at = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(raw) ? new Date(raw) : null;
  if (!at || Number.isNaN(at.getTime())) throw new Error('template_data_invalid');
  return {
    subject: 'Hesabın silinecek',
    text: [
      'Hesabını silme isteğini aldık.',
      '',
      `Hesabın ${ACCOUNT_DELETION_DATE.format(at)} tarihinde kalıcı olarak silinecek. Bu tarihe kadar giriş yapıp silmeyi geri alabilirsin.`,
      'Silindiğinde profilin, e-posta adresin, IBAN bilgin ve kayıtlı çıkış noktaların silinir. Grup planlarındaki harcamalar "Silinmiş üye" adıyla kalır.',
      '',
      'Bu isteği sen yapmadıysan hemen giriş yap ve silmeyi geri al.',
      `Giriş sayfası: ${ctx.appPublicOrigin}/giris`,
      '',
    ].join('\r\n'),
  };
};

/**
 * Site şifresi belirlendi, değişti ya da kaldırıldı (G-69; güvenlik iletisi). İşlemi sahibi yapmadıysa tek uyarı budur;
 * bağlantı yalnız sitenin yapılandırılmış origin'inden (MAIL-01).
 */
export const PASSWORD_CHANGED_TEMPLATE = 'password_changed';
const PASSWORD_CHANGES = {
  set: { subject: 'Hesabına şifre eklendi', line: 'Hesabına şifre eklendi. Artık e-posta kodu ya da şifreyle girebilirsin.' },
  changed: { subject: 'Şifren değişti', line: 'Hesabının şifresi değişti.' },
  removed: { subject: 'Şifren kaldırıldı', line: 'Hesabının şifresi kaldırıldı. Girişte e-postana gelen kodu kullanırsın.' },
} as const;
const passwordChanged: Renderer = (payload, _secret, ctx) => {
  const change = payload.change;
  if (change !== 'set' && change !== 'changed' && change !== 'removed') throw new Error('template_data_invalid');
  const text = PASSWORD_CHANGES[change];
  return {
    subject: text.subject,
    text: [
      text.line,
      'Bu işlemi yaptığın cihaz dışındaki bütün oturumların kapandı.',
      '',
      'Bunu sen yapmadıysan biri e-posta kutuna girmiş olabilir. Önce e-posta hesabının şifresini değiştir, sonra e-posta koduyla girip yeni bir şifre belirle.',
      `Giriş sayfası: ${ctx.appPublicOrigin}/giris`,
      '',
    ].join('\r\n'),
  };
};

/**
 * Admin güvenlik e-postaları (0065; ADM-14). Bağlantı ve giriş sayfası yalnız panelin yapılandırılmış origin'inden
 * (MAIL-01): istekteki Host ya da X-Forwarded-Host hiçbir yoldan buraya gelmez. Token `#` sonrasında: sunucuya, vekile
 * ve e-posta tarayıcılarının ön yüklemesine gitmez; sayfa yalnız düğmeye basınca gönderir. Kişisel veri (ad, kullanıcı
 * adı) yazılmaz: adres yanlış kişiye aitse hesap bilgisi sızmasın.
 */
const ADMIN_LINK = /^[A-Za-z0-9_-]{43}$/;

function adminOrigin(ctx: RenderContext): string {
  const origin = ctx.adminPublicOrigin;
  if (typeof origin !== 'string' || origin === '') throw new Error('template_origin_missing');
  return origin;
}

function adminLink(payload: Record<string, unknown>, secret: Record<string, unknown>): { link: string; minutes: number } {
  const link = secret.link;
  const minutes = payload.validMinutes;
  if (typeof link !== 'string' || !ADMIN_LINK.test(link)) throw new Error('template_data_invalid');
  if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 1 || minutes > 60) throw new Error('template_data_invalid');
  return { link, minutes };
}

const adminRegisterVerify: Renderer = (payload, secret, ctx) => {
  const origin = adminOrigin(ctx);
  const { link, minutes } = adminLink(payload, secret);
  return {
    subject: 'Yönetim paneli hesabınızı doğrulayın',
    text: [
      'Yönetim paneli için hesap açma isteğinizi aldık.',
      '',
      'Hesabı açmak için bu bağlantıyı açıp "Hesabı doğrula" düğmesine basın:',
      `${origin}/giris/dogrula#${link}`,
      '',
      `Bağlantı ${minutes} dakika geçerlidir ve yalnız bir kez kullanılabilir. Hesap yetkisiz açılır; yetkiyi başka bir yönetici verir.`,
      'Bu isteği siz yapmadıysanız bu e-postayı yok sayın; bağlantı açılmadıkça hesap açılmaz. Bağlantıyı kimseyle paylaşmayın.',
      '',
    ].join('\r\n'),
  };
};

const adminRegisterExists: Renderer = (_payload, _secret, ctx) => {
  const origin = adminOrigin(ctx);
  return {
    subject: 'Yönetim paneli hesabınız zaten var',
    text: [
      'Bu adresle yönetim paneline kayıt olma isteği aldık. Bu adresin zaten bir yönetici hesabı var; yeni hesap açılmadı.',
      '',
      'Şifrenizi hatırlamıyorsanız giriş sayfasından yenileyebilirsiniz.',
      `Giriş sayfası: ${origin}/giris`,
      '',
      'Bu isteği siz yapmadıysanız bu e-postayı yok sayın; hesabınızda değişiklik yapılmadı.',
      '',
    ].join('\r\n'),
  };
};

const adminPasswordReset: Renderer = (payload, secret, ctx) => {
  const origin = adminOrigin(ctx);
  const { link, minutes } = adminLink(payload, secret);
  return {
    subject: 'Yönetim paneli şifrenizi yenileyin',
    text: [
      'Yönetim paneli şifrenizi yenileme isteği aldık.',
      '',
      'Yeni şifre belirlemek için bu bağlantıyı açın:',
      `${origin}/giris/sifre-yenile#${link}`,
      '',
      `Bağlantı ${minutes} dakika geçerlidir ve yalnız bir kez kullanılabilir. Şifre değişince açık oturumlarınız kapanır; doğrulama uygulamanız değişmez.`,
      'Bu isteği siz yapmadıysanız bu e-postayı yok sayın; şifreniz değişmedi. Bağlantıyı kimseyle paylaşmayın.',
      '',
    ].join('\r\n'),
  };
};

const adminPasswordChanged: Renderer = (_payload, _secret, ctx) => {
  const origin = adminOrigin(ctx);
  return {
    subject: 'Yönetim paneli şifreniz değişti',
    text: [
      'Yönetim paneli hesabınızın şifresi e-postayla gönderilen yenileme bağlantısıyla değiştirildi. Açık oturumlarınız kapatıldı.',
      '',
      'Bu değişikliği siz yaptıysanız başka bir şey yapmanız gerekmez.',
      'Siz yapmadıysanız giriş sayfasından şifrenizi yeniden yenileyin ve durumu başka bir yöneticiye bildirin.',
      `Giriş sayfası: ${origin}/giris`,
      '',
    ].join('\r\n'),
  };
};

/** Haftalık tazelik özetindeki alan adları (ADM-04 AC2; PRD Ek A.6). */
const FRESHNESS_FIELDS: Record<string, string> = {
  license: 'belge',
  price: 'fiyat',
  season: 'sezon',
  pet_policy: 'evcil hayvan',
  contact: 'iletişim',
  photo: 'fotoğraf',
};
const count = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/** Panoyu görebilen yöneticilere haftalık özet: bölge ve alan başına sayı. Tesis adı ve kişisel veri yok (DAT-01). */
const adminFreshnessDigest: Renderer = (payload, _secret, ctx) => {
  const origin = adminOrigin(ctx);
  const { overdue, dueSoon, regions, more } = payload;
  if (!count(overdue) || !count(dueSoon) || !count(more) || !Array.isArray(regions)) throw new Error('template_data_invalid');
  const rows = (regions as Record<string, unknown>[]).map((r) => {
    const name = str(r.name, 120);
    const fields = Object.entries((r.overdue ?? {}) as Record<string, unknown>);
    if (!name || fields.length === 0 || fields.some(([f, n]) => FRESHNESS_FIELDS[f] === undefined || !count(n))) throw new Error('template_data_invalid');
    const total = fields.reduce((sum, [, n]) => sum + (n as number), 0);
    return `- ${name}: ${total} (${fields.map(([f, n]) => `${FRESHNESS_FIELDS[f]} ${n as number}`).join(', ')})`;
  });
  return {
    subject: overdue > 0 ? `Tazelik özeti: ${overdue} kontrol gecikti` : `Tazelik özeti: ${dueSoon} kontrol yaklaşıyor`,
    text: [
      `Geciken kontrol: ${overdue}`,
      `Önümüzdeki 14 günde günü gelecek kontrol: ${dueSoon}`,
      '',
      ...(rows.length > 0 ? ['Gecikenler, bölge ve bilgi türüne göre:', ...rows, ...(more > 0 ? [`- ${more} bölge daha panoda`] : []), ''] : []),
      'Süresi biten belgeyle konaklama yayından düşer; 90 günü geçen fiyat sitede gizlenir.',
      `Tazelik panosu: ${origin}/tazelik`,
      '',
      'Bu özet her pazartesi, tesis verisine bakan yöneticilere gönderilir.',
      '',
    ].join('\r\n'),
  };
};

const REPORT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Uyarı türleri, en acili önce (ADM-06 AC3). */
const REPORT_ALERT_TEXT: Record<string, string> = {
  breached: 'süresi doldu',
  alarm: '4 saatten az kaldı',
  warning: '12 saatten az kaldı',
  received: 'yeni',
};

/** Bildirim kuyruğunun uyarısı: tür, son saat ve kaydın adresi. Tesis adı, yazı numarası ve bildirim metni yok (DAT-01). */
const adminReportAlert: Renderer = (payload, _secret, ctx) => {
  const origin = adminOrigin(ctx);
  const { alerts, more } = payload;
  if (!Array.isArray(alerts) || alerts.length === 0 || !count(more)) throw new Error('template_data_invalid');
  const rows = (alerts as Record<string, unknown>[]).map((a) => {
    const due = typeof a.dueAt === 'string' ? new Date(a.dueAt) : null;
    if (typeof a.reportId !== 'string' || !REPORT_ID.test(a.reportId) || typeof a.alert !== 'string' || REPORT_ALERT_TEXT[a.alert] === undefined || due === null || Number.isNaN(due.getTime())) {
      throw new Error('template_data_invalid');
    }
    return { rank: Object.keys(REPORT_ALERT_TEXT).indexOf(a.alert), alert: a.alert, name: a.official === true ? 'Resmî yazı' : 'Belge sorunu', due: moment(due), url: `${origin}/bildirimler#${a.reportId}` };
  });
  const [first] = [...rows].sort((a, b) => a.rank - b.rank);
  if (first === undefined) throw new Error('template_data_invalid');
  const total = rows.length + more;
  return {
    subject: total === 1 ? `Bildirim: ${first.name}, ${REPORT_ALERT_TEXT[first.alert] ?? ''}` : `Bildirim kuyruğu: ${total} kayıt, en acili ${REPORT_ALERT_TEXT[first.alert] ?? ''}`,
    text: [
      ...rows.flatMap((r) => [`${r.name}: ${REPORT_ALERT_TEXT[r.alert] ?? ''}. Son saat: ${r.due}`, r.url, '']),
      ...(more > 0 ? [`${more} kayıt daha: ${origin}/bildirimler`, ''] : []),
      'Resmî yazı ve bildirimler, geldiği andan itibaren 24 saat içinde sonuçlandırılır.',
      'Bu ileti, bildirimleri sonuçlandırabilen yöneticilere gönderilir.',
      '',
    ].join('\r\n'),
  };
};

const TEMPLATES: Record<string, Renderer> = {
  // 0065 (ADM-14): yönetim paneli kayıt doğrulama, kayıtlı adres bildirimi, şifre yenileme ve şifre değişti bildirimi.
  'admin_register_verify@1': adminRegisterVerify,
  'admin_register_exists@1': adminRegisterExists,
  'admin_password_reset@1': adminPasswordReset,
  'admin_password_changed@1': adminPasswordChanged,
  // ADM-04: haftalık tazelik özeti (işlem iletisi).
  'admin_freshness_digest@1': adminFreshnessDigest,
  // ADM-06: resmî yazı ve belge sorunu uyarısı (işlem iletisi).
  'admin_report_alert@1': adminReportAlert,
  // ACC-05: hesap silme planlandı (güvenlik iletisi).
  'account_deletion_scheduled@1': accountDeletionScheduled,
  // G-69: site şifresi değişikliği (güvenlik iletisi).
  'password_changed@1': passwordChanged,
  // NOT-02: bildirim e-postaları (işlem iletisi; pazarlama değil).
  'trip_notice@1': tripNotice,
  'daily_digest@1': dailyDigest,
  // G-107: işletme başvurusu ve tesis erişimi (işlem iletisi).
  'business_notice@1': businessNotice,
  'login_code@1': codeEmail(
    'Giriş kodun',
    'Giriş kodun',
    'Bu isteği sen yapmadıysan bu e-postayı yok say; hesabında değişiklik yapılmadı.',
    '/giris',
  ),
  // D2-01: giriş kodu + tek kullanımlık giriş bağlantısı.
  'login_code@2': loginCodeWithLink,
  // 0056 (D4-04): bekleme listesi pazarlama izni için onay bağlantısı.
  'waitlist_marketing_confirm@1': waitlistMarketingConfirm,
  // 0079 (ADM-09): bekleme listesinden davet; tek kullanımlık kod.
  'waitlist_invite@1': waitlistInvite,
  // ACC-04: plana misafir olarak katılan kişi hesap açıyor ya da hesabına giriyor.
  'guest_upgrade_code@1': codeEmail(
    'Hesap kodun',
    'Hesap açma ve giriş kodun',
    'Bu isteği sen yapmadıysan bu e-postayı yok say; hesap açılmadı ve plan üyeliğin değişmedi.',
    '/giris',
  ),
  // GRP-03 AC4: misafir başka cihazdan plana dönüyor.
  'guest_rejoin_code@1': codeEmail(
    'Plana dönüş kodun',
    'Plana dönüş kodun',
    'Bu isteği sen yapmadıysan bu e-postayı yok say; kod girilmedikçe kimse plana senin adınla giremez.',
    '/giris',
  ),
  // GRP-14 (PRD §6.5): misafir iki kaydını e-posta doğrulamasıyla birleştiriyor.
  'guest_merge_code@1': codeEmail(
    'Kayıt birleştirme kodun',
    'Kayıt birleştirme kodun',
    'Bu isteği sen yapmadıysan bu e-postayı yok say; kod girilmedikçe kayıtların birleştirilmez.',
    '/giris',
  ),
  // ACC-02: hesaba Apple ya da Google ile giriş ekleniyor (bağlama yalnız bu kodla).
  'link_identity_code@1': codeEmail(
    'Hesap bağlama kodun',
    'Hesap bağlama kodun',
    'Bu isteği sen yapmadıysan bu e-postayı yok say; kod girilmedikçe hesabına başka bir giriş yöntemi eklenmez.',
    '/giris',
  ),
};

export function hasTemplate(code: string, version: string): boolean {
  return `${code}@${version}` in TEMPLATES;
}

export function renderEmail(
  code: string,
  version: string,
  payload: Record<string, unknown>,
  secret: Record<string, unknown>,
  ctx: RenderContext,
): RenderedEmail {
  const render = TEMPLATES[`${code}@${version}`];
  if (!render) throw new Error('template_unknown');
  return render(payload, secret, ctx);
}

// E-posta şablonları (ACC-01 AC1, AC5; MAIL-01). Bağlantılar sabit APP_PUBLIC_ORIGIN'den üretilir; istekteki
// Host kullanılmaz. Şablon sürümü satırda saklanır: metin değişince eski satırlar eski sürümle gönderilir.
export interface RenderedEmail {
  subject: string;
  text: string;
}

export interface RenderContext {
  appPublicOrigin: string;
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

const TEMPLATES: Record<string, Renderer> = {
  'login_code@1': codeEmail(
    'Giriş kodunuz',
    'Giriş kodunuz',
    'Bu isteği siz yapmadıysanız bu e-postayı yok sayın; hesabınızda değişiklik yapılmadı.',
    '/giris',
  ),
  // ACC-04: plana misafir olarak katılan kişi hesap açıyor ya da hesabına giriyor.
  'guest_upgrade_code@1': codeEmail(
    'Hesap kodunuz',
    'Hesap açma ve giriş kodunuz',
    'Bu isteği siz yapmadıysanız bu e-postayı yok sayın; hesap açılmadı ve plan üyeliğiniz değişmedi.',
    '/giris',
  ),
  // GRP-03 AC4: misafir başka cihazdan plana dönüyor.
  'guest_rejoin_code@1': codeEmail(
    'Plana dönüş kodunuz',
    'Plana dönüş kodunuz',
    'Bu isteği siz yapmadıysanız bu e-postayı yok sayın; kod girilmedikçe kimse plana sizin adınızla giremez.',
    '/giris',
  ),
  // GRP-14 (PRD §6.5): misafir iki kaydını e-posta doğrulamasıyla birleştiriyor.
  'guest_merge_code@1': codeEmail(
    'Kayıt birleştirme kodunuz',
    'Kayıt birleştirme kodunuz',
    'Bu isteği siz yapmadıysanız bu e-postayı yok sayın; kod girilmedikçe kayıtlarınız birleştirilmez.',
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

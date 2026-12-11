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

const TEMPLATES: Record<string, Renderer> = {
  'login_code@1': (payload, secret, ctx) => {
    const code = secret.code;
    const minutes = payload.validMinutes;
    if (typeof code !== 'string' || !/^[0-9]{6}$/.test(code) || typeof minutes !== 'number') throw new Error('template_data_invalid');
    return {
      subject: 'Giriş kodunuz',
      text: [
        `Giriş kodunuz: ${code}`,
        '',
        `Kod ${minutes} dakika geçerlidir ve yalnız bir kez kullanılabilir.`,
        'Bu isteği siz yapmadıysanız bu e-postayı yok sayın; hesabınızda değişiklik yapılmadı.',
        '',
        `Giriş sayfası: ${ctx.appPublicOrigin}/giris`,
        '',
      ].join('\r\n'),
    };
  },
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

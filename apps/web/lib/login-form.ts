// Giriş formunun saf kuralları (ACC-01, G-69): hata hangi alana ait, adım değişince odak nereye gider, koddan sonra ne olur.
// Hata adımla birlikte tek durumda tutulur (LoginView): adım değişince önceki adımın hatası ekranda kalamaz.

export type Step = 'loading' | 'password' | 'email' | 'code' | 'newPassword' | 'signedIn';
/** Kod ne için istendi: kodla giriş, kayıt ya da unutulan şifreyi yenileme. Sunucuda üçü de aynı koddur (AUT-03). */
export type Intent = 'code' | 'signup' | 'reset';
export type LoginField = 'email' | 'password' | 'code' | 'beta' | 'newPassword';
export type Problem = { code?: string; errors?: { pointer: string; detail: string }[] };
export type LoginView = { step: Step; error: Problem | null };

export const PASSWORD_MIN = 15;
export const PASSWORD_MAX = 128;

/** Yeni adım her zaman hatasız başlar. */
export function showStep(step: Step): LoginView {
  return { step, error: null };
}

/** Şifre açıksa klasik form, değilse yalnız e-posta kodu. `gorunum` adresten gelir: `kayit` ya da `sifre`. */
export function firstStep(password: boolean, view: string | null): { step: Step; intent: Intent } {
  if (view === 'kayit') return { step: 'email', intent: 'signup' };
  if (password && view === 'sifre') return { step: 'email', intent: 'reset' };
  return { step: password ? 'password' : 'email', intent: 'code' };
}

/** Kod doğrulandıktan sonra şifre sorulur mu: kayıtta şifresi yoksa, unutulan şifrede her zaman. */
export function asksPassword(intent: Intent, passwordOpen: boolean, methods: readonly string[]): boolean {
  if (!passwordOpen) return false;
  return intent === 'reset' || (intent === 'signup' && !methods.includes('password'));
}

/** Sunucu eksik ve geçersiz davet koduna aynı yanıtı verir; kod yazıldıysa ekranda "geçerli değil" denir. */
const WRONG_INVITE = 'beta-invite-wrong';
export const inviteProblem = (problem: Problem, sent: string | undefined): Problem =>
  problem.code === 'beta-invite-required' && sent !== undefined ? { ...problem, code: WRONG_INVITE } : problem;

/** Adımda görünen alanlar; davet kodu iki adımda da açılabilir. */
const FIELDS: Record<Step, readonly LoginField[]> = {
  loading: [],
  password: ['email', 'password'],
  email: ['email', 'beta'],
  code: ['code', 'beta'],
  newPassword: ['newPassword'],
  signedIn: [],
};
const POINTERS: Record<string, LoginField> = { '/email': 'email', '/password': 'password', '/code': 'code', '/betaInviteCode': 'beta', '/newPassword': 'newPassword' };
const CODES: Record<string, LoginField> = { 'otp-invalid': 'code', 'beta-invite-required': 'beta', [WRONG_INVITE]: 'beta', 'login-invalid': 'password' };

/** Hatanın ait olduğu alan; hiçbirine ait değilse (hız sınırı, bağlantı) null: o zaman alan "hatalı" gösterilmez. */
export function errorField({ step, error }: LoginView): LoginField | null {
  if (error === null) return null;
  const field = POINTERS[error.errors?.[0]?.pointer ?? ''] ?? CODES[error.code ?? ''];
  return field !== undefined && FIELDS[step].includes(field) ? field : null;
}

const FIRST: Record<Step, string | null> = { loading: null, password: 'email', email: 'email', code: 'code', newPassword: 'newPassword', signedIn: 'signed-in' };

/** Görünüm değişince odağın gideceği öğe: hatalı alan, yoksa adımın ilk öğesi. Alansız hatada odak yerinde kalır. */
export function focusTarget(view: LoginView): string | null {
  const field = errorField(view);
  if (field !== null) return field;
  return view.error !== null ? null : FIRST[view.step];
}

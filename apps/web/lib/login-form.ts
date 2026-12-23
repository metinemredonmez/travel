// Kodla giriş formunun saf kuralları (ACC-01): hata hangi alana ait, adım değişince odak nereye gider.
// Hata adımla birlikte tek durumda tutulur (LoginView): adım değişince önceki adımın hatası ekranda kalamaz.

export type Step = 'loading' | 'email' | 'code' | 'signedIn';
export type LoginField = 'email' | 'code' | 'beta';
export type Problem = { code?: string; errors?: { pointer: string; detail: string }[] };
export type LoginView = { step: Step; error: Problem | null };

/** Yeni adım her zaman hatasız başlar. */
export function showStep(step: Step): LoginView {
  return { step, error: null };
}

/** Adımda görünen alanlar; davet kodu iki adımda da açılabilir. */
const FIELDS: Record<Step, readonly LoginField[]> = {
  loading: [],
  email: ['email', 'beta'],
  code: ['code', 'beta'],
  signedIn: [],
};
const POINTERS: Record<string, LoginField> = { '/email': 'email', '/code': 'code', '/betaInviteCode': 'beta' };
const CODES: Record<string, LoginField> = { 'otp-invalid': 'code', 'beta-invite-required': 'beta' };

/** Hatanın ait olduğu alan; hiçbirine ait değilse (hız sınırı, bağlantı) null: o zaman alan "hatalı" gösterilmez. */
export function errorField({ step, error }: LoginView): LoginField | null {
  if (error === null) return null;
  const field = POINTERS[error.errors?.[0]?.pointer ?? ''] ?? CODES[error.code ?? ''];
  return field !== undefined && FIELDS[step].includes(field) ? field : null;
}

/** Görünüm değişince odağın gideceği öğe: hatalı alan, yoksa adımın ilk öğesi. Alansız hatada odak yerinde kalır. */
export function focusTarget(view: LoginView): string | null {
  const field = errorField(view);
  if (field !== null) return field;
  if (view.error !== null) return null;
  return view.step === 'email' ? 'email' : view.step === 'code' ? 'code' : view.step === 'signedIn' ? 'signed-in' : null;
}

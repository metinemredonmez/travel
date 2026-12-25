// SMS taşıyıcısı (worker; ADM-15, ADM-16). `configured` (staging/prod varsayılanı): sağlayıcı ve anahtarları panelden
// girilir, gönderim anında okunur (sms-providers.ts; Netgsm ya da İleti Merkezi). Ayar yoksa, kapalıysa ya da eksikse
// satır `failed` / `provider_missing` olarak kapanır ve iş yeniden denenmez. `none`: gönderim yok. Yerel/CI `file`:
// gönderim yok, SMS_FILE_DIR altına yalnız sahibinin okuyabildiği `<smsOutboxId>.txt` dosyası yazılır (numara ve metin).
// Dosya `wx` ile açılır: aynı ileti ikinci kez gönderilmeye çalışılırsa ikinci dosya oluşmaz. Numara ve metin loglanmaz
// (LOG-02).
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export interface SmsMessage {
  /** SMS satırı kimliği: dosya adı ve sağlayıcıya giden ileti kimliği (idempotency). */
  id: string;
  to: string;
  text: string;
}

export interface SmsTransport {
  /** Gönderim anında hazır mı; değilse satır gönderilmeden `provider_missing` ile kapanır. */
  ready(): Promise<boolean>;
  send(message: SmsMessage): Promise<{ providerMessageId: string | null; duplicate: boolean }>;
}

export const SMS_TRANSPORT = Symbol('SMS_TRANSPORT');

/**
 * Gönderim hatası. `code` satırın `last_error_code` değeri (`netgsm_<kod>`, `iletimerkezi_<kod>`, `network`, `timeout` …);
 * `permanent` ise iş yeniden denenmez (kimlik, başlık, numara, paket, parametre hatası; sağlayıcı yok).
 */
export class SmsTransportError extends Error {
  constructor(
    readonly code: string,
    readonly permanent = false,
  ) {
    super(code);
    this.name = 'SmsTransportError';
  }
}

/** Sağlayıcıya hiç gidilmeyen ya da yalnız alıcının numarasından doğan hata (Netgsm 50–52: numara): sağlayıcının durumu değildir. */
export function isSmsProviderFault(code: string): boolean {
  return code !== 'provider_missing' && code !== 'invalid_message_id' && !code.endsWith('_number_unsupported') && !/^netgsm_5[0-2]$/.test(code);
}

const MESSAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class DisabledSmsTransport implements SmsTransport {
  ready(): Promise<boolean> {
    return Promise.resolve(false);
  }

  send(): Promise<{ providerMessageId: string | null; duplicate: boolean }> {
    return Promise.reject(new SmsTransportError('provider_missing', true));
  }
}

export class FileSmsTransport implements SmsTransport {
  constructor(private readonly dir: string) {}

  ready(): Promise<boolean> {
    return Promise.resolve(true);
  }

  async send(message: SmsMessage): Promise<{ providerMessageId: string | null; duplicate: boolean }> {
    if (!MESSAGE_ID.test(message.id)) throw new SmsTransportError('invalid_message_id');
    const dir = resolve(this.dir);
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await writeFile(join(dir, `${message.id}.txt`), `${message.to}\n${message.text}\n`, { mode: 0o600, flag: 'wx' });
      return { providerMessageId: `file:${message.id}`, duplicate: false };
    } catch (err) {
      if ((err as { code?: string }).code === 'EEXIST') return { providerMessageId: `file:${message.id}`, duplicate: true };
      throw new SmsTransportError(`file_${((err as { code?: string }).code ?? 'error').toLowerCase()}`);
    }
  }
}

/** Panelden deneme SMS'i (0067): sabit metin, gizli yük yok. */
export const SMS_TEST_TEMPLATE = 'admin_provider_test';
export const SMS_TEST_TEXT = 'birezerve deneme mesaji. Bu bir giris kodu degil.';

/**
 * SMS metni (yalnız düz metin, iki şablon). ASCII ve tek parça (Netgsm OTP Türkçe karakter kabul etmez, en çok 155
 * karakter). Kod gizli yükten, süre satırın yükünden; ikisi de biçim denetiminden geçer. Geçersiz veri metne dönüşmez
 * (`template_data_invalid`).
 */
export function renderSms(template: string, version: string, payload: Record<string, unknown>, sealed: Record<string, unknown>): string {
  if (template === SMS_TEST_TEMPLATE && version === '1') return SMS_TEST_TEXT;
  if (template !== 'admin_login_code' || version !== '1') throw new Error('template_unknown');
  const code = sealed.code;
  const minutes = payload.validMinutes;
  if (typeof code !== 'string' || !/^[0-9]{6}$/.test(code) || typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 1 || minutes > 10) {
    throw new Error('template_data_invalid');
  }
  return `birezerve giris kodun: ${code}. ${minutes} dakika gecerli. Kimseyle paylasma.`;
}

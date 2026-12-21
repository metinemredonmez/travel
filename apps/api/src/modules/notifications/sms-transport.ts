// SMS taşıyıcısı (worker; ADM-15). Üretim sağlayıcısı seçilmedi (K9): o zamana kadar `none`; hiçbir şey gönderilmez,
// satır `failed` / `provider_missing` olarak kapanır ve iş yeniden denenmez. Yerel/CI: gönderim yok, SMS_FILE_DIR altına
// yalnız sahibinin okuyabildiği `<smsOutboxId>.txt` dosyası yazılır (numara ve metin). Dosya `wx` ile açılır: aynı ileti
// ikinci kez gönderilmeye çalışılırsa ikinci dosya oluşmaz. Numara ve metin loglanmaz (LOG-02). Dış servis çağrısı yok.
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { WorkerConfig } from '../../platform/config.js';

export interface SmsMessage {
  /** SMS satırı kimliği: dosya adı ve sağlayıcıya giden ileti kimliği (idempotency). */
  id: string;
  to: string;
  text: string;
}

export interface SmsTransport {
  /** Kapalıysa satır gönderilmeden `provider_missing` ile kapanır. */
  readonly enabled: boolean;
  send(message: SmsMessage): Promise<{ providerMessageId: string | null; duplicate: boolean }>;
}

export const SMS_TRANSPORT = Symbol('SMS_TRANSPORT');

export class SmsTransportError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'SmsTransportError';
  }
}

const MESSAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class DisabledSmsTransport implements SmsTransport {
  readonly enabled = false;

  send(): Promise<{ providerMessageId: string | null; duplicate: boolean }> {
    return Promise.reject(new SmsTransportError('provider_missing'));
  }
}

export class FileSmsTransport implements SmsTransport {
  readonly enabled = true;

  constructor(private readonly dir: string) {}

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

export function smsTransport(config: WorkerConfig['sms']): SmsTransport {
  return config.transport === 'file' ? new FileSmsTransport(config.dir) : new DisabledSmsTransport();
}

/**
 * SMS metni (yalnız düz metin, tek şablon). Kod gizli yükten, süre satırın yükünden; ikisi de biçim denetiminden geçer.
 * Geçersiz veri metne dönüşmez (`template_data_invalid`).
 */
export function renderSms(template: string, version: string, payload: Record<string, unknown>, sealed: Record<string, unknown>): string {
  if (template !== 'admin_login_code' || version !== '1') throw new Error('template_unknown');
  const code = sealed.code;
  const minutes = payload.validMinutes;
  if (typeof code !== 'string' || !/^[0-9]{6}$/.test(code) || typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 1 || minutes > 10) {
    throw new Error('template_data_invalid');
  }
  return `birezerve giriş kodun: ${code}. ${minutes} dakika geçerli. Kimseyle paylaşma.`;
}

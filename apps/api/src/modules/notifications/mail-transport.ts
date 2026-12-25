// E-posta taşıyıcısı (worker). Yerel/CI: gönderim yok, MAIL_FILE_DIR altına yalnız sahibinin okuyabildiği
// `<emailOutboxId>.eml` dosyası yazılır. Dosya adı satır kimliğidir ve `wx` ile açılır: aynı satır ikinci kez
// gönderilmeye çalışılırsa ikinci dosya oluşmaz. Üretimde iletiler kendi posta sunucumuzdan çıkar
// (sahip kararı 20.12.2026, Karar 26): sendmail-mail-transport.ts (aktarıcının komutu) ya da
// smtp-mail-transport.ts (yerel döngüde SMTP); ileti metni mail-message.ts.
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { MailConfig } from '../../platform/config.js';

export interface OutgoingEmail {
  /** emailOutboxId: sağlayıcı idempotency anahtarı ve Message-ID. */
  id: string;
  to: string;
  subject: string;
  text: string;
  /** Pazarlama iletisi (0058): RFC 8058 tek tıkla ret adresi; `List-Unsubscribe` ve `List-Unsubscribe-Post` yazılır. */
  listUnsubscribe?: string;
}

export interface MailTransport {
  send(mail: OutgoingEmail): Promise<{ providerMessageId: string; duplicate: boolean }>;
}

export const MAIL_TRANSPORT = Symbol('MAIL_TRANSPORT');

export class MailTransportError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'MailTransportError';
  }
}

/**
 * İletinin ya da alıcının hatası (biçim, olmayan adres): posta sunucusunun durumu değildir. sendmail çıkış kodları sysexits.h: 65 veri, 67 kullanıcı
 * yok, 68 sunucu adı yok.
 */
export function isMessageFault(code: string): boolean {
  return code === 'header_injection' || code === 'address_unsupported' || /^smtp_rcpt_5\d\d$/.test(code) || /^sendmail_exit_(65|67|68)$/.test(code);
}

const HEADER_SAFE = /^[^\r\n]*$/;

export class FileMailTransport implements MailTransport {
  private readonly config: Extract<MailConfig, { transport: 'file' }>;

  constructor(config: MailConfig) {
    if (config.transport !== 'file') throw new Error('FileMailTransport yalnız MAIL_TRANSPORT=file ile kurulur');
    this.config = config;
  }

  async send(mail: OutgoingEmail): Promise<{ providerMessageId: string; duplicate: boolean }> {
    // Başlık enjeksiyonu (INP): adres ve konu satır sonu içeremez.
    if (!HEADER_SAFE.test(mail.to) || !HEADER_SAFE.test(mail.subject) || !HEADER_SAFE.test(this.config.from)) {
      throw new MailTransportError('header_injection');
    }
    if (mail.listUnsubscribe !== undefined && !/^https?:\/\/[^\s<>]+$/.test(mail.listUnsubscribe)) {
      throw new MailTransportError('header_injection');
    }
    // Üretim sağlayıcısı DKIM imzasına bu iki başlığı da katmalı (RFC 8058 §3).
    const unsubscribe =
      mail.listUnsubscribe === undefined
        ? []
        : [`List-Unsubscribe: <${mail.listUnsubscribe}>`, 'List-Unsubscribe-Post: List-Unsubscribe=One-Click'];
    const message = [
      `From: ${this.config.from}`,
      `To: ${mail.to}`,
      `Subject: =?UTF-8?B?${Buffer.from(mail.subject, 'utf8').toString('base64')}?=`,
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: <${mail.id}@travel.invalid>`,
      ...unsubscribe,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      '',
      mail.text,
    ].join('\r\n');
    const dir = resolve(this.config.dir);
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await writeFile(join(dir, `${mail.id}.eml`), message, { mode: 0o600, flag: 'wx' });
      return { providerMessageId: `file-${mail.id}`, duplicate: false };
    } catch (err) {
      if ((err as { code?: string }).code === 'EEXIST') return { providerMessageId: `file-${mail.id}`, duplicate: true };
      throw new MailTransportError(`file_${((err as { code?: string }).code ?? 'error').toLowerCase()}`);
    }
  }
}

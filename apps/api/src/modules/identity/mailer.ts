// Giriş kodu e-postası (ACC-01 AC1, AC5; MAIL-01). Bağlantılar sabit `APP_PUBLIC_ORIGIN`'den üretilir;
// istekteki Host başlığı kullanılmaz. Kod hiçbir log satırına yazılmaz (LOG-02).
//
// Yerel/CI: e-posta gönderilmez, `MAIL_FILE_DIR` altına yalnız sahibinin okuyabildiği .eml dosyası yazılır.
// Üretim sağlayıcısı seçilmedi; seçilene kadar staging/prod yapılandırması başlamaz (config.ts).
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ApiConfig } from '../../platform/config.js';
import { maskEmail } from '../../platform/redaction.js';
import { API_CONFIG } from '../../platform/tokens.js';
import { uuidv7 } from '../../platform/uuidv7.js';

@Injectable()
export class OtpMailer {
  private readonly logger = new Logger('Mail');

  constructor(@Inject(API_CONFIG) private readonly config: ApiConfig) {}

  async sendLoginCode(to: string, code: string, validMinutes: number): Promise<void> {
    const id = uuidv7();
    const text = [
      `Giriş kodunuz: ${code}`,
      '',
      `Kod ${validMinutes} dakika geçerlidir ve yalnız bir kez kullanılabilir.`,
      'Bu isteği siz yapmadıysanız bu e-postayı yok sayın; hesabınızda değişiklik yapılmadı.',
      '',
      `Giriş sayfası: ${this.config.appPublicOrigin}/giris`,
      '',
    ].join('\r\n');
    const message = [
      `From: ${this.config.mail.from}`,
      `To: ${to}`,
      'Subject: =?UTF-8?B?' + Buffer.from('Giriş kodunuz').toString('base64') + '?=',
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: <${id}@travel.invalid>`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      '',
      text,
    ].join('\r\n');
    const dir = resolve(this.config.mail.dir);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(join(dir, `${id}.eml`), message, { mode: 0o600, flag: 'wx' });
    this.logger.log({ event: 'mail.login_code.written', to: maskEmail(to), messageId: id });
  }
}

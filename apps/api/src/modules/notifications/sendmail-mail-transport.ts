// sendmail taşıyıcısı (worker; NOT-02, G-100). Sahip kararı (20.12.2026, Karar 26): iletiler kendi posta sunucumuzdan
// çıkar. İleti aynı makinedeki aktarıcının `sendmail` komutuna standart girdiden verilir; ağ bağlantısı, parola ya da
// aktarıcı ayarında değişiklik gerekmez. Kuyruk, yeniden deneme, alıcı sunucuya TLS ve DKIM imzası aktarıcının işidir.
//
// Komut kabuk olmadan, sabit argümanlarla çalışır; alıcı `--` sonrasında verilir, seçenek olarak yorumlanamaz (INP).
// Teslim güvencesi en az bir kezdir: komut iletiyi kuyruğa aldıktan sonra süreç ölürse satır yeniden gönderilir; iki
// kopya aynı `Message-ID`'yi taşır. Hata kodu `sendmail_exit_<çıkış kodu>` (ör. 75: geçici hata), `sendmail_timeout`,
// `sendmail_signal`, `sendmail_missing` ya da `sendmail_spawn`'dır; hepsi `failed` yazılır ve kuyruk yeniden dener.
// Komutun hata çıktısı adres içerebileceği için log'a ve veritabanına yazılmaz (LOG-02).
// sast-ignore: ts-child-process ileti aktarıcının sendmail komutuna verilir: kabuk yok, sabit argümanlar, boş ortam, süre sınırı (Karar 28)
import { type ChildProcess, spawn } from 'node:child_process';
import type { MailConfig } from '../../platform/config.js';
import { buildMailMessage, envelopeRecipient } from './mail-message.js';
import { type MailTransport, MailTransportError, type OutgoingEmail } from './mail-transport.js';

type SendmailConfig = Extract<MailConfig, { transport: 'sendmail' }>;

export class SendmailMailTransport implements MailTransport {
  constructor(
    private readonly config: SendmailConfig,
    private readonly timeoutMs = 30_000,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async send(mail: OutgoingEmail): Promise<{ providerMessageId: string; duplicate: boolean }> {
    const to = envelopeRecipient(mail.to);
    // sendmail yerel satır sonu (LF) bekler; kablodaki CRLF'yi aktarıcı üretir.
    const message = `${buildMailMessage(this.config, mail, to, this.now()).replace(/\r\n/g, '\n')}\n`;
    await new Promise<void>((resolve, reject) => {
      let child: ChildProcess;
      try {
        // -i: tek başına nokta girdiyi bitirmez. -f: zarf göndericisi. Ortam boş: komut ayarını kendi dosyasından okur.
        child = spawn(this.config.path, ['-i', '-f', this.config.fromAddress, '--', to], { stdio: ['pipe', 'ignore', 'ignore'], env: {} });
      } catch {
        reject(new MailTransportError('sendmail_spawn'));
        return;
      }
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, this.timeoutMs);
      child.on('error', (err: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        reject(new MailTransportError(err.code === 'ENOENT' || err.code === 'EACCES' ? 'sendmail_missing' : 'sendmail_spawn'));
      });
      child.on('close', (code, signal) => {
        clearTimeout(timer);
        if (timedOut) reject(new MailTransportError('sendmail_timeout'));
        else if (signal !== null) reject(new MailTransportError('sendmail_signal'));
        else if (code === 0) resolve();
        else reject(new MailTransportError(`sendmail_exit_${code ?? 'unknown'}`));
      });
      // Komut girdiyi okumadan çıkarsa yazma hatası (EPIPE) süreci düşürmesin; sonuç çıkış kodundan okunur.
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(message);
    });
    return { providerMessageId: `sendmail-${mail.id}`, duplicate: false };
  }
}

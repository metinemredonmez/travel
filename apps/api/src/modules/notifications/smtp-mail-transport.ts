// SMTP taşıyıcısı (worker; NOT-02, G-100). İletiyi aynı makinedeki aktarıcıya (yerel döngü) düz SMTP ile verir;
// kuyruk, yeniden deneme, alıcı sunucuya TLS ve DKIM imzası aktarıcının işidir. Taşıyıcıda TLS ve kimlik doğrulama
// olmadığı için yapılandırma uzak sunucuyu reddeder (config.ts, NET-01). Aktarıcı yerel döngüden kimlik doğrulamasız
// gönderimi kabul etmelidir; etmiyorsa alıcı aşamasında reddeder (`smtp_rcpt_554`) ve ileti çıkmaz.
//
// Teslim güvencesi en az bir kezdir: aktarıcı iletiyi kabul ettikten sonra süreç ölürse satır yeniden gönderilir.
// İki kopya aynı `Message-ID`'yi taşır (emailOutboxId); giriş kodunda ikinci kopya aynı kodu içerir.
// Hata kodu `smtp_<aşama>_<yanıt kodu>` biçimindedir: 4xx geçici, 5xx kalıcı rettir; ikisi de `failed` yazılır ve
// kuyruk yeniden dener (email-send.handler). Alıcı sunucudan sonradan dönen iletiler (bounce) burada görülmez.
import { connect, type Socket } from 'node:net';
import type { MailConfig } from '../../platform/config.js';
import { buildMailMessage, envelopeRecipient } from './mail-message.js';
import { type MailTransport, MailTransportError, type OutgoingEmail } from './mail-transport.js';

type SmtpConfig = Extract<MailConfig, { transport: 'smtp' }>;

/** Yanıt arabelleği sınırı: bozuk ya da kötü niyetli sunucu belleği dolduramaz. */
const MAX_REPLY_BYTES = 16 * 1024;
const MAX_REPLY_LINES = 64;

interface Reply {
  code: number;
  lines: string[];
}

/** Tek bağlantıda sıralı SMTP konuşması: her komuttan sonra tam (çok satırlı olabilen) yanıt beklenir. */
class SmtpDialog {
  private buffer = '';
  private pending: string[] = [];
  private readonly replies: Reply[] = [];
  private failure: MailTransportError | null = null;
  private wake: (() => void) | null = null;
  private readonly deadline: NodeJS.Timeout;

  constructor(
    private readonly socket: Socket,
    idleMs: number,
    totalMs: number,
  ) {
    socket.setEncoding('latin1');
    socket.setTimeout(idleMs);
    socket.on('data', (chunk: string) => this.onData(chunk));
    socket.on('timeout', () => this.fail('smtp_timeout'));
    socket.on('error', (err: NodeJS.ErrnoException) => this.fail(err.code === 'ECONNREFUSED' ? 'smtp_unreachable' : 'smtp_io'));
    socket.on('close', () => this.fail('smtp_closed'));
    this.deadline = setTimeout(() => this.fail('smtp_timeout'), totalMs);
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    for (let nl = this.buffer.indexOf('\n'); nl >= 0; nl = this.buffer.indexOf('\n')) {
      const line = this.buffer.slice(0, nl).replace(/\r$/, '');
      this.buffer = this.buffer.slice(nl + 1);
      const m = /^(\d{3})([ -])(.*)$/.exec(line) ?? /^(\d{3})()()$/.exec(line);
      if (m === null || this.pending.length >= MAX_REPLY_LINES) return this.fail('smtp_protocol');
      this.pending.push(m[3]!);
      if (m[2] !== '-') {
        this.replies.push({ code: Number(m[1]), lines: this.pending });
        this.pending = [];
        this.wake?.();
      }
    }
    if (this.buffer.length > MAX_REPLY_BYTES) this.fail('smtp_protocol');
  }

  private fail(code: string): void {
    this.failure ??= new MailTransportError(code);
    this.socket.destroy();
    this.wake?.();
  }

  async read(): Promise<Reply> {
    for (;;) {
      const reply = this.replies.shift();
      if (reply !== undefined) return reply;
      if (this.failure !== null) throw this.failure;
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
      this.wake = null;
    }
  }

  async command(stage: string, line: string | null, expected: number[]): Promise<Reply> {
    if (line !== null) this.socket.write(line);
    const reply = await this.read();
    if (!expected.includes(reply.code)) throw new MailTransportError(`smtp_${stage}_${reply.code}`);
    return reply;
  }

  /** Bağlantıyı kapatır; `QUIT` yanıtı beklenmez. */
  close(): void {
    clearTimeout(this.deadline);
    this.socket.removeAllListeners('close');
    this.socket.on('error', () => undefined);
    if (!this.socket.destroyed) this.socket.end('QUIT\r\n');
    // Karşı uç kapatmazsa bağlantı açık kalmasın.
    setTimeout(() => this.socket.destroy(), 2000).unref();
  }
}

export interface SmtpTimeouts {
  /** Tek yanıt için en uzun bekleme (ms). */
  idleMs: number;
  /** Bütün konuşma için üst sınır (ms). */
  totalMs: number;
}

export class SmtpMailTransport implements MailTransport {
  constructor(
    private readonly config: SmtpConfig,
    private readonly timeouts: SmtpTimeouts = { idleMs: 20_000, totalMs: 60_000 },
    private readonly now: () => Date = () => new Date(),
  ) {}

  async send(mail: OutgoingEmail): Promise<{ providerMessageId: string; duplicate: boolean }> {
    // Zarf adresi SMTP komutuna yazılır: boşluk, satır sonu ya da köşeli ayraç taşıyan adres bağlantı açılmadan reddedilir.
    const to = envelopeRecipient(mail.to);
    const message = buildMailMessage(this.config, mail, to, this.now());
    const domain = this.config.fromAddress.slice(this.config.fromAddress.lastIndexOf('@') + 1);

    const dialog = new SmtpDialog(connect({ host: this.config.host, port: this.config.port }), this.timeouts.idleMs, this.timeouts.totalMs);
    try {
      await dialog.command('greeting', null, [220]);
      await dialog.command('ehlo', `EHLO ${domain}\r\n`, [250]);
      await dialog.command('mail', `MAIL FROM:<${this.config.fromAddress}>\r\n`, [250]);
      await dialog.command('rcpt', `RCPT TO:<${to}>\r\n`, [250, 251]);
      await dialog.command('data', 'DATA\r\n', [354]);
      // Nokta doldurma (RFC 5321 §4.5.2): gövde bunu zaten üretmez; başlıklar için ikinci savunma.
      const accepted = await dialog.command('accept', `${message.replace(/^\./gm, '..')}\r\n.\r\n`, [250]);
      const queueId = /queued as ([A-Za-z0-9]{1,40})/.exec(accepted.lines.join(' '))?.[1];
      return { providerMessageId: queueId === undefined ? `smtp-${mail.id}` : `smtp-${queueId}`, duplicate: false };
    } finally {
      dialog.close();
    }
  }
}

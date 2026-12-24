// Yükleme ve indirme bileti (ADM-03; FIL-01, FIL-04, TOK-02). Bilet sunucuda saklanmaz: son kullanma anı ve bağlandığı
// alanların HMAC'idir. Doğrularken alanlar istekten değil veritabanı satırından ve oturumdan okunur; başka medyaya, başka
// kişiye, başka türe ya da başka dosyaya taşınamaz. Oturumun yerine geçmez: iki uç da geçerli panel oturumu ister.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const UPLOAD_TICKET_SECONDS = 300;
export const DOWNLOAD_TICKET_SECONDS = 60;

export interface UploadScope {
  mediaId: string;
  adminId: string;
  contentType: string;
  sizeBytes: number;
  /** Küçük harf onaltılık. */
  sha256: string;
}

export interface DownloadScope {
  mediaId: string;
  adminId: string;
}

export interface IssuedTicket {
  ticket: string;
  expiresAt: Date;
}

const FORMAT = /^v1\.(\d{10})\.([A-Za-z0-9_-]{43})$/;

/** Anahtar ADMIN_PEPPER'dan etiketle türetilir (yeni ortam değişkeni yok; imleç anahtarıyla aynı yöntem, KEY-01). */
export function mediaTicketKey(pepper: string): Buffer {
  return createHmac('sha256', pepper).update('travel/media-ticket/v1').digest();
}

export class MediaTickets {
  constructor(private readonly key: Buffer) {}

  upload(scope: UploadScope, now: Date = new Date()): IssuedTicket {
    return this.issue(uploadFields(scope), UPLOAD_TICKET_SECONDS, now);
  }

  verifyUpload(ticket: string, scope: UploadScope, now: Date = new Date()): boolean {
    return this.verify(ticket, uploadFields(scope), now);
  }

  download(scope: DownloadScope, now: Date = new Date()): IssuedTicket {
    return this.issue(downloadFields(scope), DOWNLOAD_TICKET_SECONDS, now);
  }

  verifyDownload(ticket: string, scope: DownloadScope, now: Date = new Date()): boolean {
    return this.verify(ticket, downloadFields(scope), now);
  }

  private issue(fields: readonly string[], ttlSeconds: number, now: Date): IssuedTicket {
    const expires = Math.floor(now.getTime() / 1000) + ttlSeconds;
    return { ticket: `v1.${expires}.${this.mac(fields, expires).toString('base64url')}`, expiresAt: new Date(expires * 1000) };
  }

  private verify(ticket: string, fields: readonly string[], now: Date): boolean {
    const m = FORMAT.exec(ticket);
    if (m === null) return false;
    const expires = Number(m[1]);
    const given = Buffer.from(m[2] ?? '', 'base64url');
    const expected = this.mac(fields, expires);
    // Önce imza, sonra süre: süre alanı ancak imza tutarsa bizim yazdığımız değerdir.
    return given.length === expected.length && timingSafeEqual(given, expected) && now.getTime() < expires * 1000;
  }

  private mac(fields: readonly string[], expires: number): Buffer {
    return createHmac('sha256', this.key).update(JSON.stringify([...fields, expires])).digest();
  }
}

function uploadFields(s: UploadScope): string[] {
  return ['upload', s.mediaId, s.adminId, s.contentType, String(s.sizeBytes), s.sha256];
}

function downloadFields(s: DownloadScope): string[] {
  return ['download', s.mediaId, s.adminId];
}

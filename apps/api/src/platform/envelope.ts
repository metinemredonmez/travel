// Uygulama düzeyi zarf şifreleme (41 §13.1; KEY-01). Satır başına rastgele DEK, AES-256-GCM.
// DEK, sırdan HKDF-SHA256 ile türetilen KEK ile sarılır. KMS seçilene kadar KEK sır yöneticisindeki
// değerden türetilir; arayüz KMS'e geçişte değişmez (wrap/unwrap yalnız bu dosyada).
//
// İlişkili veri (AAD) çağıranın verdiği bağlamdır (ör. `notifications.email_outbox|<id>`): şifreli metin
// başka satıra kopyalanırsa açılmaz. Biçim: iv (12 bayt) | etiket (16 bayt) | şifreli metin.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const IV = 12;
const TAG = 16;

export interface Sealed {
  ciphertext: Buffer;
  wrappedDek: Buffer;
  keyVersion: number;
}

export class EnvelopeKey {
  private readonly kek: Buffer;

  /** `purpose` aynı sırdan farklı amaçlar için ayrı KEK türetir (ör. `email_outbox.secret`). */
  constructor(
    secret: string,
    purpose: string,
    readonly version: number,
  ) {
    this.kek = Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), `travel:kek:${purpose}:v${version}`, 32));
  }

  seal(plaintext: Buffer, aad: string): Sealed {
    const dek = randomBytes(32);
    try {
      return {
        ciphertext: encrypt(dek, plaintext, aad),
        wrappedDek: encrypt(this.kek, dek, `dek|${aad}`),
        keyVersion: this.version,
      };
    } finally {
      dek.fill(0);
    }
  }

  /** Sürüm uyuşmazsa ya da veri/bağlam değiştirilmişse hata fırlatır. */
  open(sealed: Sealed, aad: string): Buffer {
    if (sealed.keyVersion !== this.version) throw new EnvelopeError('key_version_mismatch');
    const dek = decrypt(this.kek, sealed.wrappedDek, `dek|${aad}`);
    try {
      return decrypt(dek, sealed.ciphertext, aad);
    } finally {
      dek.fill(0);
    }
  }
}

export class EnvelopeError extends Error {
  constructor(readonly code: 'key_version_mismatch' | 'invalid_ciphertext') {
    super(code);
    this.name = 'EnvelopeError';
  }
}

function encrypt(key: Buffer, plaintext: Buffer, aad: string): Buffer {
  const iv = randomBytes(IV);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

function decrypt(key: Buffer, data: Buffer, aad: string): Buffer {
  if (data.length < IV + TAG) throw new EnvelopeError('invalid_ciphertext');
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, IV));
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(data.subarray(IV, IV + TAG));
    return Buffer.concat([decipher.update(data.subarray(IV + TAG)), decipher.final()]);
  } catch {
    throw new EnvelopeError('invalid_ciphertext');
  }
}

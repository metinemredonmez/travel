// Karar sayfası paylaşım görselinin imzalı adresi (GRP-12; getTripOgImage, AZ-04, KEY-02).
// - Görsel kimliksiz önizleyicilere açık olduğundan plan kimliği tek başına yetmez: `sig`, plan kimliği ve geçerli
//   karar kimliği ("-" = karar yok) üzerinde HMAC-SHA256 (16 bayt, base64url). Anahtar redirectKey'den HKDF ile
//   ayrı amaçla türetilir; davet görseli imzasından ve yönlendirme token'ından bağımsızdır.
// - Karar değişince (kilit, yeniden açma) eski adres 404 olur; plan adı değişikliği adresi değiştirmez (görsel
//   önbellek süresi kısa: `public, max-age=300`).
// - Adres yalnız plan üyelerine dönen Trip yanıtında (`ogImageUrl`) yer alır; karar sayfası HTML'i onu gömer.
import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ApiConfig } from '../../platform/config.js';
import { API_CONFIG } from '../../platform/tokens.js';

const SIG_BYTES = 16;
const PURPOSE = 'travel:og-trip:v1';

export class TripOgSigner {
  private readonly key: Buffer;

  constructor(redirectKey: string) {
    this.key = Buffer.from(hkdfSync('sha256', redirectKey, Buffer.alloc(0), PURPOSE, 32));
  }

  sign(tripId: string, decisionId: string | null): string {
    return this.mac(tripId, decisionId).toString('base64url');
  }

  verify(tripId: string, decisionId: string | null, sig: string): boolean {
    const given = Buffer.from(sig, 'base64url');
    if (given.length !== SIG_BYTES || given.toString('base64url') !== sig) return false;
    return timingSafeEqual(given, this.mac(tripId, decisionId));
  }

  private mac(tripId: string, decisionId: string | null): Buffer {
    return createHmac('sha256', this.key)
      .update(`trip\0${tripId}\0${decisionId ?? '-'}`)
      .digest()
      .subarray(0, SIG_BYTES);
  }
}

@Injectable()
export class TripShareLinks {
  readonly signer: TripOgSigner;

  constructor(@Inject(API_CONFIG) private readonly config: ApiConfig) {
    this.signer = new TripOgSigner(config.redirectKey);
  }

  tripImageUrl(tripId: string, decisionId: string | null): string {
    return `${this.config.appPublicOrigin}/og/trips/${tripId}.png?sig=${this.signer.sign(tripId, decisionId)}`;
  }
}

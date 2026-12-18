// Karar sayfası paylaşım görselinin imzalı adresi (GRP-12; getTripOgImage, AZ-04, KEY-01).
// - Görsel kimliksiz önizleyicilere açık olduğundan plan kimliği tek başına yetmez: `sig` (16 bayt, base64url) plan
//   kimliğine ve geçerli karar kimliğine bağlıdır. İmza veritabanında üretilir ve denetlenir (denetim D-02; 0031):
//   yalnız plan üyesi üretebilir (`trips.trip_card_sig`, aktör bağlamı), görsel ucu `trips.trip_share_card` ile
//   doğrular. Anahtar uygulama rollerine kapalı tablodadır.
// - Karar değişince (kilit, yeniden açma) eski adres 404 olur; plan adı değişikliği adresi değiştirmez (görsel
//   her kullanımda origin'e doğrulatılır: `public, no-cache` ve ETag; denetim D4-06).
// - Adres yalnız plan üyelerine dönen Trip yanıtında (`ogImageUrl`) yer alır; karar sayfası HTML'i onu gömer.
import { Inject, Injectable } from '@nestjs/common';
import type { ApiConfig } from '../../platform/config.js';
import { API_CONFIG } from '../../platform/tokens.js';

@Injectable()
export class TripShareLinks {
  constructor(@Inject(API_CONFIG) private readonly config: ApiConfig) {}

  /** `sig`: aynı transaction'da aktör bağlamıyla `trips.trip_card_sig(plan)`. */
  tripImageUrl(tripId: string, sig: string): string {
    return `${this.config.appPublicOrigin}/og/trips/${tripId}.png?sig=${sig}`;
  }
}

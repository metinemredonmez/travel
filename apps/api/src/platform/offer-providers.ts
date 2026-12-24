// Ürün sağlayıcıları (ADM-18; 0077): api-admin anahtarı zarflar, worker açar. İki süreç aynı amaç ve AAD'yi kullanır.
export const OFFER_PROVIDERS = ['viator'] as const;
export type OfferProviderCode = (typeof OFFER_PROVIDERS)[number];
export const OFFER_ENVIRONMENTS = ['sandbox', 'production'] as const;
export type OfferEnvironment = (typeof OFFER_ENVIRONMENTS)[number];

/** `INTEGRATION_SECRET_KEK`'ten türetilen anahtarın amacı: giriş sağlayıcısı sırlarının anahtarından ayrıdır (KEY-01). */
export const OFFER_PROVIDER_SECRET_PURPOSE = 'outbound.provider';

/** AAD: zarf başka sağlayıcının satırına ya da eski bir anahtarın üstüne kopyalanırsa açılmaz. */
export const offerProviderAad = (code: string, secretId: string): string => `outbound.provider|${code}|${secretId}`;

/** Viator'ın "campaign" alanı: satış bildiriminde geri gelir ve satışın hangi tesisten geldiğini söyler (0077). */
export const placeCampaign = (placeId: string): string => placeId.replaceAll('-', '');

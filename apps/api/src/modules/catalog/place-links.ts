// Tesis sayfasının dış bağlantı kapısı (PLC-03). catalog `outbound`'a bağlanamaz (40 §4.4: yön outbound → catalog);
// bu yüzden ihtiyacını burada arayüz olarak tanımlar, `outbound` modülü sağlar (bileşim kökünde, tek sağlayıcı).
import type { Schemas } from '@travel/contract';

export interface PlaceLinks {
  /** İletişim kanalı kimliği → `/r/{token}` (WhatsApp, web sitesi, Instagram). Bağlantısı olmayan kanal yok. */
  channelRedirects: ReadonlyMap<string, string>;
  /** Kanala bağlı olmayan doğrudan ve affiliate bağlantılar. */
  links: Schemas['OutboundLinkPublic'][];
}

export interface PlaceLinkProvider {
  /** Tesis sayfası yüzeyi (`place_page`) için imzalı yönlendirme bağlantıları. */
  forPlacePage(placeId: string): Promise<PlaceLinks>;
}

export const PLACE_LINK_PROVIDER = Symbol('PLACE_LINK_PROVIDER');

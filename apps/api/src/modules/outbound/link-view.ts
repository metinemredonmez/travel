// İç dosya: yayın görünümü satırlarından tesis sayfası bağlantılarına ve yönlendirme hedefine saf eşleme.
import type { Schemas } from '@travel/contract';
import type { PlaceLinks } from '../catalog/index.js';
import { checkTarget, withTracking } from '../../platform/outbound-target.js';
import type { Prefill } from './redirect-token.js';
import { whatsappTarget } from './target-policy.js';

export interface LinkRow {
  id: string;
  contact_channel_id: string | null;
  kind: string;
  label: string | null;
  url: string;
  allowed_domain: string;
  template_kind: string;
  disclosure: string | null;
  partner_name: string | null;
  place_name: string;
  /** Partnerin takip parametresi; doğrudan bağlantıda ve kanalda null. */
  tracking_query: string | null;
}

/**
 * Kanala bağlı bağlantılar kanalın `redirectUrl`'ine gider; diğerleri `outboundLinks` listesine. Doğrudan
 * bağlantılar önce, affiliate sonra (OUT-01 AC1: affiliate kendi kartımızdan ayrı ve ifşa metniyle).
 */
export function toPlaceLinks(rows: LinkRow[], redirectPath: (linkId: string) => string): PlaceLinks {
  const channelRedirects = new Map<string, string>();
  const links: Schemas['OutboundLinkPublic'][] = [];
  const sorted = [...rows].sort(
    (a, b) =>
      Number(a.kind === 'affiliate') - Number(b.kind === 'affiliate') ||
      (a.label ?? '').localeCompare(b.label ?? '', 'tr') ||
      a.id.localeCompare(b.id),
  );
  for (const row of sorted) {
    if (row.contact_channel_id !== null) {
      channelRedirects.set(row.contact_channel_id, redirectPath(row.id));
      continue;
    }
    // Görünüm ve tablo kısıtı kanal dışı bağlantıda etiketi, affiliate'te ifşa metnini zorunlu tutar.
    if (row.label === null || (row.kind === 'affiliate' && row.disclosure === null)) continue;
    links.push({
      id: row.id,
      kind: row.kind as Schemas['OutboundLinkPublic']['kind'],
      partner: row.kind === 'affiliate' ? row.partner_name : null,
      label: row.label,
      redirectUrl: redirectPath(row.id),
      disclosure: row.kind === 'affiliate' ? row.disclosure : null,
    });
  }
  return { channelRedirects, links };
}

const CHANNEL_ORDER: Record<string, number> = { WhatsApp: 0, 'Web sitesi': 1, Instagram: 2 };

function channelLabel(row: LinkRow): string {
  if (row.template_kind === 'whatsapp_prefill' || row.allowed_domain === 'wa.me') return 'WhatsApp';
  if (row.allowed_domain === 'instagram.com') return 'Instagram';
  return 'Web sitesi';
}

/**
 * Plan bağlantıları: kanal bağlantıları etiketleriyle (WhatsApp, Web sitesi, Instagram), sonra etiketli
 * doğrudan bağlantılar, en sonda affiliate. Hazır mesaj yalnız WhatsApp şablonlu bağlantıya eklenir. Her bağlantı
 * ait olduğu tesisi taşır: istemci bağlantıyı plandaki bileşenle eşler (PLC-05 AC1).
 */
export function toPlanLinks(
  rows: LinkRow[],
  placeId: string,
  redirectPath: (linkId: string, withPrefill: boolean) => string,
): Schemas['OutboundLinkPublic'][] {
  const channels: Schemas['OutboundLinkPublic'][] = [];
  const direct: Schemas['OutboundLinkPublic'][] = [];
  const affiliate: Schemas['OutboundLinkPublic'][] = [];
  const sorted = [...rows].sort((a, b) => (a.label ?? '').localeCompare(b.label ?? '', 'tr') || a.id.localeCompare(b.id));
  for (const row of sorted) {
    const redirectUrl = redirectPath(row.id, row.template_kind === 'whatsapp_prefill');
    if (row.contact_channel_id !== null) {
      channels.push({ id: row.id, kind: 'direct', partner: null, label: channelLabel(row), redirectUrl, disclosure: null, placeId });
      continue;
    }
    if (row.label === null) continue;
    if (row.kind === 'affiliate') {
      if (row.disclosure === null) continue;
      affiliate.push({ id: row.id, kind: 'affiliate', partner: row.partner_name, label: row.label, redirectUrl, disclosure: row.disclosure, placeId });
    } else {
      direct.push({ id: row.id, kind: 'direct', partner: null, label: row.label, redirectUrl, disclosure: null, placeId });
    }
  }
  channels.sort((a, b) => (CHANNEL_ORDER[a.label] ?? 9) - (CHANNEL_ORDER[b.label] ?? 9) || a.id.localeCompare(b.id));
  return [...channels, ...direct, ...affiliate];
}

export type ResolvedTarget = { ok: true; location: string } | { ok: false; reason: string };

/**
 * Yönlendirme hedefi: kayıttaki URL izinli alan adına karşı yeniden denetlenir (EXT-01). Hazır mesajlı WhatsApp
 * bağlantısına yalnız sabit şablondan kurulan `text` eklenir; diğer bağlantılarda token'daki bilgi yok sayılır. Affiliate
 * bağlantısına partnerin takip parametresi eklenir (0075).
 */
export function resolveTarget(row: LinkRow, prefill: Prefill): ResolvedTarget {
  const checked = checkTarget(row.url, row.allowed_domain);
  if (!checked.ok) return checked;
  if (row.template_kind !== 'whatsapp_prefill') return { ok: true, location: withTracking(checked.url, row.tracking_query).href };
  const target = whatsappTarget(checked.url, row.place_name, prefill);
  return target === null ? { ok: false, reason: 'whatsapp-format' } : { ok: true, location: target.href };
}

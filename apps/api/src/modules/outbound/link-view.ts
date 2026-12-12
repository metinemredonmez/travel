// İç dosya: yayın görünümü satırlarından tesis sayfası bağlantılarına ve yönlendirme hedefine saf eşleme.
import type { Schemas } from '@travel/contract';
import type { PlaceLinks } from '../catalog/index.js';
import type { Prefill } from './redirect-token.js';
import { checkTarget, whatsappTarget } from './target-policy.js';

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

export type ResolvedTarget = { ok: true; location: string } | { ok: false; reason: string };

/**
 * Yönlendirme hedefi: kayıttaki URL izinli alan adına karşı yeniden denetlenir (EXT-01). Hazır mesajlı WhatsApp
 * bağlantısına yalnız sabit şablondan kurulan `text` eklenir; diğer bağlantılarda token'daki bilgi yok sayılır.
 */
export function resolveTarget(row: LinkRow, prefill: Prefill): ResolvedTarget {
  const checked = checkTarget(row.url, row.allowed_domain);
  if (!checked.ok) return checked;
  if (row.template_kind !== 'whatsapp_prefill') return { ok: true, location: checked.url.href };
  const target = whatsappTarget(checked.url, row.place_name, prefill);
  return target === null ? { ok: false, reason: 'whatsapp-format' } : { ok: true, location: target.href };
}

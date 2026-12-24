// A-13 Dış bağlantılar (ADM-05): saf kurallar. Kişi alan adını, takip kodunu ya da bütün bağlantıyı yapıştırabilir; burada
// sunucunun beklediği biçime çevrilir. Karar her zaman sunucudadır (EXT-01). lib/outbound.test.ts denetler.
import type { OutboundLink } from './api';

const DOMAIN = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;
const TRACKING = /^[A-Za-z0-9_.~-]{1,60}=[A-Za-z0-9_.~%-]{1,120}(&[A-Za-z0-9_.~-]{1,60}=[A-Za-z0-9_.~%-]{1,120}){0,9}$/;

/** `https://www.Viator.com/tr` → `viator.com`; okunamayan metin `null`. */
export function domainValue(raw: string): string | null {
  const text = raw.trim();
  if (text === '' || /\s/.test(text)) return null;
  const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(url)) return null;
  const host = new URL(url).hostname.replace(/\.$/, '').replace(/^www\./, '');
  return host.length <= 253 && DOMAIN.test(host) ? host : null;
}

/** Her satırda (ya da virgülle) bir alan adı. `bad`: okunamayan ilk parça. */
export function domainList(raw: string): { domains: string[]; bad: string | null } {
  const parts = raw.split(/[\s,;]+/).filter((x) => x !== '');
  const domains: string[] = [];
  for (const part of parts) {
    const d = domainValue(part);
    if (d === null) return { domains, bad: part };
    if (!domains.includes(d)) domains.push(d);
  }
  return { domains, bad: null };
}

/** `?pid=1&mcid=2`, `pid=1&mcid=2` ya da takip kodlu tam bağlantı → `pid=1&mcid=2`; boşsa '', okunamazsa `null`. */
export function trackingValue(raw: string): string | null {
  const text = raw.trim();
  if (text === '') return '';
  const query = (/^https?:\/\//i.test(text) ? (URL.canParse(text) ? new URL(text).search : '') : text).replace(/^[?&]+/, '').replace(/&+$/, '');
  return query.length <= 300 && TRACKING.test(query) ? query : null;
}

/** Hedefin sunucusu; yazılan adres okunamıyorsa `null`. */
export function targetHost(raw: string): string | null {
  const text = raw.trim();
  if (!/^https:\/\//i.test(text) || !URL.canParse(text)) return null;
  const u = new URL(text);
  return u.username === '' && u.password === '' && u.port === '' ? u.hostname : null;
}

const covers = (domain: string, host: string): boolean => host === domain || host.endsWith(`.${domain}`);

export type UrlProblem = 'required' | 'https' | 'channel';
/** Gönderilmeden görünen adres hatası. Alan adının izinli olup olmadığını sunucu söyler: buradaki liste eskimiş olabilir. */
export function urlProblem(raw: string): UrlProblem | null {
  if (raw.trim() === '') return 'required';
  const host = targetHost(raw);
  if (host === null) return 'https';
  return covers('wa.me', host) || covers('instagram.com', host) ? 'channel' : null;
}

/** Sitede bağlantının yanında duran açıklama; site Türkçe olduğu için arayüz diline bakmaz. */
export const defaultDisclosure = (name: string): string => `Partner: ${name.trim()} · Bu bağlantıdan komisyon alabiliriz`;

export type LinkState = OutboundLink['state'];
export const LINK_STATES: readonly LinkState[] = ['live', 'disabled', 'domain_revoked', 'domain_not_approved', 'partner_paused', 'partner_domain', 'place_hidden', 'source_hidden', 'product_inactive'];
/** Kapalı, yayında olmayan tesis ve satışta olmayan ürün beklenen durumdur; ötekiler elle düzeltilmesi gereken engeldir. */
export function linkTone(state: LinkState): 'pos' | 'neutral' | 'warn' | 'neg' {
  if (state === 'live') return 'pos';
  if (state === 'disabled' || state === 'place_hidden' || state === 'source_hidden' || state === 'product_inactive') return 'neutral';
  return state === 'domain_revoked' ? 'neg' : 'warn';
}

export const OUTBOUND_TABS = ['baglantilar', 'partnerler', 'alan-adlari'] as const;
export type OutboundTab = (typeof OUTBOUND_TABS)[number];

// Tesis alanlarının ortak girdi kuralları (ADM-01, G-107; INP-01, EXT-01, PRS-01): panelin taslağı ve işletmenin önerisi aynı
// temizlikten geçer. Saf fonksiyonlar; hata listesine yazar, atmaz.
import { normalizeEmail } from './email-address.js';
import { normalizePhone } from './phone.js';
import type { FieldError } from './problem.js';
import { normalizeText } from './text.js';

export type ChannelType = 'whatsapp' | 'phone' | 'website' | 'instagram' | 'email';
export interface PetPolicy {
  allowed: boolean | null;
  maxCount: number | null;
  maxWeightKg: number | null;
  feeKurus: number | null;
  feeBasis: 'per_pet_night' | 'per_pet_stay' | 'per_stay' | null;
  notes: string | null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isoDate(raw: string, pointer: string, errors: FieldError[]): string {
  const at = DATE.test(raw) ? new Date(`${raw}T00:00:00Z`) : null;
  if (at === null || Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== raw || raw < '2020-01-01' || raw > '2100-01-01') {
    errors.push({ pointer, code: 'format', detail: 'Geçerli bir gün olmalıdır (YYYY-AA-GG).' });
  }
  return raw;
}

export function plainText(raw: string | null | undefined, pointer: string, label: string, min: number, max: number, multiline: boolean, errors: FieldError[]): string | null {
  const r = normalizeText(raw, { pointer, label, min, max, multiline });
  if (r.ok) return r.value;
  errors.push(r.error);
  return null;
}

export function sortedTags(raw: readonly string[] | undefined): string[] {
  return [...new Set(raw ?? [])].sort();
}

export function petPolicy(raw: Partial<PetPolicy> | null | undefined, errors: FieldError[]): PetPolicy | null {
  if (raw === undefined || raw === null) return null;
  const p: PetPolicy = {
    allowed: raw.allowed ?? null,
    maxCount: raw.maxCount ?? null,
    maxWeightKg: raw.maxWeightKg ?? null,
    feeKurus: raw.feeKurus ?? null,
    feeBasis: raw.feeBasis ?? null,
    notes: plainText(raw.notes, '/petPolicy/notes', 'Evcil hayvan notu', 0, 280, false, errors),
  };
  if ((p.feeKurus === null) !== (p.feeBasis === null)) {
    errors.push({ pointer: '/petPolicy/feeBasis', code: 'invariant', detail: 'Ücret ve ücretin birimi birlikte verilmelidir.' });
  }
  if (p.feeKurus !== null && p.feeKurus > 10_000_000) {
    errors.push({ pointer: '/petPolicy/feeKurus', code: 'max', detail: 'Ücret en fazla 100.000 TL olabilir.' });
  }
  if (p.allowed === false && (p.maxCount !== null || p.maxWeightKg !== null || p.feeKurus !== null)) {
    errors.push({ pointer: '/petPolicy/allowed', code: 'invariant', detail: 'Evcil hayvan kabul edilmiyorsa sayı, kilo ve ücret boş olmalıdır.' });
  }
  return Object.values(p).every((v) => v === null) ? null : p;
}

const HANDLE = /^[A-Za-z0-9._]{1,30}$/;
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/** İletişim değeri tek biçime (EXT-01, PRS-01): E.164, `https://` adres, Instagram hesap adı, küçük harf e-posta. */
export function channelValue(type: ChannelType, raw: string, pointer: string, errors: FieldError[]): string {
  const bad = (detail: string): string => {
    errors.push({ pointer, code: 'format', detail });
    return raw;
  };
  const value = raw.normalize('NFKC').trim();
  switch (type) {
    case 'phone':
    case 'whatsapp': {
      // Yalnız Türkiye numarası kabul edildiği için yurt içi yazım (0264 …, 264 …) kesin olarak +90'a çevrilir.
      const digits = value.replace(/[\s\-.()]/g, '');
      const e164 = normalizePhone(/^0?[1-9][0-9]{9}$/.test(digits) ? `+90${digits.slice(-10)}` : digits);
      return e164 !== undefined && /^\+90[0-9]{10}$/.test(e164) ? e164 : bad('Telefon +90 ile başlayan 10 haneli numara olmalıdır.');
    }
    case 'email':
      return normalizeEmail(value) ?? bad('Geçerli bir e-posta adresi olmalıdır.');
    case 'instagram': {
      const m = /^(?:https:\/\/(?:www\.)?instagram\.com\/)?@?([^/?#]+)\/?(?:[?#].*)?$/i.exec(value);
      const handle = m?.[1] ?? '';
      return HANDLE.test(handle) ? handle.toLowerCase() : bad('Instagram hesap adı ya da hesabın adresi olmalıdır.');
    }
    case 'website': {
      const detail = 'Yalnız https:// ile başlayan, kullanıcı bilgisi ve port içermeyen adres.';
      if (/[\s\\]/.test(value) || !URL.canParse(value)) return bad(detail);
      const u = new URL(value);
      const declared = /^https:\/\/([^/?#]+)/i.exec(value)?.[1]?.toLowerCase();
      if (u.protocol !== 'https:' || u.username !== '' || u.password !== '' || u.port !== '' || !HOST.test(u.hostname)) return bad(detail);
      // Ayrıştırıcının gördüğü alan adı yazılanla aynı olmalı (ayrıştırıcı farkı); IDN punycode yazılır.
      if (declared !== u.hostname || u.href.length > 300) return bad(detail);
      return u.href;
    }
  }
}

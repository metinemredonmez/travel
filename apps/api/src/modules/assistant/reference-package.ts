// İmzalı AI referans paketi (AI-S; 42 §2; 40 §3.2; OPS-04, ARC-04). worker üretir, ai salt okur.
// - Zarf: {"format":"travel-ai-reference/1","payload":"<base64 JSON>","signature":"<base64 Ed25519>"}. İmza ham
//   payload baytları üzerindedir; ai doğrulamadan önce JSON'u ayrıştırmaz (dil bağımsız, kanonik JSON gerekmez).
// - Sürüm içerikten türetilir (SHA-256'nın ilk 16 hanesi): veri değişmezse sürüm aynı kalır, dosya yeniden yazılmaz.
//   İçeriğin şeması 2: tatil takvimi eklendi (RAD-13). ai 1 ve 2'yi okur; yeni ai, yeni worker'dan önce yayınlanır.
//   `generatedAt` ai'nin geri düşürme denetimi içindir (eski paket yüklenmez).
// - Kişisel veri yok: etiket sözlüğü, ilçe ve il adları, yayındaki bölgeler, resmî tatiller, maskeleme sözlükleri (42 §2 tablo).
import { createHash, createPublicKey, type KeyObject, sign, verify } from 'node:crypto';
import { MASKING_DICTIONARIES } from './masking-dictionaries.js';

export const REFERENCE_FORMAT = 'travel-ai-reference/1';
export const REFERENCE_FILE = 'reference.json';

export interface ReferenceSources {
  tagVocabularyVersion: number;
  tags: { code: string; group: string; labelTr: string }[];
  districts: { id: string; province: string; district: string }[];
  regions: { id: string; slug: string; name: string }[];
  holidays: { id: string; name: string; kind: 'national' | 'religious' | 'administrative'; startDate: string; endDate: string }[];
}

export interface ReferencePayload {
  payload: Buffer;
  version: string;
}

export function buildPayload(sources: ReferenceSources, generatedAt: Date): ReferencePayload {
  const content = {
    tagVocabularyVersion: sources.tagVocabularyVersion,
    tags: [...sources.tags].sort((a, b) => a.code.localeCompare(b.code, 'en')),
    districts: [...sources.districts].sort((a, b) => a.id.localeCompare(b.id, 'en')),
    regions: [...sources.regions].sort((a, b) => a.slug.localeCompare(b.slug, 'en')),
    holidays: [...sources.holidays].sort((a, b) => a.startDate.localeCompare(b.startDate, 'en') || a.id.localeCompare(b.id, 'en')),
    masking: MASKING_DICTIONARIES,
  };
  const version = createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 16);
  const payload = Buffer.from(JSON.stringify({ schema: 2, version, generatedAt: generatedAt.toISOString(), ...content }), 'utf8');
  return { payload, version };
}

export function seal(payload: Buffer, signingKey: KeyObject): string {
  const signature = sign(null, payload, signingKey);
  return JSON.stringify({ format: REFERENCE_FORMAT, payload: payload.toString('base64'), signature: signature.toString('base64') });
}

/**
 * Mevcut dosyanın sürümü (yalnız yeniden yazma kararı için; asıl doğrulama ai'de). Okunamazsa ya da imza bugünkü anahtarla
 * atılmamışsa null: anahtar değişince içerik aynı olsa da paket yeniden imzalanır (KEY-01).
 */
export function versionOf(envelope: string, signingKey: KeyObject): string | null {
  try {
    const parsed = JSON.parse(envelope) as { format?: unknown; payload?: unknown; signature?: unknown };
    if (parsed.format !== REFERENCE_FORMAT || typeof parsed.payload !== 'string' || typeof parsed.signature !== 'string') return null;
    const payload = Buffer.from(parsed.payload, 'base64');
    if (!verify(null, payload, createPublicKey(signingKey), Buffer.from(parsed.signature, 'base64'))) return null;
    const inner = JSON.parse(payload.toString('utf8')) as { version?: unknown };
    return typeof inner.version === 'string' ? inner.version : null;
  } catch {
    return null;
  }
}

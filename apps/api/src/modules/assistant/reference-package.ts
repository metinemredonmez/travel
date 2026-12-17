// İmzalı AI referans paketi (AI-S; 42 §2; 40 §3.2; OPS-04, ARC-04). worker üretir, ai salt okur.
// - Zarf: {"format":"travel-ai-reference/1","payload":"<base64 JSON>","signature":"<base64 Ed25519>"}. İmza ham
//   payload baytları üzerindedir; ai doğrulamadan önce JSON'u ayrıştırmaz (dil bağımsız, kanonik JSON gerekmez).
// - Sürüm içerikten türetilir (SHA-256'nın ilk 16 hanesi): veri değişmezse sürüm aynı kalır, dosya yeniden yazılmaz.
//   `generatedAt` ai'nin geri düşürme denetimi içindir (eski paket yüklenmez).
// - Kişisel veri yok: etiket sözlüğü, ilçe ve il adları, yayındaki bölgeler, maskeleme sözlükleri (42 §2 tablo).
import { createHash, type KeyObject, sign } from 'node:crypto';
import { MASKING_DICTIONARIES } from './masking-dictionaries.js';

export const REFERENCE_FORMAT = 'travel-ai-reference/1';
export const REFERENCE_FILE = 'reference.json';

export interface ReferenceSources {
  tagVocabularyVersion: number;
  tags: { code: string; group: string; labelTr: string }[];
  districts: { id: string; province: string; district: string }[];
  regions: { id: string; slug: string; name: string }[];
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
    masking: MASKING_DICTIONARIES,
  };
  const version = createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 16);
  const payload = Buffer.from(JSON.stringify({ schema: 1, version, generatedAt: generatedAt.toISOString(), ...content }), 'utf8');
  return { payload, version };
}

export function seal(payload: Buffer, signingKey: KeyObject): string {
  const signature = sign(null, payload, signingKey);
  return JSON.stringify({ format: REFERENCE_FORMAT, payload: payload.toString('base64'), signature: signature.toString('base64') });
}

/** Mevcut dosyanın sürümü (yalnız yeniden yazma kararı için; doğrulama ai'de). Okunamazsa null. */
export function versionOf(envelope: string): string | null {
  try {
    const parsed = JSON.parse(envelope) as { format?: unknown; payload?: unknown };
    if (parsed.format !== REFERENCE_FORMAT || typeof parsed.payload !== 'string') return null;
    const inner = JSON.parse(Buffer.from(parsed.payload, 'base64').toString('utf8')) as { version?: unknown };
    return typeof inner.version === 'string' ? inner.version : null;
  } catch {
    return null;
  }
}

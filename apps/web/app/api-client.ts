// İnce, elle yazılmış istek katmanı; tipler docs/43-openapi.yaml'dan üretilir (43-api §2).
import 'server-only';
import type { TagDictionary } from '@travel/contract';

const API_INTERNAL_URL = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:8080';

export async function fetchTagDictionary(): Promise<TagDictionary> {
  const res = await fetch(`${API_INTERNAL_URL}/v1/tags`, { next: { revalidate: 300 } });
  if (!res.ok) throw new Error(`Etiket sözlüğü alınamadı (HTTP ${res.status})`);
  return (await res.json()) as TagDictionary;
}

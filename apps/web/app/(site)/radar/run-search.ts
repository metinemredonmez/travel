'use client';
// Aramayı yapar, gönderilen sorguyu sekmede saklar ve sonuç sayfasının adresini verir. Form, gevşetme önerisi ve
// kayıtlı arama aynı yolu kullanır.
import { api, type Result } from '../../../lib/api';
import { queryStorageKey, type RadarQuery, readSent, type SentQuery } from '../../../lib/radar';

export async function runSearch(query: RadarQuery, originLabel: string): Promise<Result<string>> {
  const r = await api.search(query);
  if (!r.ok) return r;
  try {
    sessionStorage.setItem(queryStorageKey(r.data.id), JSON.stringify({ query, originLabel } satisfies SentQuery));
  } catch {
    // Depolama kapalı: sonuç açılır, yalnız "düzenle" çıkış noktasını hatırlamaz.
  }
  return { ok: true, status: r.status, data: `/radar/${r.data.id}` };
}

export function sentQuery(searchId: string): SentQuery | null {
  try {
    return readSent(sessionStorage.getItem(queryStorageKey(searchId)));
  } catch {
    return null;
  }
}

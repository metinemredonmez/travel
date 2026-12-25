// İmleçli listelerin ortak kuralları (D8-01, D8-03). İstek ve ekran yok: sayfaları okuyan işlevler dışarıdan verilir.
import type { Page } from './api';

/** Baştan başlayıp `want()` kadar sayfa okur; imleç bitince durur. `want` her sayfadan sonra yeniden sorulur. */
export async function readPages<T>(fetch: (cursor?: string) => Promise<Page<T>>, want: () => number): Promise<{ items: T[]; next: string | null; pages: number }> {
  const items: T[] = [];
  let next: string | null = null;
  let pages = 0;
  do {
    const page: Page<T> = await fetch(next ?? undefined);
    items.push(...page.items);
    next = page.page.nextCursor;
    pages += 1;
  } while (next !== null && pages < want());
  return { items, next, pages };
}

/** Seçim kutusu için bütün kayıtlar. Üst sınır yalnız sonsuz döngüye karşıdır (100'lük sayfayla 5.000 kayıt). */
export const readAll = async <T>(fetch: (cursor?: string) => Promise<Page<T>>): Promise<T[]> => (await readPages(fetch, () => 50)).items;

export interface OpenRecord<T> {
  record: T | null;
  /** Kayıt açıkken listeden düştü: elde kalan sürüm eskidir, gönderilmez. */
  gone: boolean;
}

/**
 * Adresteki kaydın kendisi. Liste yenilenince güncel satır gelir; satır artık listede yoksa açık form kapanmaz, son
 * görülen kayıt `gone` ile kalır (D8-01). Değişen bir şey yoksa aynı nesne döner.
 */
export function keepOpen<T>(kept: OpenRecord<T>, rows: readonly T[] | null, id: string | undefined, idOf: (x: T) => string): OpenRecord<T> {
  const mine = id !== undefined && kept.record !== null && idOf(kept.record) === id ? kept : null;
  if (id === undefined) return kept.record === null ? kept : { record: null, gone: false };
  if (rows === null && mine !== null) return mine;
  const found = rows?.find((x) => idOf(x) === id) ?? null;
  if (found !== null) return mine?.record === found && !mine.gone ? mine : { record: found, gone: false };
  if (mine !== null) return mine.gone ? mine : { record: mine.record, gone: true };
  return kept.record === null ? kept : { record: null, gone: false };
}

/** Seçili kayıt listede yoksa (liste okunamadı ya da eksik) kendi adıyla eklenir: seçim boş görünmez. */
export function withCurrent(options: readonly { id: string; label: string }[], id: string | null, label: string | null): { id: string; label: string }[] {
  return id === null || id === '' || options.some((x) => x.id === id) ? [...options] : [{ id, label: label ?? id }, ...options];
}

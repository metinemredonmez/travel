'use client';
// İmleçli liste (sunucu sayfalar): ilk sayfa, "daha eskileri getir" ve sessiz yenileme. Yalnız son isteğin yanıtı
// ekrana yazılır (süzgeç hızla değişirse eski yanıt yenisini ezmez). İmleç sorguya bağlıdır: süzgeç değişince baştan.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Page } from './api';
import { keepOpen, type OpenRecord, readPages } from './pages';

export interface Pages<T> {
  rows: T[] | null;
  hasMore: boolean;
  failed: boolean;
  busy: boolean;
  /** `silent`: ekrandaki satırlar yanıt gelene kadar kalır, açılmış bütün sayfalar yeniden okunur. `auto`: zamanlayıcıdan (lib/use-refresh.ts). */
  reload: (silent?: boolean, auto?: boolean) => Promise<void>;
  more: () => Promise<void>;
}

/** `fetcher` süzgece göre `useCallback` ile verilir; `null` ise istek atılmaz (sekme kapalı). */
export function usePages<T>(fetcher: ((cursor?: string, auto?: boolean) => Promise<Page<T>>) | null, handle: (err: unknown) => void): Pages<T> {
  const [rows, setRows] = useState<T[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  /** Ekranda duran sayfa sayısı. */
  const loaded = useRef(1);

  const reload = useCallback(
    async (silent = false, auto = false) => {
      if (fetcher === null) return;
      const mine = ++seq.current;
      if (!silent) {
        setRows(null);
        loaded.current = 1;
      }
      setFailed(false);
      try {
        const all = await readPages((cursor) => fetcher(cursor, auto), () => (mine === seq.current ? loaded.current : 0));
        if (mine !== seq.current) return;
        loaded.current = all.pages;
        setRows(all.items);
        setNext(all.next);
      } catch (err) {
        if (mine !== seq.current) return;
        handle(err);
        setFailed(true);
      }
    },
    [fetcher, handle],
  );

  useEffect(() => {
    void reload();
    return () => {
      seq.current += 1;
    };
  }, [reload]);

  const more = useCallback(async () => {
    if (fetcher === null || next === null) return;
    const mine = seq.current;
    setBusy(true);
    try {
      const page = await fetcher(next);
      if (mine !== seq.current) return;
      loaded.current += 1;
      setRows((r) => [...(r ?? []), ...page.items]);
      setNext(page.page.nextCursor);
    } catch (err) {
      if (mine !== seq.current) return;
      handle(err);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }, [fetcher, next, handle]);

  return { rows, hasMore: next !== null, failed, busy, reload, more };
}

/** Çekmecede açık kayıt; formun ömrü listedeki satıra bağlı değildir (D8-01). */
export function useOpenRecord<T extends { id: string }>(rows: readonly T[] | null, id: string | undefined): OpenRecord<T> {
  const [kept, setKept] = useState<OpenRecord<T>>({ record: null, gone: false });
  const next = keepOpen(kept, rows, id, (x) => x.id);
  if (next !== kept) setKept(next);
  return next;
}

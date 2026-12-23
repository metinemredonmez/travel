'use client';
// İmleçli liste (sunucu sayfalar): ilk sayfa, "daha eskileri getir" ve sessiz yenileme. Yalnız son isteğin yanıtı
// ekrana yazılır (süzgeç hızla değişirse eski yanıt yenisini ezmez). İmleç sorguya bağlıdır: süzgeç değişince baştan.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Page } from './api';

export interface Pages<T> {
  rows: T[] | null;
  hasMore: boolean;
  failed: boolean;
  busy: boolean;
  /** `silent`: ekrandaki satırlar yanıt gelene kadar kalır. `auto`: zamanlayıcıdan (lib/use-refresh.ts). */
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

  const reload = useCallback(
    async (silent = false, auto = false) => {
      if (fetcher === null) return;
      const mine = ++seq.current;
      if (!silent) setRows(null);
      setFailed(false);
      try {
        const page = await fetcher(undefined, auto);
        if (mine !== seq.current) return;
        setRows(page.items);
        setNext(page.page.nextCursor);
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

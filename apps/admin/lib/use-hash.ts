'use client';
// Sekme ve açık kayıt adreste durur (`/sistem#kuyruklar/email-send`): yenileme, geri tuşu ve başka ekrandan bağlantı
// aynı yere gelir. Yalnız sabit kodlar ve kayıt kimliği yazılır; adres, numara gibi kişisel veri adrese girmez.
// Üçüncü değer adresin okunduğunu söyler: ayrıntı adresiyle açılan sayfa önce listeyi göstermez.
import { useCallback, useEffect, useState } from 'react';
import { leave } from './leave';

export function useHash(): readonly [readonly string[], (...parts: string[]) => void, boolean] {
  const [parts, setParts] = useState<readonly string[]>([]);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    /** Açık olan adres; `null`: daha okunmadı. */
    let open: string | null = null;
    const read = () => {
      const hash = window.location.hash;
      const next = hash.slice(1).split('/').filter(Boolean);
      const apply = () => {
        open = hash;
        setParts(next);
      };
      // Aynı kaydın sekmeleri arasında form durur; başka kayda ya da listeye geçişte kaydedilmemiş bilgi varsa sorulur.
      if (open === null || (open.slice(1).split('/')[0] ?? '') === (next[0] ?? '')) {
        apply();
        return;
      }
      let gone = false;
      leave(() => {
        gone = true;
        if (window.location.hash === hash) apply();
        else window.location.hash = hash;
      });
      if (!gone) window.history.pushState(null, '', open === '' ? window.location.pathname : open);
    };
    read();
    setReady(true);
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  const go = useCallback((...next: string[]) => {
    window.location.hash = next.filter(Boolean).join('/');
  }, []);
  return [parts, go, ready];
}

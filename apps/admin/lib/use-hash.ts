'use client';
// Sekme ve açık kayıt adreste durur (`/sistem#kuyruklar/email-send`): yenileme, geri tuşu ve başka ekrandan bağlantı
// aynı yere gelir. Yalnız sabit kodlar ve kayıt kimliği yazılır; adres, numara gibi kişisel veri adrese girmez.
// Üçüncü değer adresin okunduğunu söyler: ayrıntı adresiyle açılan sayfa önce listeyi göstermez.
import { useCallback, useEffect, useState } from 'react';

export function useHash(): readonly [readonly string[], (...parts: string[]) => void, boolean] {
  const [parts, setParts] = useState<readonly string[]>([]);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const read = () => setParts(window.location.hash.slice(1).split('/').filter(Boolean));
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

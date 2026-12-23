'use client';
// Kendiliğinden yenilenen ekran. İlk yükleme ve `tick` (Yenile düğmesi) kişinin isteğidir; zamanlayıcıdan gelen istek
// `auto` ile gider ve sunucu oturumun boşta kalma süresini uzatmaz: başında kimse olmayan panel 30 dakikada kapanır
// (SES-03). Sekme arka plandayken istek atılmaz. Panelde istek atan her zamanlayıcı buradan geçer.
import { useEffect } from 'react';

export function useAutoRefresh(load: (auto: boolean) => Promise<void>, ms: number, on = true, tick = 0): void {
  useEffect(() => {
    if (on) void load(false);
  }, [load, on, tick]);
  usePolling(load, ms, on);
}

export function usePolling(load: (auto: boolean) => Promise<void>, ms: number, on: boolean): void {
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load(true);
    }, ms);
    return () => clearInterval(timer);
  }, [load, ms, on]);
}

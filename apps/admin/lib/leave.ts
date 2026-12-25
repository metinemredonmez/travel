// Kaydedilmemiş bilgi varken ekrandan çıkış sorulur (D7-02). Soruyu açık form koyar; menü, bildirim, bağlantı ve
// adres değişikliği buradan geçer. Tarayıcının kendi kapatma ve yenileme sorusu components/catalog/leave-guard.tsx'te.
type Go = () => void;

/** Aynı anda birden çok form bekçi koyabilir; soruyu en son koyan sorar. */
let guards: ((go: Go) => void)[] = [];

/** Çıkışta `ask` çağrılır; dönen işlev bekçiyi kaldırır. */
export function setLeaveGuard(ask: (go: Go) => void): () => void {
  guards = [...guards, ask];
  return () => {
    guards = guards.filter((x) => x !== ask);
  };
}

/** Bekçi yoksa hemen gider, varsa kişiye sorulur. */
export function leave(go: Go): void {
  const ask = guards.at(-1);
  if (ask === undefined) go();
  else ask(go);
}

/** Kişi çıkmayı seçti ya da form kaydedildi: sıradaki geçiş sorulmaz. */
export function allowLeave(): void {
  guards = [];
}

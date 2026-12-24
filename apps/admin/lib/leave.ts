// Kaydedilmemiş bilgi varken ekrandan çıkış sorulur (D7-02). Soruyu açık form koyar; menü, bildirim, bağlantı ve
// adres değişikliği buradan geçer. Tarayıcının kendi kapatma ve yenileme sorusu components/catalog/leave-guard.tsx'te.
type Go = () => void;

let guard: ((go: Go) => void) | null = null;

/** Çıkışta `ask` çağrılır; dönen işlev bekçiyi kaldırır. */
export function setLeaveGuard(ask: (go: Go) => void): () => void {
  guard = ask;
  return () => {
    if (guard === ask) guard = null;
  };
}

/** Bekçi yoksa hemen gider, varsa kişiye sorulur. */
export function leave(go: Go): void {
  if (guard === null) go();
  else guard(go);
}

/** Kişi çıkmayı seçti ya da form kaydedildi: sıradaki geçiş sorulmaz. */
export function allowLeave(): void {
  guard = null;
}

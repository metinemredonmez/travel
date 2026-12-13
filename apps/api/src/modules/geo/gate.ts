// İç dosya: rotalama önündeki eşzamanlılık kapısı (40 §10.2 "Eşzamanlılık"; ARC-05, RES-01).
// Süreç başına en çok `max` matris çağrısı; fazlası sınırlı bir kuyrukta en çok `waitMs` bekler. Kuyruk doluysa ya
// da bekleme süresi dolarsa çağıran hemen yaklaşık süreye düşer (motor aşırı yükte isteği büyütmez).
export class ConcurrencyGate {
  private active = 0;

  private readonly waiting: { resolve: (release: (() => void) | null) => void; timer: NodeJS.Timeout }[] = [];

  constructor(
    readonly max: number,
    readonly maxQueue: number,
  ) {
    if (!Number.isInteger(max) || max < 1 || !Number.isInteger(maxQueue) || maxQueue < 0) throw new RangeError('Geçersiz kapı sınırı');
  }

  get inFlight(): number {
    return this.active;
  }

  get queued(): number {
    return this.waiting.length;
  }

  /** Bırakma fonksiyonu ya da (kuyruk dolu / süre doldu) null. Bırakma bir kez çalışır. */
  acquire(waitMs: number): Promise<(() => void) | null> {
    if (this.active < this.max) {
      this.active += 1;
      return Promise.resolve(this.releaser());
    }
    if (this.waiting.length >= this.maxQueue || waitMs <= 0) return Promise.resolve(null);
    return new Promise((resolve) => {
      const entry = {
        resolve,
        timer: setTimeout(() => {
          const i = this.waiting.indexOf(entry);
          if (i >= 0) this.waiting.splice(i, 1);
          resolve(null);
        }, waitMs),
      };
      this.waiting.push(entry);
    });
  }

  private releaser(): () => void {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const next = this.waiting.shift();
      if (next) {
        clearTimeout(next.timer);
        // Yer doğrudan bekleyene devredilir; sayaç değişmez.
        next.resolve(this.releaser());
      } else {
        this.active -= 1;
      }
    };
  }
}

// Devre kesici (40 §11.2, §18; ARC-05, EXC-01). Dış bağımlılıklar (hava, rotalama) ortak kullanır.
// Ardışık 5 hata ya da 30 saniyede en az 10 denemenin yarısı hata → 60 saniye açık; açıkken sağlayıcıya istek
// gitmez. Süre dolunca tek deneme (yarı açık): başarılıysa kapanır, değilse yeniden 60 saniye açık. Durum süreç
// içindedir; her api ve worker kopyası kendi kesicisini tutar.
export type BreakerState = 'closed' | 'open' | 'half_open';

export interface BreakerOptions {
  consecutiveFailures: number;
  windowMs: number;
  minSamples: number;
  failureRate: number;
  openMs: number;
}

export const DEFAULT_BREAKER: BreakerOptions = {
  consecutiveFailures: 5,
  windowMs: 30_000,
  // 30 sn'de %50 kuralı az denemede tek hatayla devreyi açmasın (Varsayım: 10).
  minSamples: 10,
  failureRate: 0.5,
  openMs: 60_000,
};

export class CircuitBreaker {
  private current: BreakerState = 'closed';

  private consecutive = 0;

  private samples: { at: number; ok: boolean }[] = [];

  private openedAt = 0;

  private trialInFlight = false;

  constructor(
    private readonly opts: BreakerOptions = DEFAULT_BREAKER,
    private readonly now: () => number = Date.now,
    private readonly onChange: (state: BreakerState) => void = () => undefined,
  ) {}

  state(): BreakerState {
    if (this.current === 'open' && this.now() - this.openedAt >= this.opts.openMs) return 'half_open';
    return this.current;
  }

  /** İstek gönderilebilir mi? Yarı açıkta aynı anda yalnız bir deneme. */
  tryAcquire(): boolean {
    const s = this.state();
    if (s === 'closed') return true;
    if (s === 'open') return false;
    if (this.trialInFlight) return false;
    if (this.current !== 'half_open') this.set('half_open');
    this.trialInFlight = true;
    return true;
  }

  success(): void {
    if (this.current === 'half_open') {
      this.trialInFlight = false;
      this.samples = [];
      this.consecutive = 0;
      this.set('closed');
      return;
    }
    this.consecutive = 0;
    this.record(true);
  }

  failure(): void {
    if (this.current === 'half_open') {
      this.trialInFlight = false;
      this.trip();
      return;
    }
    if (this.current === 'open') return;
    this.consecutive += 1;
    this.record(false);
    const failed = this.samples.filter((s) => !s.ok).length;
    if (
      this.consecutive >= this.opts.consecutiveFailures ||
      (this.samples.length >= this.opts.minSamples && failed / this.samples.length >= this.opts.failureRate)
    ) {
      this.trip();
    }
  }

  private record(ok: boolean): void {
    const at = this.now();
    this.samples.push({ at, ok });
    this.samples = this.samples.filter((s) => at - s.at < this.opts.windowMs);
  }

  private trip(): void {
    this.openedAt = this.now();
    this.samples = [];
    this.consecutive = 0;
    this.set('open');
  }

  private set(state: BreakerState): void {
    if (this.current === state) return;
    this.current = state;
    this.onChange(state);
  }
}

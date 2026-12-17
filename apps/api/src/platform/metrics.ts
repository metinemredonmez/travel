// Süreç içi metrik kaydı ve Prometheus metin biçimi (sürüm 0.0.4; 40 §16, NFR-14; P-08).
// - Yalnız iç sağlık portundan (`/metrics`) okunur; LB dinleyicisine bağlı değildir (40 §7.3, OPS-01). Collector
//   (otel-collector, Prometheus alıcısı) buradan çeker; OTel SDK'sı geldiğinde aynı adlar korunur.
// - Etiket değerleri sınırlı kümelerden gelir (rota şablonu, yöntem, durum sınıfı, kuyruk adı, amaç); ham yol, kimlik,
//   e-posta ya da metin etiket olamaz (LOG-02). Seri sayısı metrik başına sınırlıdır; aşan seri yazılmaz ve
//   `metrics_series_dropped_total` artar (bellek tüketimi; RES-01).
export const MAX_SERIES_PER_METRIC = 2000;
/** Saniye; Radar p95 hedefleri (2 ve 4 sn) ve AI ayrıştırma (3 sn) kova sınırına denk gelir (40 §16.3). */
export const DURATION_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 0.8, 1, 2, 3, 4, 8, 15, 30];

type Labels = Record<string, string>;
const NAME = /^[a-z_][a-z0-9_]*$/;
const LABEL = /^[a-z_][a-z0-9_]*$/;

function escapeLabel(v: string): string {
  return v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

function escapeHelp(v: string): string {
  return v.replace(/\\/g, '\\\\').replace(/\n/g, '\\n');
}

function labelText(names: readonly string[], values: readonly string[], extra?: [string, string]): string {
  const parts = names.map((n, i) => `${n}="${escapeLabel(values[i] ?? '')}"`);
  if (extra) parts.push(`${extra[0]}="${escapeLabel(extra[1])}"`);
  return parts.length === 0 ? '' : `{${parts.join(',')}}`;
}

const num = (n: number) => (Number.isInteger(n) ? String(n) : String(Number(n.toPrecision(12))));

abstract class Metric {
  protected readonly series = new Map<string, { values: string[] }>();

  constructor(
    readonly name: string,
    readonly help: string,
    readonly labelNames: readonly string[],
    protected readonly registry: MetricsRegistry,
  ) {
    if (!NAME.test(name)) throw new Error(`geçersiz metrik adı: ${name}`);
    for (const l of labelNames) if (!LABEL.test(l) || l === 'le') throw new Error(`geçersiz etiket: ${l}`);
  }

  protected key(labels: Labels): { key: string; values: string[] } | null {
    const names = Object.keys(labels);
    if (names.length !== this.labelNames.length || !this.labelNames.every((n) => n in labels)) {
      throw new Error(`${this.name}: etiketler ${this.labelNames.join(',')} olmalı`);
    }
    const values = this.labelNames.map((n) => String(labels[n]).slice(0, 120));
    const key = values.join('\u0000');
    if (!this.series.has(key) && this.series.size >= MAX_SERIES_PER_METRIC) {
      this.registry.dropped(this.name);
      return null;
    }
    return { key, values };
  }

  abstract render(): string[];
}

export class Counter extends Metric {
  private readonly counts = new Map<string, number>();

  inc(labels: Labels = {}, by = 1): void {
    if (!(by >= 0) || !Number.isFinite(by)) return;
    const k = this.key(labels);
    if (!k) return;
    if (!this.series.has(k.key)) this.series.set(k.key, { values: k.values });
    this.counts.set(k.key, (this.counts.get(k.key) ?? 0) + by);
  }

  value(labels: Labels = {}): number {
    return this.counts.get(this.labelNames.map((n) => labels[n] ?? '').join('\u0000')) ?? 0;
  }

  render(): string[] {
    const out = [`# HELP ${this.name} ${escapeHelp(this.help)}`, `# TYPE ${this.name} counter`];
    for (const [key, s] of this.series) out.push(`${this.name}${labelText(this.labelNames, s.values)} ${num(this.counts.get(key) ?? 0)}`);
    return out;
  }
}

export class Gauge extends Metric {
  private readonly gauges = new Map<string, number>();

  set(labels: Labels, value: number): void {
    if (!Number.isFinite(value)) return;
    const k = this.key(labels);
    if (!k) return;
    if (!this.series.has(k.key)) this.series.set(k.key, { values: k.values });
    this.gauges.set(k.key, value);
  }

  render(): string[] {
    const out = [`# HELP ${this.name} ${escapeHelp(this.help)}`, `# TYPE ${this.name} gauge`];
    for (const [key, s] of this.series) out.push(`${this.name}${labelText(this.labelNames, s.values)} ${num(this.gauges.get(key) ?? 0)}`);
    return out;
  }
}

export class Histogram extends Metric {
  private readonly data = new Map<string, { buckets: number[]; sum: number; count: number }>();

  constructor(name: string, help: string, labelNames: readonly string[], registry: MetricsRegistry, readonly buckets: readonly number[] = DURATION_BUCKETS) {
    super(name, help, labelNames, registry);
    for (let i = 1; i < buckets.length; i++) if (!(buckets[i]! > buckets[i - 1]!)) throw new Error(`${name}: kovalar artan olmalı`);
  }

  observe(labels: Labels, value: number): void {
    if (!Number.isFinite(value) || value < 0) return;
    const k = this.key(labels);
    if (!k) return;
    let d = this.data.get(k.key);
    if (!d) {
      d = { buckets: this.buckets.map(() => 0), sum: 0, count: 0 };
      this.data.set(k.key, d);
      this.series.set(k.key, { values: k.values });
    }
    for (let i = 0; i < this.buckets.length; i++) if (value <= this.buckets[i]!) d.buckets[i]!++;
    d.sum += value;
    d.count++;
  }

  render(): string[] {
    const out = [`# HELP ${this.name} ${escapeHelp(this.help)}`, `# TYPE ${this.name} histogram`];
    for (const [key, s] of this.series) {
      const d = this.data.get(key)!;
      this.buckets.forEach((b, i) => out.push(`${this.name}_bucket${labelText(this.labelNames, s.values, ['le', num(b)])} ${d.buckets[i]}`));
      out.push(`${this.name}_bucket${labelText(this.labelNames, s.values, ['le', '+Inf'])} ${d.count}`);
      out.push(`${this.name}_sum${labelText(this.labelNames, s.values)} ${num(d.sum)}`);
      out.push(`${this.name}_count${labelText(this.labelNames, s.values)} ${d.count}`);
    }
    return out;
  }
}

/** Kayıt. Süreç başına `metrics` tek örnektir (Nest dışında, sağlık sunucusunda da okunur); testler kendi örneğini kurar. */
export class MetricsRegistry {
  private readonly metrics = new Map<string, Metric>();
  private readonly collectors: (() => void | Promise<void>)[] = [];
  private droppedCounter: Counter | undefined;

  counter(name: string, help: string, labelNames: readonly string[] = []): Counter {
    return this.register(name, () => new Counter(name, help, labelNames, this)) as Counter;
  }

  gauge(name: string, help: string, labelNames: readonly string[] = []): Gauge {
    return this.register(name, () => new Gauge(name, help, labelNames, this)) as Gauge;
  }

  histogram(name: string, help: string, labelNames: readonly string[] = [], buckets?: readonly number[]): Histogram {
    return this.register(name, () => new Histogram(name, help, labelNames, this, buckets)) as Histogram;
  }

  /** Okuma anında çalışan toplayıcı (ör. kuyruk derinliği). Hata verirse o okuma atlanır. */
  onCollect(fn: () => void | Promise<void>): void {
    this.collectors.push(fn);
  }

  dropped(metric: string): void {
    this.droppedCounter ??= this.counter('metrics_series_dropped_total', 'Seri sınırı yüzünden yazılmayan gözlemler', ['metric']);
    if (metric !== 'metrics_series_dropped_total') this.droppedCounter.inc({ metric });
  }

  async render(): Promise<string> {
    for (const c of this.collectors) {
      try {
        await c();
      } catch {
        // Toplayıcı hatası okumayı bozmaz; metrik eski değerinde kalır.
      }
    }
    const mem = process.memoryUsage();
    const proc = [
      '# HELP process_resident_memory_bytes Yerleşik bellek',
      '# TYPE process_resident_memory_bytes gauge',
      `process_resident_memory_bytes ${mem.rss}`,
      '# HELP nodejs_heap_used_bytes Kullanılan V8 yığını',
      '# TYPE nodejs_heap_used_bytes gauge',
      `nodejs_heap_used_bytes ${mem.heapUsed}`,
      '# HELP process_uptime_seconds Süreç çalışma süresi',
      '# TYPE process_uptime_seconds gauge',
      `process_uptime_seconds ${num(process.uptime())}`,
    ];
    return [...[...this.metrics.values()].flatMap((m) => m.render()), ...proc].join('\n') + '\n';
  }

  private register(name: string, make: () => Metric): Metric {
    const existing = this.metrics.get(name);
    if (existing) return existing;
    const m = make();
    this.metrics.set(name, m);
    return m;
  }
}

/** HTTP durum kodunu sınıfa indirger (etiket kümesi sınırlı kalsın). */
export function statusClass(status: number): string {
  return status >= 100 && status < 600 ? `${Math.floor(status / 100)}xx` : 'other';
}

/** Sürecin metrik kaydı (api ya da worker; ikisi ayrı süreç). */
export const metrics = new MetricsRegistry();

// W3C Trace Context (https://www.w3.org/TR/trace-context/, erişim 17.12.2026; 40 §16.1, 43-api §12; P-08).
// - İnternetten gelen `traceparent` kabul edilmez: her istek yeni bir iz başlatır (korelasyon sahteciliği; LOG-01).
// - İz içeride yayılır: api → ai (`traceparent` başlığı), api → outbox → worker (olay metaverisi). Her atlama yeni
//   span kimliği alır, iz kimliği aynı kalır.
// - Yalnız sürüm 00 üretilir ve okunur; sıfır kimlik, büyük harf ve fazladan alan reddedilir (sözleşme katı).
// OpenTelemetry SDK'sı (paket onayı bekliyor) geldiğinde aynı başlık biçimini kullanır; buradaki kimlikler korunur.
import { randomBytes } from 'node:crypto';

export interface TraceContext {
  /** 32 küçük onaltılık hane; sıfır olamaz. */
  traceId: string;
  /** 16 küçük onaltılık hane; sıfır olamaz. */
  spanId: string;
  /** Örnekleme bayrağı (01). Kuyruk sonu örnekleme collector'da; burada hep örneklenir. */
  sampled: boolean;
}

const TRACEPARENT = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
const ZERO_TRACE = '0'.repeat(32);
const ZERO_SPAN = '0'.repeat(16);

function nonZeroHex(bytes: number, zero: string): string {
  for (;;) {
    const v = randomBytes(bytes).toString('hex');
    if (v !== zero) return v;
  }
}

/** Yeni kök iz (gelen istek, zamanlanmış iş). */
export function newTrace(): TraceContext {
  return { traceId: nonZeroHex(16, ZERO_TRACE), spanId: nonZeroHex(8, ZERO_SPAN), sampled: true };
}

/** Aynı izde yeni span (giden çağrı, kuyruk işi). */
export function childSpan(parent: TraceContext): TraceContext {
  return { traceId: parent.traceId, spanId: nonZeroHex(8, ZERO_SPAN), sampled: parent.sampled };
}

export function formatTraceparent(t: TraceContext): string {
  return `00-${t.traceId}-${t.spanId}-${t.sampled ? '01' : '00'}`;
}

/** Yalnız iç kaynaktan (outbox metaverisi, servis çağrısı) gelen değer için; biçim tutmazsa null. */
export function parseTraceparent(value: unknown): TraceContext | null {
  if (typeof value !== 'string' || value.length !== 55) return null;
  const m = TRACEPARENT.exec(value);
  if (!m) return null;
  const [, traceId, spanId, flags] = m as unknown as [string, string, string, string];
  if (traceId === ZERO_TRACE || spanId === ZERO_SPAN) return null;
  return { traceId, spanId, sampled: (Number.parseInt(flags, 16) & 1) === 1 };
}

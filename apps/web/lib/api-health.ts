// API ayakta mı (D-04): sayfa çizilmeden önce hafif bir uçla sorulur, sonuç birkaç saniye tutulur. API kapalıyken sayfa
// 500 yerine 503 döner; arama motoru ve izleme bunu geçici sayar. Aynı yanıt arama motoru (G-65) ve işletme paneli
// (G-107) bayraklarını da taşır.
const URL_ = `${process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:8080'}/v1/client-config`;
const UP_MS = 10_000;
const DOWN_MS = 2_000;
const TIMEOUT_MS = 2_000;

interface Health { up: boolean; /** Bilinmiyorsa kapalı (EXC-01). */ searchIndex: boolean; businessPanel: boolean }
const DOWN: Health = { up: false, searchIndex: false, businessPanel: false };

let known: (Health & { until: number }) | null = null;
let asking: Promise<Health> | null = null;

async function ask(): Promise<Health> {
  try {
    const res = await fetch(URL_, { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = (await res.json().catch(() => null)) as { searchIndex?: unknown; businessPanel?: unknown } | null;
    // 429: API çalışıyor, yalnız bu kaynağı sınırlıyor.
    return res.status < 500 ? { up: true, searchIndex: res.ok && body?.searchIndex === true, businessPanel: res.ok && body?.businessPanel === true } : DOWN;
  } catch {
    return DOWN;
  }
}

export async function apiHealth(now = Date.now()): Promise<Health> {
  if (known !== null && known.until > now) return known;
  asking ??= ask().finally(() => { asking = null; });
  const health = await asking;
  known = { ...health, until: now + (health.up ? UP_MS : DOWN_MS) };
  return health;
}

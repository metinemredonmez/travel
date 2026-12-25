// API ayakta mı (D-04): sayfa çizilmeden önce hafif bir uçla sorulur, sonuç birkaç saniye tutulur. API kapalıyken sayfa
// 500 yerine 503 döner; arama motoru ve izleme bunu geçici sayar.
const URL_ = `${process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:8080'}/v1/client-config`;
const UP_MS = 10_000;
const DOWN_MS = 2_000;
const TIMEOUT_MS = 2_000;

let known: { up: boolean; until: number } | null = null;
let asking: Promise<boolean> | null = null;

async function ask(): Promise<boolean> {
  try {
    const res = await fetch(URL_, { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
    await res.arrayBuffer();
    // 429: API çalışıyor, yalnız bu kaynağı sınırlıyor.
    return res.status < 500;
  } catch {
    return false;
  }
}

export async function apiIsUp(now = Date.now()): Promise<boolean> {
  if (known !== null && known.until > now) return known.up;
  asking ??= ask().finally(() => { asking = null; });
  const up = await asking;
  known = { up, until: now + (up ? UP_MS : DOWN_MS) };
  return up;
}

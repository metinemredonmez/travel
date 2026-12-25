// Hız sınırı pencereleri saate hizalıdır (platform/rate-limit.ts: `now / windowSeconds`): sayacı dolduran bir test tam pencere dönerken
// çalışırsa sayaç sıfırlanır ve beklenen 429 gelmez. Bu yardımcı, pencere bitmek üzereyse yenisini bekler.
import { setTimeout as sleep } from 'node:timers/promises';

/** 10 ve 15 dakikalık, saatlik ve günlük pencerelerin hepsi beş dakikanın katında döner. */
const LONG_WINDOWS = 300;

/** `needSeconds`: testin sayacı doldurması için gereken en uzun süre. Dakikalık sınırda `windowSeconds` 60 verilir. */
export async function roomInWindow(needSeconds = 20, windowSeconds = LONG_WINDOWS): Promise<void> {
  const left = windowSeconds - ((Date.now() / 1000) % windowSeconds);
  if (left < needSeconds) await sleep(left * 1000 + 50);
}

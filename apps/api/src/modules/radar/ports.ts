// radar'ın tanımladığı portlar (40 §4.2: radar → identity bağımlılığı yok). Uygulayıcıyı süreç bileşimi bağlar.
import type { Principal } from '../../platform/access.js';

/** Kayıtlı çıkış noktası (RAD-02 AC3): yalnız sahibine çözülür; aksi `null`. */
export interface RadarSavedOrigins {
  locate(principal: Principal, savedOriginId: string): Promise<{ cellStored: string; districtId: string | null } | null>;
}

export const RADAR_SAVED_ORIGINS = Symbol('RADAR_SAVED_ORIGINS');

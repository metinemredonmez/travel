// Plan hava eşikleri (NOT-J, GRP-15): üyelere giden uyarı, B planının nedeni ve B planı seçenekleri aynı ölçüyü kullanır. Eşikler PRD §11'deki
// başlangıç değerleridir (ürün varsayımı, betada ayarlanır); resmî meteorolojik uyarı değildir.
export const WEATHER_ALERT_WIND_KMH = 50;
export const WEATHER_ALERT_PRECIP_PCT = 70;

export interface WeatherBreach {
  /** Eşiği aşmayan ölçü null. */
  windKmh: number | null;
  precipPct: number | null;
}

/** Günün eşiği aşan ölçüleri (tam sayı); hiçbiri aşmıyorsa null. */
export function weatherBreach(windKmh: number | null, precipPct: number | null): WeatherBreach | null {
  const wind = windKmh !== null && windKmh >= WEATHER_ALERT_WIND_KMH ? Math.min(400, Math.round(windKmh)) : null;
  const precip = precipPct !== null && precipPct >= WEATHER_ALERT_PRECIP_PCT ? Math.min(100, Math.round(precipPct)) : null;
  return wind === null && precip === null ? null : { windKmh: wind, precipPct: precip };
}

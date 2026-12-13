// Plan üretim hattının sözleşmesi (PRD §4.2–4.4; 40 §6.1). Arama servisi girdiyi doğrular, kaydeder ve yanıtı
// kurar; adayları, sert filtreleri, skoru ve plan bileşimini bu arayüzün uygulayıcısı üretir (RAD-B).
// Uygulayıcı yalnız normalize edilmiş sorguyu ve yuvarlanmış çıkış hücresini görür; aktör kimliği girmez
// (sonuç kişiye göre değişmez, MVP'de kişiselleştirme yok: PRD §4.3).
import type { Schemas } from '@travel/contract';
import type { NormalizedQuery } from './query.js';

export interface EngineInput {
  query: NormalizedQuery;
  origin: { cellStored: string; lat: number; lon: number };
  /** Kitleye göre uygulanmış sonuç sayısı (anonim ≤ 5). */
  resultLimit: number;
  rankingVersion: number;
}

export interface EngineOutput {
  plans: Schemas['PlanSuggestion'][];
  candidateCount: number;
  weatherStatus: Schemas['WeatherStatus'];
  forecastIssuedAt: Date | null;
  routingStatus: 'available' | 'approximate';
  coverage: { inCoverage: boolean; regions: { id: string; name: string }[] };
  relaxations: Schemas['Relaxation'][];
  /** Katalog okuma anı. */
  dataAsOf: Date;
}

export interface RadarEngine {
  run(input: EngineInput): Promise<EngineOutput>;
}

export const RADAR_ENGINE = Symbol('RADAR_ENGINE');

/**
 * Aday üretimi gelene kadar (RAD-B) yer tutucu: plan üretmez. Yanıt durumları "hesaplanmadı" anlamındadır:
 * hava ve rotalama çağrılmadı, kapsam bilinmiyor.
 */
export class PendingRadarEngine implements RadarEngine {
  run(): Promise<EngineOutput> {
    return Promise.resolve({
      plans: [],
      candidateCount: 0,
      weatherStatus: 'unavailable',
      forecastIssuedAt: null,
      routingStatus: 'approximate',
      coverage: { inCoverage: false, regions: [] },
      relaxations: [],
      dataAsOf: new Date(),
    });
  }
}

// Plan anlatımının kaynağı (AI-02, 43-api §8): assistant modülü Radar planını yalnız bu arayüzden okur
// (40 §4.2: assistant → radar). Yetki kuralı plan ayrıntısıyla aynı (PLC-05, AZ-01, AZ-04): görünmeyen, süresi
// geçen ya da başkasının araması ve olmayan plan 404. Anlatım yalnız bu nesnenin alanlarından üretilir (AI-02 AC1).
import { Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Principal } from '../../platform/access.js';
import { RadarSearches } from './searches.js';

@Injectable()
export class RadarNarrationSource {
  constructor(private readonly searches: RadarSearches) {}

  plan(principal: Principal, searchId: string, planId: string): Promise<Schemas['PlanSuggestion']> {
    return this.searches.getPlan(principal, searchId, planId);
  }

  /** Teslim kapısı (D2-04): plan okuma yetkisi hâlâ geçerli mi. */
  visible(principal: Principal, searchId: string, planId: string): Promise<boolean> {
    return this.searches.planVisible(principal, searchId, planId);
  }
}

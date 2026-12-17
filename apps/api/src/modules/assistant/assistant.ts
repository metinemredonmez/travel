// assistant modülü: AI kapalı yolu (AI-0; PRD AI-03 AC1–AC2; 42-ai-architecture §3, §14; ARC-05, EXC-01, AI-03).
// - Bayraklar her istekte okunur (30 sn süreç önbelleği). Okunamazsa güvenli varsayılan kapalıdır: AI hiçbir
//   koşulda "açık" sayılmaz. Kapalıyken 503 `ai-unavailable` (reason=disabled); istemci forma ya da şablon metne
//   döner, hiçbir Must hikâye AI'a bağlı değil (Radar formu, plan kartı ve "Neden bu plan" AI'sız çalışır).
// - AI servisi istemcisi, bütçe rezervasyonu ve maliyet defteri AI-S ve AI-03'te gelir. O zamana kadar bayrak
//   açılsa bile ücretli çağrı yapılmaz: 503 (reason=unavailable) ve `ai.*.failed` olayı (metinsiz).
// - Kullanıcı metni bu modülde okunmaz, saklanmaz ve loglanmaz (LOG-02, AI-01 AC4). Gövde şeması (≤ 500 karakter),
//   kimlik, CSRF ve `ai`/`ai-anon` hız sınırı platform kapılarında; sınır, AI kapalıyken de sayılır (RES-01).
import { Injectable, Logger } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Principal } from '../../platform/access.js';
import { FeatureFlags } from '../../platform/feature-flags.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { RadarNarrationSource } from '../radar/index.js';

const FORM = 'Formu kullanarak aramaya devam edebilirsiniz.';
const TEMPLATE = 'Plan özeti anlatımsız gösterilir.';

@Injectable()
export class Assistant {
  private readonly logger = new Logger('Assistant');

  constructor(
    private readonly flags: FeatureFlags,
    private readonly plans: RadarNarrationSource,
  ) {}

  /** parseAssistantQuery (AI-01). AI-0: bayrak kapalıysa `disabled`; açıksa AI servisi yok (`unavailable`). */
  async parse(): Promise<never> {
    if (!(await this.flags.enabled('ai.enabled'))) throw new ProblemException(Problems.aiUnavailable('disabled', FORM));
    this.logger.warn({ event: 'ai.parse.failed', reason: 'unavailable' });
    throw new ProblemException(Problems.aiUnavailable('unavailable', FORM));
  }

  /**
   * narratePlan (AI-02). Ana anahtar ve anlatım bayrağı birlikte açık olmalı. Açıksa önce plan, plan ayrıntısıyla
   * aynı yetki kuralıyla okunur (görünmeyen arama ya da plan 404; AZ-04), sonra AI servisi yok (`unavailable`).
   * Akış başlamadan dönen hata JSON problemdir; SSE açılmaz (43-api §8).
   */
  async narrate(principal: Principal, input: Schemas['NarrateInput']): Promise<never> {
    const on = (await this.flags.enabled('ai.enabled')) && (await this.flags.enabled('ai.narration.enabled'));
    if (!on) throw new ProblemException(Problems.aiUnavailable('disabled', TEMPLATE));
    await this.plans.plan(principal, input.searchId, input.planId);
    this.logger.warn({ event: 'ai.narration.failed', reason: 'unavailable' });
    throw new ProblemException(Problems.aiUnavailable('unavailable', TEMPLATE));
  }
}

// assistant modülü: doğal dil ayrıştırma (AI-01) ve AI kapalı yolu (AI-0; PRD AI-01, AI-03 AC1–AC2;
// 42-ai-architecture §3, §5, §14; ARC-05, EXC-01, AI-01, AI-03, LOG-02).
// - Bayraklar her istekte okunur (30 sn süreç önbelleği). Okunamazsa güvenli varsayılan kapalıdır: AI hiçbir
//   koşulda "açık" sayılmaz. Kapalıyken 503 `ai-unavailable` (reason=disabled); istemci forma ya da şablon metne
//   döner, hiçbir Must hikâye AI'a bağlı değil (Radar formu, plan kartı ve "Neden bu plan" AI'sız çalışır).
// - Ayrıştırma: metin ai servisine gider (maskeleme, LLM, kanıt kuralları orada); dönen ara şema burada bütünüyle
//   yeniden doğrulanır ve deterministik kurallarla taslağa çevrilir. Arama hiçbir koşulda otomatik başlamaz (AC2).
//   ai yoksa, süre dolarsa (4 sn) ya da model yanıtı kullanılamazsa 503; yeniden deneme yok (42 §14).
// - Bütçe: her çağrı bir rezervasyon kimliği ve üst sınırla gider; defter ve günlük sayaç AI-03'te.
// - Kullanıcı metni bu modülde saklanmaz ve loglanmaz (LOG-02, AI-01 AC4); olaylar yalnız kod taşır. Gövde şeması
//   (≤ 500 karakter), kimlik, CSRF ve `ai`/`ai-anon` hız sınırı platform kapılarında; sınır, AI kapalıyken de
//   sayılır (RES-01).
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Principal } from '../../platform/access.js';
import { Analytics } from '../../platform/analytics.js';
import { FeatureFlags } from '../../platform/feature-flags.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { uuidv7 } from '../../platform/uuidv7.js';
import { CatalogRadarReads } from '../catalog/index.js';
import { GeoOrigins } from '../geo/index.js';
import { RadarNarrationSource } from '../radar/index.js';
import { AiServiceClient, AiServiceUnavailable } from './ai-client.js';
import { readParseEnvelope } from './ai-parse-result.js';
import { mapParseResult } from './parse-mapping.js';
import { ASSISTANT_SAVED_ORIGINS, type AssistantSavedOrigins } from './ports.js';

/**
 * Bir ayrıştırma çağrısının maliyet tavanı (mikro birim; 0,02 birim). En çok 3 model çağrısı ve 1.200 çıktı
 * token'ını karşılayacak kadar; gerçek fiyat tablosu ve defter AI-03'te (42 §10).
 */
export const PARSE_MAX_COST_MICROS = 20_000;

const FORM = 'Formu kullanarak aramaya devam edebilirsiniz.';
const TEMPLATE = 'Plan özeti anlatımsız gösterilir.';

@Injectable()
export class Assistant {
  private readonly logger = new Logger('Assistant');

  constructor(
    private readonly flags: FeatureFlags,
    private readonly plans: RadarNarrationSource,
    private readonly ai: AiServiceClient,
    private readonly analytics: Analytics,
    private readonly geo: GeoOrigins,
    private readonly catalog: CatalogRadarReads,
    @Inject(ASSISTANT_SAVED_ORIGINS) private readonly savedOrigins: AssistantSavedOrigins,
  ) {}

  /** parseAssistantQuery (AI-01): metin → taslak, çipler ve çevrilemeyen parçalar. */
  async parse(principal: Principal, input: Schemas['ParseInput']): Promise<Schemas['ParseResult']> {
    if (!(await this.flags.enabled('ai.enabled'))) throw new ProblemException(Problems.aiUnavailable('disabled', FORM));
    if (!this.ai.configured) throw this.parseFailed('unavailable', 'not_configured');
    const now = Date.now();
    let body: unknown;
    try {
      body = await this.ai.parse(input.text, new Date(now), { rsv: uuidv7(now), maxCostMicros: PARSE_MAX_COST_MICROS });
    } catch (err) {
      if (!(err instanceof AiServiceUnavailable)) throw err;
      throw this.parseFailed(err.reason, err.llmReason ?? (err.status === undefined ? err.reason : `http_${err.status}`));
    }
    const envelope = readParseEnvelope(body);
    if (envelope === null) throw this.parseFailed('unavailable', 'response_shape');
    this.analytics.track('ai_parse_used');
    if (envelope.status === 'blocked' || envelope.result === null) {
      // Maskeleme metni engelledi (ör. uzun rakam dizisi): LLM çağrılmadı, metin işlenmedi (AI-01 AC3–AC4).
      return { query: {}, chips: [], unparsed: [{ text: null, reason: 'sensitive_omitted' }], promptVersion: envelope.promptVersion };
    }
    const r = envelope.result;
    const needsSaved = principal.kind === 'user' && ['saved_home', 'saved_work', 'unspecified'].includes(r.origin.kind);
    const [district, saved, regions, tagLabels] = await Promise.all([
      r.origin.kind === 'district' && r.origin.districtId !== null ? this.geo.fromDistrict(r.origin.districtId) : null,
      needsSaved ? this.savedOrigins.list(principal) : [],
      this.catalog.publishedRegions(r.regionIds),
      r.vibeTags.length > 0 ? this.catalog.tagLabels() : new Map<string, string>(),
    ]);
    const mapped = mapParseResult(r, envelope.inferred, envelope.sensitiveOmitted, {
      now,
      districtName: district?.ok ? (district.origin.districtName ?? null) : null,
      savedOrigins: saved,
      regions: new Map(regions.map((x) => [x.id, x.name])),
      tagLabels,
    });
    this.logger.log({
      event: 'ai.parse.mapped',
      promptVersion: envelope.promptVersion,
      chips: mapped.chips.length,
      errors: mapped.chips.filter((c) => c.severity === 'error').length,
      unparsed: mapped.unparsed.length,
    });
    return { ...mapped, promptVersion: envelope.promptVersion };
  }

  private parseFailed(reason: 'unavailable' | 'timeout', cause: string): ProblemException {
    this.logger.warn({ event: 'ai.parse.failed', reason, cause });
    return new ProblemException(Problems.aiUnavailable(reason, FORM));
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

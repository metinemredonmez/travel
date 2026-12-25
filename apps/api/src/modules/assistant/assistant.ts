// assistant modülü: doğal dil ayrıştırma (AI-01) ve AI kapalı yolu (AI-0; anlatım AI-02 narrator.ts'de; PRD AI-01, AI-03 AC1–AC2;
// 42-ai-architecture §3, §5, §14; ARC-05, EXC-01, AI-01, AI-03, LOG-02).
// - Bayraklar her istekte okunur (30 sn süreç önbelleği). Okunamazsa güvenli varsayılan kapalıdır: AI hiçbir
//   koşulda "açık" sayılmaz. Kapalıyken 503 `ai-unavailable` (reason=disabled); istemci forma ya da şablon metne
//   döner, hiçbir Must hikâye AI'a bağlı değil (Radar formu, plan kartı ve "Neden bu plan" AI'sız çalışır).
// - Ayrıştırma: metin ai servisine gider (maskeleme, LLM, kanıt kuralları orada); dönen ara şema burada bütünüyle
//   yeniden doğrulanır ve deterministik kurallarla taslağa çevrilir. Arama hiçbir koşulda otomatik başlamaz (AC2).
//   ai yoksa, süre dolarsa (4 sn) ya da model yanıtı kullanılamazsa 503; yeniden deneme yok (42 §14).
// - Bütçe (AI-03): çağrıdan önce defterde rezervasyon (budget.ts); fiyat yoksa ya da bütçe doluysa çağrı başlamaz
//   (503 `unavailable` / `budget_exhausted`). Dönüşte gerçek kullanımla kapanır; ai yanıtındaki model yapılandırılan
//   modelle aynı değilse yanıt kullanılmaz.
// - Kullanıcı metni bu modülde saklanmaz ve loglanmaz (LOG-02, AI-01 AC4); olaylar yalnız kod taşır. Gövde şeması
//   (≤ 500 karakter), kimlik, CSRF ve `ai`/`ai-anon` hız sınırı platform kapılarında; sınır, AI kapalıyken de
//   sayılır (RES-01).
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Principal } from '../../platform/access.js';
import { Analytics } from '../../platform/analytics.js';
import { FeatureFlags } from '../../platform/feature-flags.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { CatalogRadarReads } from '../catalog/index.js';
import { GeoOrigins } from '../geo/index.js';
import { holidayWindow } from '../radar/index.js';
import { AiServiceClient, AiServiceUnavailable } from './ai-client.js';
import { readParseEnvelope } from './ai-parse-result.js';
import { AiBudget, settleStatus } from './budget.js';
import { mapParseResult } from './parse-mapping.js';
import { ASSISTANT_SAVED_ORIGINS, type AssistantSavedOrigins } from './ports.js';

const FORM = 'Formu kullanarak aramaya devam edebilirsiniz.';

@Injectable()
export class Assistant {
  private readonly logger = new Logger('Assistant');

  constructor(
    private readonly flags: FeatureFlags,
    private readonly ai: AiServiceClient,
    private readonly analytics: Analytics,
    private readonly geo: GeoOrigins,
    private readonly catalog: CatalogRadarReads,
    @Inject(ASSISTANT_SAVED_ORIGINS) private readonly savedOrigins: AssistantSavedOrigins,
    private readonly budget: AiBudget,
  ) {}

  /** parseAssistantQuery (AI-01): metin → taslak, çipler ve çevrilemeyen parçalar. */
  async parse(principal: Principal, input: Schemas['ParseInput']): Promise<Schemas['ParseResult']> {
    // Kişisel AI anahtarı kapalıysa (BE-A G-02) genel anahtar kapalıymış gibi: istemci forma döner.
    if (!(await this.flags.enabled('ai.enabled')) || (await this.budget.userOptedOut(principal))) {
      throw new ProblemException(Problems.aiUnavailable('disabled', FORM));
    }
    if (!this.ai.configured) throw this.parseFailed('unavailable', 'not_configured');
    const now = Date.now();
    const budget = await this.budget.reserve(principal, 'parse');
    if (budget.kind === 'price_missing' || budget.kind === 'unavailable') throw this.parseFailed('unavailable', `budget_${budget.kind}`);
    if (budget.kind === 'denied') throw new ProblemException(Problems.aiUnavailable('budget_exhausted', FORM));
    const rsv = budget.reservation;
    let body: unknown;
    try {
      body = await this.ai.parse(input.text, new Date(now), rsv);
    } catch (err) {
      if (!(err instanceof AiServiceUnavailable)) {
        await this.budget.settle(rsv, 'unknown', undefined, 'internal');
        throw err;
      }
      const cause = err.llmReason ?? (err.status === undefined ? err.reason : `http_${err.status}`);
      await this.budget.settle(rsv, settleStatus(err), err.usage, cause);
      throw this.parseFailed(err.reason, cause);
    }
    const envelope = readParseEnvelope(body);
    if (envelope === null) {
      await this.budget.settle(rsv, 'unknown', undefined, 'response_shape');
      throw this.parseFailed('unavailable', 'response_shape');
    }
    if (envelope.model !== this.budget.modelId) {
      await this.budget.settle(rsv, 'error', envelope.usage, 'model_mismatch', envelope.promptVersion);
      throw this.parseFailed('unavailable', 'model_mismatch');
    }
    // Panelde (A-15) görünür: maskelemenin engellediği ya da modelin metinde olmayan alan uydurduğu ayrıştırma.
    const note = envelope.status === 'blocked' ? 'mask_blocked' : envelope.dropped > 0 ? 'evidence_dropped' : undefined;
    await this.budget.settle(rsv, 'ok', envelope.usage, note, envelope.promptVersion);
    this.analytics.track('ai_parse_used');
    if (envelope.status === 'blocked' || envelope.result === null) {
      // Maskeleme metni engelledi (ör. uzun rakam dizisi): LLM çağrılmadı, metin işlenmedi (AI-01 AC3–AC4).
      return { query: {}, chips: [], unparsed: [{ text: null, reason: 'sensitive_omitted' }], promptVersion: envelope.promptVersion };
    }
    const r = envelope.result;
    const needsSaved = principal.kind === 'user' && ['saved_home', 'saved_work', 'unspecified'].includes(r.origin.kind);
    const holidayId = r.timeWindow.kind === 'holiday' ? r.timeWindow.holidayId : null;
    const [district, saved, regions, tagLabels, holidays] = await Promise.all([
      r.origin.kind === 'district' && r.origin.districtId !== null ? this.geo.fromDistrict(r.origin.districtId) : null,
      needsSaved ? this.savedOrigins.list(principal) : [],
      this.catalog.publishedRegions(r.regionIds),
      r.vibeTags.length > 0 ? this.catalog.tagLabels() : new Map<string, string>(),
      holidayId !== null ? this.catalog.holidays() : [],
    ]);
    const mapped = mapParseResult(r, envelope.inferred, envelope.sensitiveOmitted, {
      now,
      districtName: district?.ok ? (district.origin.districtName ?? null) : null,
      holiday: holidayId === null ? null : holidayWindow(holidayId, holidays, now, r.stay.nights),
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
}

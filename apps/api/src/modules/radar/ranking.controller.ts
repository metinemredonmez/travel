// GET /v1/radar/ranking — operationId getRankingVersion ("Nasıl sıralıyoruz?"; RAD-08 AC2, İL-06; INP-01).
// Kimlikten bağımsız, herkese aynı yanıt: güçlü ETag ve kısa ömürlü genel önbellek. `version` verilmezse etkin
// sürüm; verilirse yalnız etkin ya da emekli sürüm (taslak ve olmayan sürüm aynı 404).
import { Controller, Get, Query, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { sendCacheableJson } from '../../platform/http-cache.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { explainRanking } from '../../platform/ranking.js';
import { RankingVersions } from './ranking-versions.js';

const CACHE = 'public, max-age=300, stale-while-revalidate=60';
/** int32 içinde pozitif tam sayı; başında sıfır yok. */
const VERSION = /^[1-9]\d{0,8}$/;

export function parseVersion(raw: unknown): { version: number | null; error: FieldError | null } {
  if (raw === undefined) return { version: null, error: null };
  if (typeof raw !== 'string' || !VERSION.test(raw)) {
    return { version: null, error: { pointer: '#/query/version', code: 'format', detail: 'Sürüm 1 ya da daha büyük bir tam sayı olmalıdır.' } };
  }
  return { version: Number(raw), error: null };
}

@Controller('v1/radar/ranking')
export class RadarRankingController {
  constructor(private readonly versions: RankingVersions) {}

  @Get()
  @AllowedQuery('version')
  async get(@Query() raw: Record<string, unknown>, @Req() req: Request, @Res() res: Response): Promise<void> {
    const { version, error } = parseVersion(raw.version);
    if (error) throw new ProblemException(Problems.validationFailed([error]));
    const found = await this.versions.published(version);
    if (!found) throw new ProblemException(Problems.notFound());
    const { ranking, activeFrom } = found;
    const body: Schemas['RankingVersionPublic'] = {
      version: ranking.version,
      activeFrom: activeFrom.toISOString(),
      weights: { ...ranking.weights },
      paidInfluence: false,
      explanation: explainRanking(ranking),
    };
    sendCacheableJson(req, res, body, CACHE);
  }
}

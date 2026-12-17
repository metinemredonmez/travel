// /v1/trips/{tripId}/decision-summary — operationId summarizeTripDecisions (PRD AI-04). Kimlik (kullanıcı ya da plana
// bağlı misafir), hız sınırı (`ai`), CSRF ve gövdesizlik platform kapılarında; yetki trips'in okumasında. Yanıt kişiye
// özeldir: `private, no-store`. POST: AI denemesi bütçe harcayabilir, siteler arası GET ile tetiklenmemeli (WEB-03).
import { Controller, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { DecisionSummarizer } from './decision-summarizer.js';

@Controller('v1/trips/:tripId/decision-summary')
export class DecisionSummaryController {
  constructor(private readonly summarizer: DecisionSummarizer) {}

  @Post()
  @HttpCode(200)
  @AllowedQuery()
  async summarize(@Param('tripId') tripId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['DecisionSummary']> {
    const out = await this.summarizer.summarize(req.principal, tripId);
    res.setHeader('Cache-Control', 'private, no-store');
    return out;
  }
}

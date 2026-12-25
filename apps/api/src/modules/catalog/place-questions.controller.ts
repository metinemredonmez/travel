// POST /v1/places/{placeId}/questions (askPlaceQuestion; AI-06). Kimlikten bağımsız. Yanıtlar place-questions.ts kurallarından; soru
// metni saklanmaz, loglanmaz ve yanıtta geri yazılmaz (LOG-02). Kalan tek iz konu başına sayıdır; sayaç yazılamazsa yanıt yine verilir.
import { Controller, HttpCode, Logger, Param, Post, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { PlaceDetails } from './place-details.js';
import { UUID_V7 } from './place-query.js';
import { answerTopic, type Facts, matchTopics, QUESTION_NOTE, suggestTopics } from './place-questions.js';
import { PlaceRepository } from './place.repository.js';

@Controller('v1/places')
export class PlaceQuestionsController {
  private readonly logger = new Logger('PlaceQuestions');

  constructor(
    private readonly places: PlaceRepository,
    private readonly details: PlaceDetails,
  ) {}

  @Post(':placeId/questions')
  @HttpCode(200)
  @AllowedQuery()
  async ask(@Param('placeId') placeId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['PlaceAnswers']> {
    const { question } = req.body as Schemas['PlaceQuestionInput'];
    if (!UUID_V7.test(placeId)) throw new ProblemException(Problems.notFound());
    const [found, tags, water] = await Promise.all([this.details.read(placeId), this.places.facts(placeId), this.places.water(placeId)]);
    if (found === null) throw new ProblemException(Problems.notFound());
    const facts: Facts = { ...found, tags, water };
    const answers = matchTopics(question).map((topic) => answerTopic(topic, facts));
    if (answers.length > 0) {
      const pick = (unknown: boolean): string[] => answers.filter((a) => (a.status === 'unknown') === unknown).map((a) => a.topic);
      await this.places.recordQuestion(placeId, pick(false), pick(true)).catch(() => {
        this.logger.warn({ event: 'catalog.question_count_failed', placeId });
      });
    }
    res.setHeader('Cache-Control', 'no-store');
    return { placeId, answers, suggestions: answers.length > 0 ? [] : suggestTopics(facts), note: QUESTION_NOTE };
  }
}

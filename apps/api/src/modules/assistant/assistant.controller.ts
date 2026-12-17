// /v1/assistant — operationId parseAssistantQuery, narratePlan (AI-01, AI-02, AI-03). Kimlik (isteğe bağlı), hız
// sınırı (`ai` / anonim `ai-anon`), CSRF ve gövde şeması platform kapılarında; AI kapalı yolu Assistant'ta.
// Yanıtlar kişiye özeldir: `private, no-store` (problem yanıtında `no-store`).
import { Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { AllowedQuery } from '../../platform/query-params.js';
import { Assistant } from './assistant.js';

@Controller('v1/assistant')
export class AssistantController {
  constructor(private readonly assistant: Assistant) {}

  @Post('parse')
  @HttpCode(200)
  @AllowedQuery()
  parse(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Schemas['ParseResult']> {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.assistant.parse(req.principal, req.body as Schemas['ParseInput']);
  }

  @Post('narrate')
  @HttpCode(200)
  @AllowedQuery()
  narrate(@Req() req: Request): Promise<never> {
    return this.assistant.narrate(req.principal, req.body as Schemas['NarrateInput']);
  }
}

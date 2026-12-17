// /v1/assistant — operationId parseAssistantQuery, narratePlan (AI-01, AI-02, AI-03). Kimlik (isteğe bağlı), hız
// sınırı (`ai` / anonim `ai-anon`), CSRF, gövde şeması ve Idempotency-Key biçimi platform kapılarında; AI kapalı yolu
// Assistant ve PlanNarrator'da. Yanıtlar kişiye özeldir: `private, no-store` (problem yanıtında `no-store`).
// Anlatım `text/event-stream` olarak akar (43-api §8): `id` alanı yok, `Last-Event-ID` okunmaz (API-05); vekillerde
// tamponlama kapalı; istemci bağlantıyı kapatınca ai çağrısı iptal edilir. Akış başlamadan dönen hata JSON problemdir.
import { Controller, HttpCode, Inject, Optional, Post, Req, Res } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { PRINCIPAL_RESOLVER, type PrincipalResolver } from '../../platform/access.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { Assistant } from './assistant.js';
import { type NarrationEventName, type NarrationStream, PlanNarrator } from './narrator.js';

@Controller('v1/assistant')
export class AssistantController {
  constructor(
    private readonly assistant: Assistant,
    private readonly narrator: PlanNarrator,
    @Optional() @Inject(PRINCIPAL_RESOLVER) private readonly resolver?: PrincipalResolver,
  ) {}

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
  async narrate(@Req() req: Request, @Res() res: Response): Promise<void> {
    const closed = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) closed.abort();
    });
    const stream: NarrationStream = {
      open: () => {
        res.status(200);
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders();
      },
      // Kesin kapanıştan sonra yazma yok (D2-04): kapanmış yanıta yazmak hata olayı üretir.
      send: (event: NarrationEventName, data: unknown) => {
        if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      },
      comment: () => {
        if (!res.writableEnded) res.write(': keep-alive\n\n');
      },
      end: () => {
        if (!res.writableEnded) res.end();
      },
      signal: closed.signal,
      sessionActive: () => this.sessionActive(req),
      ...(req.idempotencyKey !== undefined ? { idempotencyKey: req.idempotencyKey } : {}),
    };
    await this.narrator.narrate(req.principal, req.body as Schemas['NarrateInput'], stream);
  }

  /** SES-04: akış sürerken çıkış ya da hesap silme olduysa oturum yeniden çözülünce aynı oturum dönmez. */
  private async sessionActive(req: Request): Promise<boolean> {
    const before = req.principal;
    if (before.kind === 'anonymous' || this.resolver === undefined) return true;
    const now = req.headers.authorization !== undefined ? await this.resolver.resolveBearer(req) : await this.resolver.resolve(req);
    return now.kind === before.kind && now.sessionId === before.sessionId && !(now.kind === 'user' && now.pendingDeletion === true);
  }
}

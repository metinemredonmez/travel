// Bütün hatalar application/problem+json olarak döner; beklenmeyen hatada ayrıntı sızdırılmaz (EXC-01).
import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Inject, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { API_CONFIG } from './tokens.js';
import type { ApiConfig } from './config.js';
import { type ProblemInit, ProblemException, Problems, problemBody } from './problem.js';

function fromHttpException(err: HttpException): ProblemInit {
  const status = err.getStatus();
  const response = err.getResponse() as { type?: string } | string;
  if (status === 404) return Problems.notFound();
  if (status === 413) return Problems.payloadTooLarge();
  if (status === 400 && typeof response === 'object' && response.type === 'entity.parse.failed') return Problems.malformedJson();
  if (status === 400) return Problems.malformedJson();
  if (status >= 500) return Problems.internalError();
  return { status, code: 'http-error', title: 'İstek işlenemedi' };
}

@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly logger = new Logger('ProblemFilter');
  private readonly config: ApiConfig;

  constructor(@Inject(API_CONFIG) config: ApiConfig) {
    this.config = config;
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    const requestId = req.requestId ?? 'unknown';

    let init: ProblemInit;
    if (exception instanceof ProblemException) {
      init = exception.init;
    } else if (exception instanceof HttpException) {
      init = fromHttpException(exception);
    } else {
      // Ayrıntı yalnız sunucu logunda; yanıtta yığın izi, SQL ya da sürüm yok.
      this.logger.error({ requestId, err: exception instanceof Error ? exception.message : 'unknown' });
      init = Problems.internalError();
    }

    if (res.headersSent) return;
    for (const [k, v] of Object.entries(init.headers ?? {})) res.setHeader(k, v);
    res.setHeader('Cache-Control', 'no-store');
    res
      .status(init.status)
      .type('application/problem+json')
      .send(JSON.stringify(problemBody(init, requestId, this.config.problemTypeBase)));
  }
}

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

const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const ERROR_CODE = /^[A-Za-z0-9_.-]{1,40}$/;

/**
 * Beklenmeyen hatanın log alanları (denetim D-05; LOG-02, EXC-01). Serbest metin (`message`) yazılmaz: veritabanı
 * ya da bağımlılık hatası kullanıcı girdisini, e-postayı ya da token'ı taşıyabilir. Yalnız hata sınıfı, makine kodu
 * (ör. SQLSTATE `57014`, `ECONNREFUSED`), kısıt adı ve yığının ilk satırının konumu yazılır; hepsi biçimle sınırlı.
 */
export function errorLogFields(exception: unknown): { errClass: string; code?: string; constraint?: string; at?: string } {
  if (typeof exception !== 'object' || exception === null) return { errClass: typeof exception };
  const name = exception instanceof Error ? exception.name : (exception.constructor as { name?: unknown } | undefined)?.name;
  const out: { errClass: string; code?: string; constraint?: string; at?: string } = {
    errClass: typeof name === 'string' && IDENTIFIER.test(name) ? name : 'Error',
  };
  const { code, constraint } = exception as { code?: unknown; constraint?: unknown };
  if (typeof code === 'string' && ERROR_CODE.test(code)) out.code = code;
  if (typeof constraint === 'string' && IDENTIFIER.test(constraint)) out.constraint = constraint;
  let stack = exception instanceof Error && typeof exception.stack === 'string' ? exception.stack : '';
  // Yığının ilk çağrı satırı: yalnız dosya:satır:sütun. Mesaj (çok satırlı olabilir) önce kesilir; içine yazılmış
  // sahte bir "at" satırı konum diye alınmaz.
  if (exception instanceof Error) {
    const head = `${exception.name}: ${exception.message}`;
    stack = stack.startsWith(head) ? stack.slice(head.length) : '';
  }
  const frame = /\n\s+at (?:.*?\()?((?:file:\/\/)?[^\s()]+:\d+:\d+)\)?/.exec(stack)?.[1];
  if (frame !== undefined) out.at = frame.replace(/^.*\/(apps|packages|node_modules)\//, '$1/').slice(0, 160);
  return out;
}

@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly logger = new Logger('ProblemFilter');
  private readonly config: Pick<ApiConfig, 'problemTypeBase'>;

  // api-admin kendi yapılandırmasıyla elle kurar (admin-platform.module).
  constructor(@Inject(API_CONFIG) config: Pick<ApiConfig, 'problemTypeBase'>) {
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
      // Yanıtta yığın izi, SQL ya da sürüm yok; logda da serbest metin yok (D-05), yalnız sınıf, kod ve konum.
      this.logger.error({ requestId, ...errorLogFields(exception) });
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

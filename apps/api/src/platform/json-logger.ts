// Yapılandırılmış JSON log (40 §16.1–16.2, NFR-14; LOG-01, LOG-02; P-08).
// - Her satır tek JSON nesnesi: `ts` (UTC), `level`, `service`, `env`, `context`, varsa `requestId`, `traceId`,
//   `spanId` ve çağıranın alanları. OTel logs sinyali kararlı olmadığından collector bu satırları stdout'tan toplar.
// - İkinci hat maskeleme: alanlar `mask` ile yazılır (sır, e-posta, IBAN, ad, koordinat, serbest metin; LOG-02).
//   Birinci hat çağıranlardır: olaylar yalnız kod, sayı ve kimlik taşır.
// - Yığın izi yalnız `error` düzeyinde ve en çok 4 KiB; mesaj metni de maskelenir.
import type { LoggerService, LogLevel } from '@nestjs/common';
import { mask, scrubText } from './redaction.js';
import { currentRequest, currentTrace } from './request-context.js';

const MAX_STACK = 4096;
const RESERVED = new Set(['ts', 'level', 'service', 'env', 'context', 'requestId', 'traceId', 'spanId']);

export interface JsonLoggerOptions {
  service: 'api' | 'worker' | 'api-admin';
  env: string;
  levels?: LogLevel[];
  /** Testte çıktıyı yakalamak için; varsayılan stdout. */
  write?: (line: string) => void;
}

export class JsonLogger implements LoggerService {
  private readonly levels: Set<LogLevel>;
  private readonly write: (line: string) => void;

  constructor(private readonly opts: JsonLoggerOptions) {
    this.levels = new Set(opts.levels ?? ['error', 'warn', 'log']);
    this.write = opts.write ?? ((line) => process.stdout.write(`${line}\n`));
  }

  log(message: unknown, ...rest: unknown[]): void {
    this.emit('log', message, rest);
  }
  error(message: unknown, ...rest: unknown[]): void {
    this.emit('error', message, rest);
  }
  warn(message: unknown, ...rest: unknown[]): void {
    this.emit('warn', message, rest);
  }
  debug(message: unknown, ...rest: unknown[]): void {
    this.emit('debug', message, rest);
  }
  verbose(message: unknown, ...rest: unknown[]): void {
    this.emit('verbose', message, rest);
  }
  fatal(message: unknown, ...rest: unknown[]): void {
    this.emit('fatal', message, rest);
  }
  setLogLevels(levels: LogLevel[]): void {
    this.levels.clear();
    for (const l of levels) this.levels.add(l);
  }

  private emit(level: LogLevel, message: unknown, rest: unknown[]): void {
    if (!this.levels.has(level)) return;
    // Nest çağrı biçimi: (mesaj, [yığın,] bağlam). Son metin argümanı bağlamdır.
    const args = [...rest];
    const context = typeof args.at(-1) === 'string' ? (args.pop() as string) : undefined;
    const stack = level === 'error' && typeof args[0] === 'string' ? args[0] : undefined;
    const req = currentRequest();
    const trace = currentTrace();
    const line: Record<string, unknown> = {
      ts: new Date().toISOString(),
      level,
      service: this.opts.service,
      env: this.opts.env,
      ...(context ? { context } : {}),
      ...(req ? { requestId: req.requestId } : {}),
      ...(trace ? { traceId: trace.traceId, spanId: trace.spanId } : {}),
    };
    if (message !== null && typeof message === 'object' && !Array.isArray(message) && !(message instanceof Error)) {
      const fields = mask(message) as Record<string, unknown>;
      for (const [k, v] of Object.entries(fields)) if (!RESERVED.has(k)) line[k] = v;
    } else if (message instanceof Error) {
      line.msg = scrubText(message.message);
      line.errorName = message.name;
      if (message.stack) line.stack = scrubText(message.stack).slice(0, MAX_STACK);
    } else {
      line.msg = scrubText(String(message));
    }
    if (stack !== undefined && line.stack === undefined) line.stack = scrubText(stack).slice(0, MAX_STACK);
    let text: string;
    try {
      text = JSON.stringify(line);
    } catch {
      text = JSON.stringify({ ts: line.ts, level, service: this.opts.service, env: this.opts.env, msg: 'log_unserializable' });
    }
    this.write(text);
  }
}

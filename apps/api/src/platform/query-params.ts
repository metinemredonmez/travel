// Sorgu parametreleri kapalı listedir: tanımsız ya da yinelenen parametre 422 (INP-01, 43-api §5).
// Böylece rastgele parametreyle önbellek atlatma ve beklenmeyen girdi yolu kapanır.
import { type CanActivate, type ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { type FieldError, ProblemException, Problems } from './problem.js';

const ALLOWED_QUERY = 'travel:allowed-query';

/** Bu uçta kabul edilen sorgu parametreleri (spec'teki `in: query` listesi). */
export const AllowedQuery = (...names: string[]) => SetMetadata(ALLOWED_QUERY, names);

@Injectable()
export class QueryParamsGuard implements CanActivate {
  private readonly reflector: Reflector;

  constructor(reflector: Reflector) {
    this.reflector = reflector;
  }

  canActivate(context: ExecutionContext): boolean {
    const allowed = this.reflector.getAllAndOverride<string[] | undefined>(ALLOWED_QUERY, [
      context.getHandler(),
      context.getClass(),
    ]);
    // Bildirimi olmayan uç da parametre kabul etmez (varsayılan kapalı).
    const allow = new Set(allowed ?? []);
    const req = context.switchToHttp().getRequest<Request>();
    const params = new URL(req.originalUrl, 'http://internal').searchParams;
    const errors: FieldError[] = [];
    for (const name of new Set(params.keys())) {
      const pointer = `#/query/${name}`;
      if (!allow.has(name)) {
        errors.push({ pointer, code: 'unknown_field', detail: 'Bu parametre bu istekte kullanılamaz.' });
      } else if (params.getAll(name).length > 1) {
        errors.push({ pointer, code: 'duplicate_parameter', detail: 'Bu parametre yalnız bir kez gönderilebilir.' });
      }
      // Boş karakter (NUL) veritabanında saklanamaz ve aranamaz: sorguya ulaşmadan 422 (INP-04).
      if (params.getAll(name).some((v) => v.includes('\0'))) {
        errors.push({ pointer, code: 'format', detail: 'Değer geçersiz karakter içeriyor.' });
      }
      if (errors.length >= 50) break;
    }
    if (errors.length > 0) throw new ProblemException(Problems.validationFailed(errors));
    return true;
  }
}

// İstemci API'sinin `Idempotency-Key` kapısı (BUS-02). Kayıt ve yanıt saklama idempotency.ts'te; api-admin aynı çekirdeği
// kendi kapısıyla kullanır (admin-access.ts), istemci operasyon tablosunu yüklemez.
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { parseIdempotencyKey } from './idempotency.js';
import { operationFor } from './rate-limit.js';

/**
 * Spec'te `x-idempotency: required` olan uçta başlık yoksa iş mantığına girmeden 400 döner.
 * Geçerli anahtar `req.idempotencyKey` alanına yazılır; denetleyici `Idempotency.run` ile kullanır.
 */
@Injectable()
export class IdempotencyKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const op = operationFor(req);
    if (!op || op.idempotency === 'none') return true;
    const key = parseIdempotencyKey(req.headers['idempotency-key'], op.idempotency === 'required');
    if (key !== undefined) req.idempotencyKey = key;
    return true;
  }
}

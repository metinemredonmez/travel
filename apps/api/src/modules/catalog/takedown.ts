// Acil yayından kaldırma (ADM-06 AC2; İL-01; 12-legal: Bakanlık uyarısında yasal süre 24 saat, hedef 1 saat).
// Admin paneli (api-admin) gelene kadar operatör komutuyla çalışır (cli/place-takedown.ts; runbook docs/55 §2).
// Kaldırma güvenli yöndür: tek kişiyle yapılır, dört göz gerekmez. Yeniden yayın dört göz ister ve burada yoktur.
// Durum, `place.unpublished` olayı (plan kartları ve organizatör bildirimi, GRP-08) ve denetim kaydı aynı işlemde.
// Yayın görünümü durumu okuma anında süzer; istemci önbelleği en çok 5 dakika + 60 saniye eski kalabilir.
import { sql } from 'kysely';
import { AuditRecorder } from '../../platform/audit.js';
import type { Db } from '../../platform/database.js';
import { Outbox } from '../../platform/outbox.js';

export const TAKEDOWN_REASONS = ['official_notice', 'report', 'license_invalid', 'closed', 'ops'] as const;
export type TakedownReason = (typeof TAKEDOWN_REASONS)[number];

/** Evrak ya da KEP numarası gibi bir başvuru: kişi adı, e-posta ya da telefon yazılmaz (denetim kaydına gider). */
const REFERENCE = /^[A-Za-z0-9][A-Za-z0-9 ._/#-]{1,59}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface TakedownInput {
  placeId: string;
  reason: TakedownReason;
  reference: string;
}

export type TakedownResult =
  | { outcome: 'suspended'; eventId: string }
  | { outcome: 'not_published'; status: string }
  | { outcome: 'not_found' };

export function validateTakedown(input: TakedownInput): string[] {
  const errors: string[] = [];
  if (!UUID.test(input.placeId)) errors.push('--place bir UUID olmalı');
  if (!(TAKEDOWN_REASONS as readonly string[]).includes(input.reason)) errors.push(`--reason şunlardan biri: ${TAKEDOWN_REASONS.join(', ')}`);
  if (!REFERENCE.test(input.reference)) errors.push('--ref 2–60 karakter; harf, rakam, boşluk ve . _ / # - (kişisel veri yazılmaz)');
  return errors;
}

export async function takedownPlace(db: Db, input: TakedownInput): Promise<TakedownResult> {
  const errors = validateTakedown(input);
  if (errors.length > 0) throw new Error(errors.join('; '));
  return db.transaction().execute(async (trx) => {
    const place = await trx
      .updateTable('catalog.place')
      .set({
        status: 'suspended',
        suspended_at: sql<Date>`now()`,
        suspension_reason: input.reason,
        updated_at: sql<Date>`now()`,
        version: sql<number>`version + 1`,
      })
      .where('id', '=', input.placeId)
      .where('status', '=', 'published')
      .returning('id')
      .executeTakeFirst();
    if (!place) {
      const row = await trx.selectFrom('catalog.place').select('status').where('id', '=', input.placeId).executeTakeFirst();
      return row ? { outcome: 'not_published', status: row.status } : { outcome: 'not_found' };
    }
    const eventId = await new Outbox().add(trx, 'place.unpublished', place.id, { placeId: place.id, reason: input.reason });
    await new AuditRecorder().record(trx, {
      actor: { kind: 'system' },
      action: 'catalog.place.takedown',
      object: { type: 'place', id: place.id },
      outcome: 'success',
      reason: `${input.reason}: ${input.reference}`,
      before: { status: 'published' },
      after: { status: 'suspended', suspensionReason: input.reason, via: 'cli' },
    });
    return { outcome: 'suspended', eventId };
  });
}

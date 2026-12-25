// `platform.admin_iys_deliveries` satırının panel görünümü (0087): liste ve komut yanıtı aynı biçimi verir.
import type { AdminSchemas as Schemas } from '@travel/contract';

export interface IysRow {
  id: string;
  decision_seq: string;
  decision: 'granted' | 'withdrawn';
  source: 'account' | 'waitlist' | 'link';
  message_ref: string | null;
  channel: 'web' | 'mobile';
  to_masked: string | null;
  iys_status: 'pending' | 'synced' | 'failed' | 'not_applicable';
  decided_at: Date;
  synced_at: Date | null;
  attempts: number;
  held: boolean;
  waiting_behind: number;
  void_requested_by: string | null;
  void_requested_name: string | null;
  void_requested_at: Date | null;
  void_reason: string | null;
}

export function iysView(x: IysRow): Schemas['IysDelivery'] {
  // Kapanan talep satırda kalır (kim istedi, kim onayladı); yalnız elle çözüm bekleyen kararınki açıktır.
  const open = x.held && x.void_requested_by !== null && x.void_requested_at !== null && x.void_reason !== null;
  return {
    id: x.id,
    decision: x.decision,
    source: x.source,
    messageRef: x.message_ref,
    channel: x.channel,
    toMasked: x.to_masked,
    status: x.iys_status,
    decidedAt: x.decided_at.toISOString(),
    syncedAt: x.synced_at?.toISOString() ?? null,
    attempts: x.attempts,
    needsDecision: x.held,
    waitingBehind: x.waiting_behind,
    voidRequest: open
      ? { requestedBy: x.void_requested_by as string, requestedByName: x.void_requested_name ?? '', requestedAt: (x.void_requested_at as Date).toISOString(), reason: x.void_reason as string }
      : null,
  };
}

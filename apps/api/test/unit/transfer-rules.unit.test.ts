// "Gönderdim / Aldım / Almadım" geçiş tablosu (LED-03; PRD Ek A.2): kim, hangi durumdan, hangi duruma. Saf fonksiyon.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type TransferAction, transferTransition } from '../../src/modules/ledger/transfers.js';

const STATUSES = ['marked_sent', 'confirmed', 'disputed', 'cancelled'] as const;
const ACTIONS: TransferAction[] = ['confirm', 'dispute', 'cancel', 'mark-sent'];

test('geçişler: onay ve itiraz yalnız alacaklı ve yalnız `marked_sent`ten; geri alma borçlu, `marked_sent` ya da `disputed`ten; yeniden işaretleme borçlu, yalnız `disputed`ten', () => {
  const debtor = { isDebtor: true, isCreditor: false };
  const creditor = { isDebtor: false, isCreditor: true };
  const allowed = new Set<string>();
  for (const action of ACTIONS) {
    for (const status of STATUSES) {
      for (const [who, me] of [['debtor', debtor], ['creditor', creditor]] as const) {
        const r = transferTransition(action, status, me);
        if (r.ok) allowed.add(`${who} ${action} ${status}→${r.to}`);
      }
    }
  }
  assert.deepEqual([...allowed].sort(), [
    'creditor confirm marked_sent→confirmed',
    'creditor dispute marked_sent→disputed',
    'debtor cancel disputed→cancelled',
    'debtor cancel marked_sent→cancelled',
    'debtor mark-sent disputed→marked_sent',
  ]);
});

test('karar sırası: yanlış taraf durumdan önce 403; doğru taraf yanlış durumda 409; son durumlardan (onaylı, iptal) çıkış yok', () => {
  const stranger = { isDebtor: false, isCreditor: false };
  for (const action of ACTIONS) for (const status of STATUSES) assert.deepEqual(transferTransition(action, status, stranger), { ok: false, reason: 'forbidden' });
  assert.deepEqual(transferTransition('confirm', 'confirmed', { isDebtor: false, isCreditor: true }), { ok: false, reason: 'invalid-state' });
  assert.deepEqual(transferTransition('cancel', 'confirmed', { isDebtor: true, isCreditor: false }), { ok: false, reason: 'invalid-state' });
  assert.deepEqual(transferTransition('mark-sent', 'cancelled', { isDebtor: true, isCreditor: false }), { ok: false, reason: 'invalid-state' });
  assert.deepEqual(transferTransition('confirm', 'marked_sent', { isDebtor: true, isCreditor: false }), { ok: false, reason: 'forbidden' });
});

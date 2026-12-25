// Mobil push (NOT-03): push alan türler PRD §11 tablosuyla aynı; metinde kişisel veri yok; kapalı taşıyıcıda iş ve
// gönderim yok; dosya taşıyıcısı tek dosya yazar (yalnız sahibi okur). Dışarıya istek yok.
import assert from 'node:assert/strict';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PUSH_TEXTS } from '../../src/modules/notifications/notice-text.js';
import { PushDispatcher } from '../../src/modules/notifications/push-dispatcher.js';
import { PushSendHandler } from '../../src/modules/notifications/push-send.handler.js';
import { DisabledPushTransport, FilePushTransport, PushTransportError, pushTransport } from '../../src/modules/notifications/push-transport.js';
import type { Outbox } from '../../src/platform/outbox.js';
import type { JobRegistry } from '../../src/platform/worker/jobs.js';
import { testMonitor } from '../support/integrations.js';

const N = '0190a000-0000-7000-8000-00000000000c';
const D = '0190a000-0000-7000-8000-00000000000d';

test('push metinleri: PRD §11 "Push (S)" sütunu; sabit, kısa, tek satır; tutar, saat ve tarih yok', () => {
  assert.deepEqual(Object.keys(PUSH_TEXTS).sort(), [
    'booking_deadline',
    'decision_locked',
    'decision_reopened',
    'member_joined',
    'member_merge_requested',
    'nature_alert',
    'place_relisted',
    'place_unpublished',
    'poll_closing_soon',
    'poll_opened',
    'rsvp_confirmation_requested',
    'transfer_confirmed',
    'transfer_disputed',
    'transfer_marked_sent',
    'weather_alert',
  ]);
  for (const [type, t] of Object.entries(PUSH_TEXTS)) {
    assert.ok(t && t.title.length >= 1 && t.title.length <= 40 && t.body.length >= 1 && t.body.length <= 120, type);
    assert.doesNotMatch(`${t.title} ${t.body}`, /[\r\n]|₺|\bTL\b|\d{2}:\d{2}|\d{4}|%/, `${type}: tutar, saat, tarih ya da satır sonu`);
  }
});

test('push kapalı (sağlayıcı seçilmedi): dağıtım olay yazmaz, iş gönderim yapmaz; veritabanına dokunulmaz', async () => {
  const off = pushTransport({ transport: 'none' });
  assert.ok(off instanceof DisabledPushTransport && !off.enabled);
  await assert.rejects(off.send(), PushTransportError);
  const outbox = { add: () => assert.fail('olay yazılmamalı') } as unknown as Outbox;
  assert.equal(await new PushDispatcher(off, outbox).enqueue(null as never, [{ id: N, recipient_user_id: D, type: 'poll_opened' }]), 0);
  const registry = { register: () => undefined } as unknown as JobRegistry;
  const handler = new PushSendHandler(null as never, registry, off, testMonitor());
  assert.equal(await handler.send({ notificationId: N, deviceId: D }), 'disabled');
  await assert.rejects(handler.send({ notificationId: 'x', deviceId: D }), /invalid_job_data/);
});

test('dosya taşıyıcısı (local/ci): ileti başına tek dosya, yalnız sahibi okur; ikinci gönderim yinelenen; biçimsiz kimlik reddedilir', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'push-'));
  try {
    const t = pushTransport({ transport: 'file', dir: join(dir, 'out') });
    assert.ok(t instanceof FilePushTransport && t.enabled);
    const message = {
      id: `${N}-${D}`,
      provider: 'expo' as const,
      token: 'ExponentPushToken[abc]',
      title: 'Oylama açıldı',
      body: 'Planında yeni bir oylama açıldı. Oyunu ver.',
      data: { notificationId: N, tripId: null, type: 'poll_opened' },
    };
    assert.deepEqual(await t.send(message), { outcome: 'sent', duplicate: false });
    assert.deepEqual(await t.send(message), { outcome: 'sent', duplicate: true });
    const file = join(dir, 'out', `${N}-${D}.json`);
    // Mod ve içerik aynı açık tanıtıcıdan okunur (denetimle kullanım arasında dosya değişemez).
    const fh = await open(file, 'r');
    const [mode, content] = await Promise.all([fh.stat().then((s) => s.mode & 0o777), fh.readFile('utf8')]).finally(() => fh.close());
    assert.equal(mode, 0o600);
    assert.deepEqual(JSON.parse(content), {
      to: message.token,
      provider: 'expo',
      title: message.title,
      body: message.body,
      data: message.data,
    });
    await assert.rejects(t.send({ ...message, id: '../x' }), /invalid_message_id/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

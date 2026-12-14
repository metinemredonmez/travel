// Davet token'ı, OG imzası, hassas idempotency yanıtının zarfı ve davet uçlarının kaba kapısı (GRP-02; AUT-03,
// KEY-01, AZ-01; 41 §9.2).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import type { TripRole, TripStatus } from '../../src/platform/database.js';
import { EnvelopeKey } from '../../src/platform/envelope.js';
import { openResponse, sealResponse } from '../../src/platform/idempotency.js';
import { hashInviteToken, INVITE_TOKEN_PATTERN, InviteOgSigner, inviteUrl, issueInviteToken } from '../../src/modules/trips/invite-token.js';
import { checkGate, TRIP_ROLES, TRIP_STATUSES } from '../../src/modules/trips/policy.js';

const OG_SIG = /^[A-Za-z0-9_-]{16,64}$/;
const ID = '01938a2e-8888-7aaa-8bbb-000000000070';

test('davet token\'ı: 256 bit base64url, yol biçimine uyar; hash token metninin SHA-256\'sı (AC1)', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 200; i += 1) {
    const { token, hash } = issueInviteToken();
    assert.equal(token.length, 43);
    assert.match(token, INVITE_TOKEN_PATTERN);
    assert.equal(Buffer.from(token, 'base64url').length, 32);
    assert.deepEqual(hash, createHash('sha256').update(token, 'utf8').digest());
    assert.equal(hash.length, 32);
    seen.add(token);
  }
  assert.equal(seen.size, 200, 'token tekrar etmez');
  // Aynı baytlara çözülen farklı yazım ayrı hash'e düşer: tek yazım, tek kayıt.
  const { token } = issueInviteToken();
  const last = token.at(-1) as string;
  const alt = token.slice(0, -1) + (last === 'A' ? 'B' : 'A');
  assert.notDeepEqual(hashInviteToken(alt), hashInviteToken(token));
  assert.equal(inviteUrl('https://ornek.app', token), `https://ornek.app/j/${token}`);
  for (const bad of ['', 'a'.repeat(21), 'a'.repeat(65), 'abc+def/ghi=jklmnopqrstu', 'ab cd'.repeat(6)]) {
    assert.equal(INVITE_TOKEN_PATTERN.test(bad), false, bad);
  }
});

test('OG imzası: davet kimliği ve plan sürümüne bağlı, token içermez, anahtar amaca özel (AC5, KEY-01)', () => {
  const signer = new InviteOgSigner('r'.repeat(32));
  const sig = signer.sign(ID, 3);
  assert.match(sig, OG_SIG);
  assert.equal(sig, signer.sign(ID, 3), 'belirlenimci');
  assert.equal(signer.verify(ID, 3, sig), true);
  assert.equal(signer.verify(ID, 4, sig), false, 'plan sürümü değişince imza değişir');
  assert.equal(signer.verify('01938a2e-8888-7aaa-8bbb-000000000071', 3, sig), false);
  assert.equal(signer.verify(ID, 3, `${sig}A`), false);
  assert.equal(signer.verify(ID, 3, sig.slice(0, -1) + (sig.at(-1) === 'A' ? 'B' : 'A')), false);
  assert.notEqual(new InviteOgSigner('s'.repeat(32)).sign(ID, 3), sig, 'başka anahtar başka imza');
  const url = signer.url('https://ornek.app', ID, 3);
  assert.equal(url, `https://ornek.app/og/invites/${ID}.${sig}.png`);
  assert.equal(url.includes('/j/'), false);
});

test('hassas idempotency yanıtı: zarf şifreli, yalnız aynı bağlam ve anahtar sürümüyle açılır (41 §9.2)', () => {
  const key = new EnvelopeKey('k'.repeat(32), 'idempotency.response', 1);
  const { token } = issueInviteToken();
  const body = { id: ID, token, url: `https://ornek.app/j/${token}` };
  const aad = `platform.idempotency_key|user|${ID}|k-0123456789abcdef|/v1/trips/{tripId}/invites`;
  const blob = sealResponse(key, body, aad);
  assert.equal(blob.includes(Buffer.from(token)), false, 'düz token saklanmaz');
  assert.deepEqual(openResponse(key, blob, aad), body);
  assert.throws(() => openResponse(key, blob, aad.replace('|user|', '|guest|')), /invalid_ciphertext/);
  const tampered = Buffer.from(blob);
  tampered[tampered.length - 1] = (tampered[tampered.length - 1] as number) ^ 1;
  assert.throws(() => openResponse(key, tampered, aad), /invalid_ciphertext/);
  assert.throws(() => openResponse(new EnvelopeKey('k'.repeat(32), 'idempotency.response', 2), blob, aad), /key_version_mismatch/);
  assert.throws(() => openResponse(new EnvelopeKey('k'.repeat(32), 'email_outbox.secret', 1), blob, aad), /invalid_ciphertext/);
  assert.throws(() => openResponse(key, blob.subarray(0, 5), aad), /biçimi|kısa/);
});

test('davet uçlarının kaba kapısı: yalnız organizatörler; üretim yalnız açık planlarda (PRD §6.2, §6.3)', () => {
  const cases: [string, readonly TripRole[], readonly TripStatus[]][] = [
    ['createInvite', ['organizer', 'co_organizer'], ['draft', 'planning', 'decided']],
    ['listInvites', ['organizer', 'co_organizer'], TRIP_STATUSES],
    ['revokeInvite', ['organizer', 'co_organizer'], TRIP_STATUSES],
  ];
  for (const [operationId, roles, states] of cases) {
    for (const role of TRIP_ROLES) {
      for (const status of TRIP_STATUSES) {
        const r = checkGate(operationId, role, status);
        const expected = !roles.includes(role) ? 'forbidden' : !states.includes(status) ? 'invalid-state' : 'ok';
        assert.equal(r.ok ? 'ok' : r.reason, expected, `${operationId} ${role} ${status}`);
      }
    }
  }
});

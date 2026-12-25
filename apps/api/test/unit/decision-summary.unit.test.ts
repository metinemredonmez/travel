// Grup kararı özeti (PRD AI-04 AC1; 42 §3 UC-3): olgular yalnız sayı ve kimlik, şablon, yer tutucu doldurma ve
// ikinci denetim, ai yanıt zarfı, servis akışı (bayrak, önbellek, bütçe, her başarısızlıkta şablon).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AiServiceUnavailable, type AiServiceClient, type AiUsage, type BudgetReservation } from '../../src/modules/assistant/ai-client.js';
import {
  buildDecisionSummary,
  checkSummary,
  readSummaryEnvelope,
  renderSummarySentence,
  templateNumbersOk,
} from '../../src/modules/assistant/decision-summary.js';
import { DecisionSummarizer } from '../../src/modules/assistant/decision-summarizer.js';
import type { AssistantDecisionDigest, AssistantTripDecisions } from '../../src/modules/assistant/ports.js';
import type { Principal } from '../../src/platform/access.js';
import type { Db } from '../../src/platform/database.js';
import { FeatureFlags } from '../../src/platform/feature-flags.js';
import type { KvCache } from '../../src/platform/kv-cache.js';
import { ProblemException } from '../../src/platform/problem.js';
import { fakeBudget } from '../support/fake-budget.js';

const DIGEST: AssistantDecisionDigest = {
  aiEnabled: true,
  members: 8,
  date: { status: 'open', leaders: [{ label: '15–16 Mayıs', yes: 6, maybe: 1, no: 0 }] },
  plan: { status: 'closed', leaders: [{ label: 'Göl Evi 7 (kurgusal)', points: 21, firstChoices: 4 }] },
};
const GOOD = [
  'Tarih oylamasında {{D:d1}} önde: {{N:members}} kişiden {{N:d1.yes}} kişi uygun diyor.',
  'Kapanan plan oylamasında {{C:c1}} {{N:c1.points}} puanla öne çıktı.',
];
const META = { promptVersion: 'summary-1.abcdef123456', model: 'scripted', usage: { inputTokens: 120, outputTokens: 40, cacheReadTokens: 0, cacheWriteTokens: 0, llmCalls: 1 } };
const USER: Principal = { kind: 'user', userId: '01938a30-0000-7000-8000-000000000001', sessionId: 's1' } as unknown as Principal;

test('olgular yalnız sayı ve kısa kimlik; etiket ve ad LLM\'e gitmez; şablon aynı bilgiyi verir', () => {
  const b = buildDecisionSummary(DIGEST);
  assert.deepEqual(b.facts, {
    members: 8,
    date: { status: 'open', leaders: [{ id: 'd1', yes: 6, maybe: 1, no: 0 }] },
    plan: { status: 'closed', leaders: [{ id: 'c1', points: 21, firstChoices: 4 }] },
  });
  const wire = JSON.stringify(b.facts);
  assert.ok(!wire.includes('Mayıs') && !wire.includes('Göl'));
  assert.equal(
    b.template,
    'Tarih oylamasında öndeki seçenek 15–16 Mayıs: 8 kişiden 6 kişi uygun diyor. Kapanan plan oylamasında Göl Evi 7 (kurgusal) 21 puanla önde.',
  );
  assert.ok(templateNumbersOk(b));
  // Eşitlik, oy yok ve oylama yok.
  const tie = buildDecisionSummary({
    aiEnabled: true,
    members: 5,
    date: { status: 'open', leaders: [{ label: '1–2 Mayıs', yes: 3, maybe: 0, no: 1 }, { label: '8–9 Mayıs', yes: 3, maybe: 0, no: 1 }] },
    plan: { status: 'open', leaders: [] },
  });
  assert.equal(tie.template, 'Tarih oylamasında 1–2 Mayıs ve 8–9 Mayıs eşit durumda: her birine 3 kişi uygun diyor. Plan oylamasında henüz oy yok.');
  assert.equal(tie.facts?.plan, null);
  assert.ok(templateNumbersOk(tie));
  const none = buildDecisionSummary({ aiEnabled: true, members: 3, date: null, plan: null });
  assert.equal(none.facts, null);
  assert.equal(none.template, 'Bu planda henüz oylama yok.');
});

test('doldurma ve ikinci denetim: sayı toleransı 0, etiketteki rakam sayılmaz, iddia ve yasak sözcük reddedilir', () => {
  const b = buildDecisionSummary(DIGEST);
  assert.deepEqual(checkSummary(GOOD, b), {
    texts: ['Tarih oylamasında 15–16 Mayıs önde: 8 kişiden 6 kişi uygun diyor.', 'Kapanan plan oylamasında Göl Evi 7 (kurgusal) 21 puanla öne çıktı.'],
    reasons: [],
  });
  assert.equal(renderSummarySentence('{{D:d2}} önde.', b), null);
  assert.equal(renderSummarySentence('{{N:secret}} kişi.', b), null);
  assert.equal(renderSummarySentence('{{D:d1}} önde {x}.', b), null);
  const cases: [string, string][] = [
    ['{{D:d1}} önde: 7 kişi uygun diyor.', 'NUMERIC_MISMATCH'],
    ['{{D:d1}} önde: altı kişi uygun diyor.', 'NUMERIC_MISMATCH'],
    ['{{C:c1}} oylamayı kazandı.', 'FORBIDDEN_TERM'],
    ['Tarih {{D:d1}} olarak kesinleşti.', 'FORBIDDEN_TERM'],
    ['{{C:c1}} için hemen rezervasyon yapın.', 'FORBIDDEN_TERM'],
    ['{{D:d1}} önde.', ''],
  ];
  for (const [sentence, reason] of cases) {
    const out = checkSummary([sentence], b);
    assert.deepEqual(out.reasons, reason === '' ? [] : [reason], sentence);
  }
  assert.deepEqual(checkSummary(['{{D:d9}} önde.'], b).reasons, ['UNKNOWN_FACT_REF']);
});

test('ai yanıt zarfı bütünüyle doğrulanır', () => {
  assert.equal(readSummaryEnvelope({ status: 'ok', sentences: GOOD, ...META })?.status, 'ok');
  const rejected = readSummaryEnvelope({ status: 'rejected', rejection: { layer: 'S5', reasons: ['FORBIDDEN_TERM'], sentenceIndex: 1 }, ...META });
  assert.equal(rejected?.status, 'rejected');
  for (const bad of [
    null,
    [],
    { status: 'ok', sentences: GOOD, ...META, extra: 1 },
    { status: 'ok', sentences: [...GOOD, GOOD[0]], ...META },
    { status: 'ok', sentences: GOOD, ...META, promptVersion: 'narrate-1.x' },
    { status: 'ok', sentences: GOOD, ...META, model: 'bad model' },
    { status: 'rejected', rejection: { layer: 'V5', reasons: ['FORBIDDEN_TERM'], sentenceIndex: 0 }, ...META },
    { status: 'rejected', rejection: { layer: 'S5', reasons: ['Ayşe'], sentenceIndex: 0 }, ...META },
    { status: 'rejected', rejection: { layer: 'S5', reasons: ['FORBIDDEN_TERM'], sentenceIndex: 5 }, ...META },
  ]) {
    assert.equal(readSummaryEnvelope(bad), null, JSON.stringify(bad));
  }
});

// --- Servis --------------------------------------------------------------------------------------------------

class FakeKv {
  data = new Map<string, string>();
  get(k: string) {
    return Promise.resolve(this.data.get(k) ?? null);
  }
  set(k: string, v: string) {
    this.data.set(k, v);
    return Promise.resolve();
  }
  setIfAbsent(k: string, v: string) {
    if (this.data.has(k)) return Promise.resolve(false);
    this.data.set(k, v);
    return Promise.resolve(true);
  }
  delete(k: string) {
    this.data.delete(k);
    return Promise.resolve();
  }
}

function flags(on: string[]): FeatureFlags {
  const rows = on.map((key) => ({ key, enabled: true }));
  const db = { selectFrom: () => ({ select: () => ({ execute: () => Promise.resolve(rows) }) }) };
  return new FeatureFlags(db as unknown as Db);
}

type Reply = unknown;

type Saved = { id: string; text: string; trip: string; digest: string; model: string; promptVersion: string; inputSummary: string; costMicros: number; requester: string; withdrawn?: boolean };

function harness(
  o: {
    reply?: Reply;
    on?: string[];
    configured?: boolean;
    budget?: 'reserved' | 'denied' | 'price_missing' | 'unavailable';
    digest?: AssistantDecisionDigest;
    kv?: FakeKv;
    optedOut?: boolean;
    /** Plan için AI kayıt anında kapanmış gibi (yarış). */
    recordRefused?: boolean;
    saved?: Saved[];
  } = {},
) {
  const calls: { facts: unknown; reservation: BudgetReservation }[] = [];
  const ledger = { reserves: [] as string[], settles: [] as { status: string; usage?: AiUsage; code?: string }[] };
  const ai = {
    configured: o.configured ?? true,
    summarize: (facts: unknown, reservation: BudgetReservation) => {
      calls.push({ facts, reservation });
      const r = o.reply ?? { status: 'ok', sentences: GOOD, ...META };
      return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
    },
  } as unknown as AiServiceClient;
  const reads: string[] = [];
  const saved: Saved[] = o.saved ?? [];
  const decisions: AssistantTripDecisions = {
    digest: (_p, tripId) => {
      reads.push(tripId);
      return Promise.resolve(o.digest ?? DIGEST);
    },
    recorded: (_p, tripId, _f, digest) => {
      const hit = saved.find((x) => x.trip === tripId && x.digest === digest);
      return Promise.resolve(hit ? { id: hit.id, text: hit.text, withdrawn: hit.withdrawn === true } : null);
    },
    record: (p, tripId, a) => {
      if (o.recordRefused) return Promise.resolve(null);
      const row: Saved = {
        id: `01938a50-0000-7000-8000-${String(saved.length + 1).padStart(12, '0')}`,
        text: a.text,
        trip: tripId,
        digest: a.factsDigest,
        model: a.model,
        promptVersion: a.promptVersion,
        inputSummary: a.inputSummary,
        costMicros: a.costMicros,
        requester: p.kind,
      };
      saved.push(row);
      return Promise.resolve({ id: row.id, text: row.text });
    },
  };
  const kv = o.kv ?? new FakeKv();
  const s = new DecisionSummarizer(
    flags(o.on ?? ['ai.enabled', 'ai.summary.enabled']),
    decisions,
    ai,
    kv as unknown as KvCache,
    fakeBudget(o.budget ?? 'reserved', ledger, { optedOut: o.optedOut ?? false, costMicros: 321 }),
  );
  return { s, calls, ledger, reads, kv, saved };
}

const TRIP = '01938a40-4444-7aaa-8bbb-000000000001';

test('AI açık: doğrulanmış metin, bütçe ok ile kapanır, aynı oy durumu önbellekten (LLM ve rezervasyon yok)', async () => {
  const h = harness();
  const out = await h.s.summarize(USER, TRIP);
  assert.deepEqual(out, {
    source: 'ai',
    text: 'Tarih oylamasında 15–16 Mayıs önde: 8 kişiden 6 kişi uygun diyor. Kapanan plan oylamasında Göl Evi 7 (kurgusal) 21 puanla öne çıktı.',
    reason: null,
    actionId: h.saved[0]?.id,
  });
  assert.deepEqual(h.ledger.reserves, ['summary']);
  assert.deepEqual(h.ledger.settles.map((x) => x.status), ['ok']);
  assert.ok(!JSON.stringify(h.calls[0]!.facts).includes('Mayıs'));
  const cached = await h.s.summarize(USER, TRIP);
  assert.equal(cached.source, 'ai');
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.ledger.reserves, ['summary']);
  // Önbellekte değer ve ad yok: yalnız yer tutuculu cümleler.
  const stored = [...h.kv.data.entries()].find(([k]) => k.startsWith('aisum:c:'))![1];
  assert.ok(!stored.includes('Mayıs') && !stored.includes('Göl') && stored.includes('{{D:d1}}'));
  assert.ok(![...h.kv.data.keys()].some((k) => k.startsWith('aisum:lock:')));
});

test('şablon yolları: bayrak kapalı, oy yok, servis yok, fiyat yok, bütçe dolu; hiçbirinde LLM çağrılmaz', async () => {
  for (const [opts, reason, reserves] of [
    [{ on: ['ai.enabled'] }, 'disabled', []],
    [{ on: [] }, 'disabled', []],
    [{ digest: { ...DIGEST, aiEnabled: false } }, 'disabled', []],
    [{ optedOut: true }, 'disabled', []],
    [{ digest: { members: 3, date: { status: 'open', leaders: [] }, plan: null } }, 'no_votes', []],
    [{ configured: false }, 'unavailable', []],
    [{ budget: 'price_missing' }, 'unavailable', ['summary']],
    [{ budget: 'unavailable' }, 'unavailable', ['summary']],
    [{ budget: 'denied' }, 'budget_exhausted', ['summary']],
  ] as const) {
    const h = harness(opts as Parameters<typeof harness>[0]);
    const out = await h.s.summarize(USER, TRIP);
    assert.equal(out.source, 'template', reason);
    assert.equal(out.reason, reason);
    assert.equal(out.actionId, null, reason);
    assert.equal(h.saved.length, 0, 'şablon kayda yazılmaz');
    assert.equal(h.calls.length, 0, reason);
    assert.deepEqual(h.ledger.reserves, reserves, reason);
    assert.equal(h.reads.length, 1, 'yetki her durumda trips okumasında');
  }
});

test('ai hatası, ret ve ikinci denetim şablona döner; defter her durumda kapanır', async () => {
  const usage: AiUsage = { inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, llmCalls: 1 };
  for (const [reply, reason, status, code] of [
    [{ status: 'rejected', rejection: { layer: 'S5', reasons: ['FORBIDDEN_TERM'], sentenceIndex: 0 }, ...META }, 'validation_failed', 'rejected_output', 's5_forbidden_term'],
    [{ status: 'ok', sentences: ['{{D:d1}} önde: 7 kişi uygun diyor.'], ...META }, 'validation_failed', 'rejected_output', 'r_numeric_mismatch'],
    [{ status: 'ok', sentences: GOOD, ...META, model: 'other' }, 'ai_error', 'error', 'model_mismatch'],
    [{ nope: true }, 'ai_error', 'unknown', 'response_shape'],
    [new AiServiceUnavailable('timeout'), 'ai_timeout', 'timeout', 'timeout'],
    [new AiServiceUnavailable('unavailable', 502, 'refusal', usage), 'content_filter', 'error', 'refusal'],
    [new AiServiceUnavailable('unavailable', 503, undefined, undefined, true), 'ai_error', 'released', 'http_503'],
  ] as const) {
    const h = harness({ reply });
    const out = await h.s.summarize(USER, TRIP);
    assert.deepEqual([out.source, out.reason], ['template', reason], JSON.stringify(reply));
    assert.deepEqual(h.ledger.settles.map((x) => [x.status, x.code]), [[status, code]], JSON.stringify(reply));
    assert.ok(![...h.kv.data.keys()].some((k) => k.startsWith('aisum:c:')), 'başarısız sonuç önbelleğe yazılmaz');
  }
});

test('aynı aktör ve plan için aynı anda tek çağrı: ikincisi 429', async () => {
  const kv = new FakeKv();
  const h = harness({ kv });
  const actorLock = `aisum:lock:u-${(USER as { userId: string }).userId}:${TRIP}`;
  kv.data.set(actorLock, '1');
  await assert.rejects(h.s.summarize(USER, TRIP), (e: unknown) => e instanceof ProblemException && e.init.status === 429);
  assert.equal(h.calls.length, 0);
  assert.deepEqual(h.ledger.reserves, []);
});

test('AI işlem kaydı (BE-A G-02): AI metni kayda yazılır (model, istem sürümü, maskeli girdi, maliyet); aynı oy durumu kayıttan döner (LLM yok); etiket değişince yeni kayıt; plan kayıt anında AI\'yı kapattıysa şablon', async () => {
  const h = harness();
  const first = await h.s.summarize(USER, TRIP);
  assert.equal(h.saved.length, 1);
  const row = h.saved[0]!;
  assert.equal(first.actionId, row.id);
  assert.deepEqual(
    { model: row.model, promptVersion: row.promptVersion, costMicros: row.costMicros, inputSummary: row.inputSummary },
    { model: 'scripted', promptVersion: META.promptVersion, costMicros: 321, inputSummary: '8 kişi; tarih oylaması açık, öndeki 1 seçenek; plan oylaması kapalı, öndeki 1 seçenek' },
  );
  // Maskeli girdi: tarih ve tesis adı yok.
  assert.ok(!row.inputSummary.includes('Mayıs') && !row.inputSummary.includes('Göl'));
  // Aynı durum: kayıttaki metin, LLM ve rezervasyon yok.
  const again = await h.s.summarize(USER, TRIP);
  assert.deepEqual([again.actionId, again.text, h.calls.length, h.ledger.reserves.length, h.saved.length], [row.id, row.text, 1, 1, 1]);
  // Aynı sayılar, farklı tesis adı: aynı önbellek (LLM yok) ama yeni kayıt ve yeni metin.
  const renamed: AssistantDecisionDigest = { ...DIGEST, plan: { status: 'closed', leaders: [{ label: 'Orman Evi 2 (kurgusal)', points: 21, firstChoices: 4 }] } };
  const h2 = harness({ digest: renamed, kv: h.kv, saved: h.saved });
  const other = await h2.s.summarize(USER, TRIP);
  assert.equal(h2.calls.length, 0, 'olgular aynı: önbellekten');
  assert.equal(h.saved.length, 2);
  assert.notEqual(other.actionId, row.id);
  assert.match(other.text, /Orman Evi 2/);
  assert.equal(h.saved[1]!.costMicros, 0, 'önbellekten gelen metnin maliyeti yok');
  // Organizatör geri aldı: aynı oy durumunda şablon; LLM ve önbellek kullanılmaz.
  h.saved[0]!.withdrawn = true;
  const h4 = harness({ kv: h.kv, saved: h.saved });
  const undone = await h4.s.summarize(USER, TRIP);
  assert.deepEqual([undone.source, undone.reason, undone.actionId, h4.calls.length, h4.ledger.reserves.length], ['template', 'disabled', null, 0, 0]);
  // Yarış: plan için AI kayıt anında kapandı: metin gösterilmez.
  const h3 = harness({ recordRefused: true });
  const refused = await h3.s.summarize(USER, TRIP);
  assert.deepEqual([refused.source, refused.reason, refused.actionId], ['template', 'disabled', null]);
});

test('G-02 öncesi önbellek kaydı (model ve istem sürümü yok) kullanılmaz: LLM yeniden çağrılır', async () => {
  const kv = new FakeKv();
  const b = buildDecisionSummary(DIGEST);
  const { createHash } = await import('node:crypto');
  const { canonicalJson } = await import('../../src/platform/idempotency.js');
  const key = `aisum:c:${createHash('sha256').update(canonicalJson(b.facts)).digest('hex').slice(0, 32)}`;
  kv.data.set(key, JSON.stringify({ sentences: GOOD }));
  const h = harness({ kv });
  const out = await h.s.summarize(USER, TRIP);
  assert.equal(out.source, 'ai');
  assert.equal(h.calls.length, 1);
});

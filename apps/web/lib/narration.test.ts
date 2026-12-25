// Anlatım akışı: bölünmüş parça, tanınmayan olay, şablona dönüş ve hata (AI-02, API-05).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Narration, NARRATION_START, readEvents, reduceNarration } from './narration.ts';

async function run(...chunks: string[]): Promise<Narration> {
  const bytes = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({ start(c) { for (const x of chunks) c.enqueue(bytes.encode(x)); c.close(); } });
  let state = NARRATION_START;
  for await (const e of readEvents(body)) state = reduceNarration(state, e);
  return state;
}
const sentence = (index: number, text: string): string => `event: sentence\ndata: ${JSON.stringify({ index, text })}\n\n`;
const done = (status: string): string => `event: done\ndata: ${JSON.stringify({ narrationId: 'x', status, sentenceCount: 1 })}\n\n`;

test('cümleler sırayla birikir; olay ortadan bölünse ve arada yorum satırı olsa da okunur', async () => {
  const wire = `${sentence(0, 'Göl kıyısında sakin.')}: keep-alive\n\n${sentence(1, 'Hava açık.')}${done('completed')}`.replaceAll('\n', '\r\n');
  assert.deepEqual(await run(wire.slice(0, 20), wire.slice(20, 71), wire.slice(71)), { sentences: ['Göl kıyısında sakin.', 'Hava açık.'], status: 'done' });
});

test('çok baytlı harf iki parçaya bölünse de bozulmaz', async () => {
  const bytes = new TextEncoder().encode(sentence(0, 'Şömine'));
  const cut = bytes.findIndex((b) => b > 0x7f) + 1;
  const body = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(bytes.slice(0, cut)); c.enqueue(bytes.slice(cut)); c.close(); } });
  for await (const e of readEvents(body)) assert.deepEqual(e.data, { index: 0, text: 'Şömine' });
});

test('şablona dönüşte gösterilen cümleler atılır; hata metni siler', async () => {
  const fallback = `event: fallback\ndata: ${JSON.stringify({ text: 'Hazır metin.', reason: 'validation_failed' })}\n\n`;
  assert.deepEqual(await run(sentence(0, 'Yarım'), fallback, done('fallback')), { sentences: ['Hazır metin.'], status: 'template' });
  assert.deepEqual(await run(sentence(0, 'Yarım'), 'event: error\ndata: {"code":"session_revoked"}\n\n'), { sentences: [], status: 'failed' });
});

test('kapanış gelmeden biten akış "yazılıyor" kalır; tanınmayan olay yok sayılır; bozuk veri hatadır', async () => {
  assert.equal((await run(sentence(0, 'Yarım'))).status, 'writing');
  assert.deepEqual(await run('event: baska\ndata: {bozuk\n\n'), NARRATION_START);
  await assert.rejects(run('event: sentence\ndata: {bozuk\n\n'), SyntaxError);
});

// Plan anlatımının akışı (AI-02; 43-api §8). Sunucu yalnız doğrulanmış cümle gönderir; `fallback` gelirse o ana kadar
// gösterilen cümleler atılır. Tanınmayan olay yok sayılır, bozuk veri akışı bitirir.
import type { Schemas } from '@travel/contract';

export type NarrationEvent = Schemas['NarrationEvent'];
export interface Narration { sentences: string[]; status: 'writing' | 'done' | 'template' | 'failed' }

export const NARRATION_START: Narration = { sentences: [], status: 'writing' };

/** `event:` ve `data:` satırlarından olaylar; parçalar olayın ortasından bölünebilir. */
export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<NarrationEvent> {
  const reader = body.pipeThrough(new TextDecoderStream() as TransformStream<Uint8Array, string>).getReader();
  let rest = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      const blocks = (rest + value.replaceAll('\r', '')).split('\n\n');
      rest = blocks.pop() ?? '';
      for (const block of blocks) {
        const event = parseBlock(block);
        if (event) yield event;
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

function parseBlock(block: string): NarrationEvent | null {
  let event = '';
  let data = '';
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data += line.slice(5).trim();
  }
  if (!['sentence', 'fallback', 'done', 'error'].includes(event)) return null;
  return { event, data: JSON.parse(data) as unknown } as NarrationEvent;
}

export function reduceNarration(state: Narration, e: NarrationEvent): Narration {
  switch (e.event) {
    case 'sentence': return { ...state, sentences: [...state.sentences, e.data.text] };
    case 'fallback': return { sentences: [e.data.text], status: 'template' };
    case 'done': return { ...state, status: e.data.status === 'fallback' ? 'template' : 'done' };
    case 'error': return { sentences: [], status: 'failed' };
  }
}

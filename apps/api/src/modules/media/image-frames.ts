// Worker ile görsel birimi arasındaki ileti biçimi (G-111): 4 baytlık uzunluk, JSON başlık, ardından başlıkta uzunluğu
// yazılı ikili parçalar. Karşı taraf güvenilir sayılmaz: başlık ve gövde boyu sınırlı, biçimsiz ileti hatadır.
const MAX_HEADER_BYTES = 4096;
const MAX_PARTS = 8;

export interface Frame {
  header: Record<string, unknown>;
  parts: Buffer[];
}

export class FrameError extends Error {}

export function encodeFrame(header: Record<string, unknown>, parts: readonly Uint8Array[] = []): Buffer[] {
  const head = Buffer.from(JSON.stringify({ ...header, lengths: parts.map((p) => p.byteLength) }));
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(head.length);
  return [prefix, head, ...parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength))];
}

function headerOf(raw: Buffer): { header: Record<string, unknown>; lengths: number[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new FrameError('header_json');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new FrameError('header_shape');
  const { lengths, ...header } = parsed as Record<string, unknown>;
  if (!Array.isArray(lengths) || lengths.length > MAX_PARTS) throw new FrameError('header_lengths');
  const sizes = lengths.filter((n): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0);
  if (sizes.length !== lengths.length) throw new FrameError('header_lengths');
  return { header, lengths: sizes };
}

/** Parça parça gelen akıştan iletileri çıkarır. `maxBodyBytes`: bir iletinin ikili parçalarının toplam sınırı. */
export class FrameReader {
  private chunks: Buffer[] = [];
  private size = 0;
  private need = 4;
  private stage: 'prefix' | 'header' | 'body' = 'prefix';
  private current: { header: Record<string, unknown>; lengths: number[] } = { header: {}, lengths: [] };

  constructor(private readonly maxBodyBytes: number) {}

  push(chunk: Buffer): Frame[] {
    this.chunks.push(chunk);
    this.size += chunk.length;
    const frames: Frame[] = [];
    while (this.size >= this.need) {
      const taken = this.take(this.need);
      if (this.stage === 'prefix') {
        const length = taken.readUInt32BE(0);
        if (length < 2 || length > MAX_HEADER_BYTES) throw new FrameError('header_size');
        this.stage = 'header';
        this.need = length;
      } else if (this.stage === 'header') {
        this.current = headerOf(taken);
        const body = this.current.lengths.reduce((a, b) => a + b, 0);
        if (body > this.maxBodyBytes) throw new FrameError('body_size');
        this.stage = 'body';
        this.need = body;
      } else {
        const parts: Buffer[] = [];
        let at = 0;
        for (const n of this.current.lengths) {
          parts.push(taken.subarray(at, at + n));
          at += n;
        }
        frames.push({ header: this.current.header, parts });
        this.stage = 'prefix';
        this.need = 4;
      }
    }
    return frames;
  }

  private take(n: number): Buffer {
    const all = this.chunks.length === 1 && this.chunks[0] !== undefined ? this.chunks[0] : Buffer.concat(this.chunks, this.size);
    this.chunks = all.length > n ? [all.subarray(n)] : [];
    this.size = all.length - n;
    return all.subarray(0, n);
  }
}

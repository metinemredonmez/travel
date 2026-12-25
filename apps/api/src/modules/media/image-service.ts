// Görsel çözücünün üretimdeki süreci (G-111; FIL-02, RES-01). systemd her bağlantı için yeni bir süreç başlatır
// (`<ad>-image.socket`, Accept=yes) ve bağlantıyı standart giriş ve çıkış olarak verir. Birim ayrı kullanıcılıdır; ağı,
// ortam dosyası, medya dizini erişimi yoktur; bellek ve süre tavanını çekirdek ve systemd koyar (infra/prod/setup.sh).
// Süreç tek görsel işler ve biter. Standart çıkış iletinin kendisidir: buraya başka bir şey yazılmaz.
import { type ImageJob, type ImageReply, reencode } from './image-encode.js';
import { encodeFrame, type Frame, FrameReader } from './image-frames.js';
import { MAX_MEDIA_BYTES, MAX_SIDE, MEDIA_MIMES } from './media-types.js';

const MAX_SIZES = 4;

function jobOf(frame: Frame): ImageJob | null {
  const { mime, sizes } = frame.header;
  const known = MEDIA_MIMES.find((m) => m === mime);
  const bytes = frame.parts[0];
  if (known === undefined || bytes === undefined || frame.parts.length !== 1 || !Array.isArray(sizes) || sizes.length > MAX_SIZES) return null;
  const sides = sizes.filter((n): n is number => Number.isInteger(n) && n >= 1 && n <= MAX_SIDE);
  return sides.length === sizes.length ? { bytes, mime: known, sizes: sides } : null;
}

function write(message: ImageReply, sent: () => void = () => undefined): void {
  const chunks =
    'bytes' in message ? encodeFrame({ width: message.width, height: message.height }, [message.bytes, ...message.variants]) : encodeFrame({ ...message });
  process.stdout.write(Buffer.concat(chunks), sent);
}

const reader = new FrameReader(MAX_MEDIA_BYTES);
let started = false;

process.stdin.on('data', (chunk: Buffer) => {
  if (started) return;
  let frame: Frame | undefined;
  try {
    frame = reader.push(chunk)[0];
  } catch {
    process.exit(1);
  }
  if (frame === undefined) return;
  started = true;
  const job = jobOf(frame);
  if (job === null) process.exit(1);
  void reencode(job).then((reply) => write(reply, () => process.exit(0)));
});
// Worker vazgeçti (iş süresi doldu, kapanıyor): sonuç beklenmez.
for (const event of ['end', 'close', 'error'] as const) process.stdin.on(event, () => process.exit(0));
process.stdout.on('error', () => process.exit(0));
write({ ready: true });

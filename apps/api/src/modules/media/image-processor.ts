// Yüklenen görselin güvenli hâle getirilmesi (ADM-03; FIL-01, FIL-02, RES-01). Yalnız worker sürecinde.
// - Çözme ve yeniden kodlama her dosya için yeni açılan ayrı bir süreçte. Süreç tek dosya işler ve biter: bozuk bir dosya
//   sonrakini etkileyemez.
//   - Üretim (`MEDIA_IMAGE_SOCKET`; zorunlu): ayrı kullanıcılı systemd birimi (image-service.ts). Ağı, sırları ve medya
//     dizini erişimi yoktur; bellek (900 MB) ve süre tavanını çekirdek ve systemd koyar. Yerel çözücüyü de bağlar (G-111).
//   - Geliştirme ve test: alt süreç (image-child.ts), Node izin modeliyle. İzin modeli yerel çözücüyü (libvips) bağlamaz.
// - Sınırlar: açılış 15 sn, iş 45 sn, JPEG 50 ve PNG/WebP 25 milyon piksel, çıktı 15 MiB. Süre aşılırsa süreç bırakılır.
//   Alt süreçte bellek 100 ms'de bir okunur (Linux), 900 MB'ı aşan süreç öldürülür ve dosya `dimensions` ile reddedilir
//   (geçerli dosyaların ölçülen en yükseği 665 MB).
// - Sonuç doğrulanır: içerik imzası bildirilen türle aynı, boyutlar sınır içinde. Doğrulanmayan çıktı kullanılmaz.
// - Kötü yazılım tarayıcısı yok: savunma, dosyanın piksellerden yeniden üretilmesidir (özgün baytlar saklanmaz).
// sast-ignore: ts-child-process görsel, izin modeliyle kısıtlanmış alt süreçte yeniden kodlanır (yukarıdaki sınırlar)
import { fork } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';
import { sandboxArgs } from '../../platform/og/og-renderer.js';
import type { ImageJob, ImageReply } from './image-encode.js';
import { encodeFrame, FrameReader } from './image-frames.js';
import { MAX_MEDIA_BYTES, MAX_SIDE, MAX_VARIANT_BYTES, type MediaMime, REJECT_REASONS, type RejectReason, sniffMime } from './media-types.js';

const START_TIMEOUT_MS = 15_000;
const JOB_TIMEOUT_MS = 45_000;
const MAX_RESIDENT_KB = 900 * 1024;
const MEMORY_POLL_MS = 100;

/** `variants` istenen boylarla aynı sırada (WebP). */
export type ImageResult = { ok: true; bytes: Buffer; width: number; height: number; variants: Buffer[] } | { ok: false; reason: RejectReason };

/**
 * Alt süreç sonuç veremedi. `start`: süreç açılamadı (makine sorunu; dosya hakkında bir şey söylemez). `job`: süreç
 * dosyayı işlerken çöktü ya da süreyi aştı.
 */
export class ImageProcessError extends Error {
  readonly code: string;

  constructor(readonly phase: 'start' | 'job') {
    super(`image_${phase}_failed`);
    this.code = `image_${phase}_failed`;
  }
}

/** Yalıtılmış süreçle konuşma yolu. `pid` yalnız kendi alt sürecimizde bilinir. */
interface Channel {
  pid: number | undefined;
  send(job: ImageJob): void;
  close(): void;
}

export class MediaImageProcessor {
  /** `socketPath`: görsel biriminin soketi; null ise alt süreç (yalnız local/ci; config.ts). */
  constructor(private readonly socketPath: string | null = null) {}

  /** `signal` iptal edilirse (iş süresi doldu, worker kapanıyor) alt süreç öldürülür. `sizes`: ayrıca üretilecek boylar. */
  process(bytes: Buffer, mime: MediaMime, signal?: AbortSignal, sizes: readonly number[] = []): Promise<ImageResult> {
    // Uzantı ve bildirilen tür tek başına güven vermez: ilk baytlar da aynı türü söylemeli (FIL-01).
    if (sniffMime(bytes) !== mime) return Promise.resolve({ ok: false, reason: 'signature_mismatch' });
    return new Promise<ImageResult>((resolve, reject) => {
      const { startMs, jobMs } = this.budgets();
      let phase: 'start' | 'job' = 'start';
      let channel: Channel | undefined;
      let timer: NodeJS.Timeout | undefined;
      let memory: NodeJS.Timeout | undefined;
      let settled = false;
      const done = (outcome: ImageResult | ImageProcessError): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearInterval(memory);
        signal?.removeEventListener('abort', fail);
        channel?.close();
        if (outcome instanceof ImageProcessError) reject(outcome);
        else resolve(outcome);
      };
      const fail = (): void => done(new ImageProcessError(phase));
      if (signal?.aborted === true) return fail();
      signal?.addEventListener('abort', fail, { once: true });
      timer = setTimeout(fail, startMs);
      const onMessage = (raw: unknown): void => {
        // Karşı taraf güvenilir sayılmaz: biçimsiz ileti burada iş hatası olur, worker'ı düşürmez.
        const msg = replyOf(raw);
        if (msg === null) return fail();
        if ('ready' in msg) {
          if (phase === 'job') return;
          phase = 'job';
          clearTimeout(timer);
          timer = setTimeout(fail, jobMs);
          memory = setInterval(() => {
            void this.residentKb(channel?.pid).then((kb) => {
              if (kb !== null && kb > MAX_RESIDENT_KB) done({ ok: false, reason: 'dimensions' });
            });
          }, MEMORY_POLL_MS);
          channel?.send({ bytes, mime, sizes: [...sizes] });
          return;
        }
        done(checked(msg, mime, sizes.length));
      };
      try {
        channel = this.socketPath === null ? this.forked(onMessage, fail) : overSocket(this.socketPath, sizes.length, onMessage, fail);
      } catch {
        fail();
      }
    });
  }

  /** Geliştirme ve test: Node izin modelli alt süreç, süreçler arası ileti. */
  private forked(onMessage: (raw: unknown) => void, onEnd: () => void): Channel {
    const child = fork(this.childScript(), [], {
      env: {},
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      execArgv: sandboxArgs(),
    });
    child.on('error', onEnd);
    child.on('exit', onEnd);
    child.on('message', onMessage);
    return {
      pid: child.pid,
      send: (job) => {
        child.send(job, (err) => {
          if (err) onEnd();
        });
      },
      close: () => {
        if (child.exitCode === null) child.kill('SIGKILL');
      },
    };
  }

  /** Süre bütçeleri ve alt sürecin betiği; test kısa bütçe ve bozuk süreçle sınar. */
  protected budgets(): { startMs: number; jobMs: number } {
    return { startMs: START_TIMEOUT_MS, jobMs: JOB_TIMEOUT_MS };
  }

  /** Alt sürecin o anki fiziksel belleği (KB). Yalnız Linux'ta okunur; okunamazsa null (süreç bitmiş ya da başka sistem). */
  protected async residentKb(pid: number | undefined): Promise<number | null> {
    if (pid === undefined || process.platform !== 'linux') return null;
    const status = await readFile(`/proc/${pid}/status`, 'utf8').catch(() => '');
    const m = /^VmRSS:\s+(\d+) kB$/m.exec(status);
    return m ? Number(m[1]) : null;
  }

  protected childScript(): string {
    return fileURLToPath(new URL('./image-child.js', import.meta.url));
  }
}

/** Üretim: görsel biriminin soketi. systemd her bağlantı için yeni bir süreç açar; bağlantı kapanınca süreç biter. */
function overSocket(path: string, variants: number, onMessage: (raw: unknown) => void, onEnd: () => void): Channel {
  const socket = connect(path);
  const reader = new FrameReader(MAX_MEDIA_BYTES + variants * MAX_VARIANT_BYTES);
  socket.on('data', (chunk: Buffer) => {
    try {
      for (const { header, parts } of reader.push(chunk)) onMessage(parts.length === 0 ? header : { ...header, bytes: parts[0], variants: parts.slice(1) });
    } catch {
      onEnd();
    }
  });
  socket.on('error', onEnd);
  socket.on('close', onEnd);
  return {
    pid: undefined,
    send: (job) => {
      for (const chunk of encodeFrame({ mime: job.mime, sizes: job.sizes }, [job.bytes])) socket.write(chunk);
    },
    close: () => socket.destroy(),
  };
}

/** İletinin biçimi: beklenen üç biçimden biri değilse null. */
function replyOf(raw: unknown): ImageReply | null {
  if (raw === null || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (m.ready === true) return { ready: true };
  if (typeof m.reject === 'string') return (REJECT_REASONS as readonly string[]).includes(m.reject) ? { reject: m.reject as RejectReason } : null;
  if (m.bytes instanceof Uint8Array && typeof m.width === 'number' && typeof m.height === 'number' && Array.isArray(m.variants)) {
    const variants = m.variants.filter((v): v is Uint8Array => v instanceof Uint8Array);
    if (variants.length === m.variants.length) return { bytes: m.bytes, width: m.width, height: m.height, variants };
  }
  return null;
}

/** Alt süreç güvenilir sayılmaz: çıktısı burada yeniden denetlenir. */
function checked(msg: Exclude<ImageReply, { ready: true }>, mime: MediaMime, wanted: number): ImageResult {
  if ('reject' in msg) return { ok: false, reason: msg.reject };
  const buffer = (v: Uint8Array): Buffer => Buffer.from(v.buffer, v.byteOffset, v.byteLength);
  const bytes = buffer(msg.bytes);
  const variants = msg.variants.map(buffer);
  const side = (n: number): boolean => Number.isInteger(n) && n >= 1 && n <= MAX_SIDE;
  if (bytes.length > MAX_MEDIA_BYTES) return { ok: false, reason: 'too_large' };
  if (sniffMime(bytes) !== mime || !side(msg.width) || !side(msg.height)) return { ok: false, reason: 'decode_failed' };
  if (variants.length !== wanted || variants.some((v) => v.length > MAX_VARIANT_BYTES || sniffMime(v) !== 'image/webp')) return { ok: false, reason: 'decode_failed' };
  return { ok: true, bytes, width: msg.width, height: msg.height, variants };
}

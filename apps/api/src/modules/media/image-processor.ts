// Yüklenen görselin güvenli hâle getirilmesi (ADM-03; FIL-01, FIL-02, RES-01). Yalnız worker sürecinde.
// - Çözme ve yeniden kodlama her dosya için yeni açılan bir alt süreçte (image-child.ts): Node izin modeliyle JavaScript
//   tarafında ağ, dosya yazma ve alt süreç yok; ortam boş. Süreç tek dosya işler ve öldürülür: bozuk bir dosya
//   sonrakini etkileyemez. İzin modeli yerel çözücüyü (libvips) bağlamaz; işletim sistemi sınırı G-111'de.
// - Sınırlar: açılış 15 sn, iş 45 sn, JPEG 50 ve PNG/WebP 25 milyon piksel, çıktı 15 MiB. Süre aşılırsa süreç öldürülür.
//   Bellek: Linux'ta alt sürecin fiziksel belleği 100 ms'de bir okunur, 900 MB'ı aşan süreç öldürülür ve dosya
//   `dimensions` ile reddedilir (geçerli dosyaların ölçülen en yükseği 665 MB). Çekirdeğin koyduğu kesin tavan G-111'de.
// - Sonuç doğrulanır: içerik imzası bildirilen türle aynı, boyutlar sınır içinde. Doğrulanmayan çıktı kullanılmaz.
// - Kötü yazılım tarayıcısı yok: savunma, dosyanın piksellerden yeniden üretilmesidir (özgün baytlar saklanmaz).
// sast-ignore: ts-child-process görsel, izin modeliyle kısıtlanmış alt süreçte yeniden kodlanır (yukarıdaki sınırlar)
import { type ChildProcess, fork } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Injectable } from '@nestjs/common';
import { sandboxArgs } from '../../platform/og/og-renderer.js';
import type { ImageReply } from './image-child.js';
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

@Injectable()
export class MediaImageProcessor {
  /** `signal` iptal edilirse (iş süresi doldu, worker kapanıyor) alt süreç öldürülür. `sizes`: ayrıca üretilecek boylar. */
  process(bytes: Buffer, mime: MediaMime, signal?: AbortSignal, sizes: readonly number[] = []): Promise<ImageResult> {
    // Uzantı ve bildirilen tür tek başına güven vermez: ilk baytlar da aynı türü söylemeli (FIL-01).
    if (sniffMime(bytes) !== mime) return Promise.resolve({ ok: false, reason: 'signature_mismatch' });
    return new Promise<ImageResult>((resolve, reject) => {
      const { startMs, jobMs } = this.budgets();
      let phase: 'start' | 'job' = 'start';
      let child: ChildProcess | undefined;
      let timer: NodeJS.Timeout | undefined;
      let memory: NodeJS.Timeout | undefined;
      let settled = false;
      const done = (outcome: ImageResult | ImageProcessError): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearInterval(memory);
        signal?.removeEventListener('abort', fail);
        if (child !== undefined && child.exitCode === null) child.kill('SIGKILL');
        if (outcome instanceof ImageProcessError) reject(outcome);
        else resolve(outcome);
      };
      const fail = (): void => done(new ImageProcessError(phase));
      if (signal?.aborted === true) return fail();
      signal?.addEventListener('abort', fail, { once: true });
      timer = setTimeout(fail, startMs);
      try {
        child = fork(this.childScript(), [], {
          env: {},
          serialization: 'advanced',
          stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
          execArgv: sandboxArgs(),
        });
      } catch {
        return fail();
      }
      const running = child;
      running.on('error', fail);
      running.on('exit', fail);
      running.on('message', (raw: unknown) => {
        // Alt süreç güvenilir sayılmaz: biçimsiz ileti burada iş hatası olur, worker'ı düşürmez.
        const msg = replyOf(raw);
        if (msg === null) return fail();
        if ('ready' in msg) {
          if (phase === 'job') return;
          phase = 'job';
          clearTimeout(timer);
          timer = setTimeout(fail, jobMs);
          memory = setInterval(() => {
            void this.residentKb(running.pid).then((kb) => {
              if (kb !== null && kb > MAX_RESIDENT_KB) done({ ok: false, reason: 'dimensions' });
            });
          }, MEMORY_POLL_MS);
          running.send({ bytes, mime, sizes: [...sizes] }, (err) => {
            if (err) fail();
          });
          return;
        }
        done(checked(msg, mime, sizes.length));
      });
    });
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

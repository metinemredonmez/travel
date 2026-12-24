// Yüklenen görselin güvenli hâle getirilmesi (ADM-03; FIL-01, FIL-02, RES-01). Yalnız worker sürecinde.
// - Çözme ve yeniden kodlama her dosya için yeni açılan bir alt süreçte (image-child.ts): Node izin modeliyle ağ, dosya
//   yazma, alt süreç yok; ortam boş; medya deposunu okuyamaz. Süreç tek dosya işler ve öldürülür: bozuk bir dosya
//   sonrakini etkileyemez.
// - Sınırlar: açılış 15 sn, iş 45 sn, 50 milyon piksel, çıktı 15 MiB. Aşılırsa süreç öldürülür.
// - Sonuç doğrulanır: içerik imzası bildirilen türle aynı, boyutlar sınır içinde. Doğrulanmayan çıktı kullanılmaz.
// - Kötü yazılım tarayıcısı yok: savunma, dosyanın piksellerden yeniden üretilmesidir (özgün baytlar saklanmaz).
// sast-ignore: ts-child-process görsel, izin modeliyle kısıtlanmış alt süreçte yeniden kodlanır (yukarıdaki sınırlar)
import { type ChildProcess, fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Injectable } from '@nestjs/common';
import { sandboxArgs } from '../../platform/og/og-renderer.js';
import type { ImageReply } from './image-child.js';
import { MAX_MEDIA_BYTES, MAX_SIDE, type MediaMime, type RejectReason, sniffMime } from './media-types.js';

const START_TIMEOUT_MS = 15_000;
const JOB_TIMEOUT_MS = 45_000;

export type ImageResult = { ok: true; bytes: Buffer; width: number; height: number } | { ok: false; reason: RejectReason };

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
  /** `signal` iptal edilirse (iş süresi doldu, worker kapanıyor) alt süreç öldürülür. */
  process(bytes: Buffer, mime: MediaMime, signal?: AbortSignal): Promise<ImageResult> {
    // Uzantı ve bildirilen tür tek başına güven vermez: ilk baytlar da aynı türü söylemeli (FIL-01).
    if (sniffMime(bytes) !== mime) return Promise.resolve({ ok: false, reason: 'signature_mismatch' });
    return new Promise<ImageResult>((resolve, reject) => {
      const { startMs, jobMs } = this.budgets();
      let phase: 'start' | 'job' = 'start';
      let child: ChildProcess | undefined;
      let timer: NodeJS.Timeout | undefined;
      let settled = false;
      const done = (outcome: ImageResult | ImageProcessError): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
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
      running.on('message', (msg: ImageReply) => {
        if ('ready' in msg) {
          if (phase === 'job') return;
          phase = 'job';
          clearTimeout(timer);
          timer = setTimeout(fail, jobMs);
          running.send({ bytes, mime }, (err) => {
            if (err) fail();
          });
          return;
        }
        done(checked(msg, mime));
      });
    });
  }

  /** Süre bütçeleri ve alt sürecin betiği; test kısa bütçe ve bozuk süreçle sınar. */
  protected budgets(): { startMs: number; jobMs: number } {
    return { startMs: START_TIMEOUT_MS, jobMs: JOB_TIMEOUT_MS };
  }

  protected childScript(): string {
    return fileURLToPath(new URL('./image-child.js', import.meta.url));
  }
}

/** Alt süreç güvenilir sayılmaz: çıktısı burada yeniden denetlenir. */
function checked(msg: Exclude<ImageReply, { ready: true }>, mime: MediaMime): ImageResult {
  if ('reject' in msg) return { ok: false, reason: msg.reject };
  const bytes = Buffer.from(msg.bytes.buffer, msg.bytes.byteOffset, msg.bytes.byteLength);
  const side = (n: number): boolean => Number.isInteger(n) && n >= 1 && n <= MAX_SIDE;
  if (bytes.length > MAX_MEDIA_BYTES) return { ok: false, reason: 'too_large' };
  if (sniffMime(bytes) !== mime || !side(msg.width) || !side(msg.height)) return { ok: false, reason: 'decode_failed' };
  return { ok: true, bytes, width: msg.width, height: msg.height };
}

// Paylaşım kartı çizimi (GRP-12; FIL-02, RES-01, INP-03). api süreci içinde, ama çizim ayrı bir alt süreçte:
// - Alt süreç Node izin modeliyle başlar: ağ yok (izin modeli ağ izni vermez), dosya yazma, alt süreç ve worker
//   yok; dosya okuma yalnız uygulama paketi ve bağımlılık deposu. Çevre değişkenleri aktarılmaz (sır yok).
// - Sınırlar: JS yığını 64 MB, iş başına 3 sn (aşılırsa süreç öldürülür, sonraki istekte yeniden başlar), aynı anda
//   en çok 8 bekleyen iş; sınır doluysa ya da çizim başarısızsa çağıran varsayılan kartı döner (null).
// - Girdi yalnız yapılandırılmış alanlar (ShareCard); SVG alt süreçte şablondan kurulur, dış kaynak referansı yok.
// - Çıktı doğrulanır: PNG imzası, 1200×630 ve en çok 1 MB.
// Üretimde alt sürecin ayrıca kapsayıcı düzeyinde ağsız ve düşük yetkili çalışması 43-api §10 açık sorusuyla
// birlikte yük testinde değerlendirilir.
// sast-ignore: ts-child-process çizim, izin modeliyle kısıtlanmış alt süreçte (yukarıdaki sınırlar)
import { type ChildProcess, fork } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { CARD_HEIGHT, CARD_WIDTH, type ShareCard } from './card.js';
import { pngSize, solidPng } from './png.js';

const TIMEOUT_MS = 3_000;
const MAX_PENDING = 8;
const MAX_BYTES = 1_000_000;

interface Pending {
  resolve: (png: Buffer | null) => void;
  timer: NodeJS.Timeout;
}

interface Reply {
  id: number;
  png?: Uint8Array;
  error?: string;
}

/** Alt sürecin okuyabileceği iki kök: uygulama paketi ve bağımlılık deposu (node_modules). */
function readRoots(): string[] {
  const here = dirname(fileURLToPath(import.meta.url));
  const appRoot = realpathSync(fileURLToPath(new URL('../../../../', import.meta.url)));
  const sharpEntry = realpathSync(createRequire(import.meta.url).resolve('sharp'));
  const marker = `${'/'}node_modules${'/'}`;
  const at = sharpEntry.indexOf(marker);
  const deps = at === -1 ? dirname(sharpEntry) : sharpEntry.slice(0, at + marker.length - 1);
  return [...new Set([realpathSync(here), appRoot, deps])];
}

/** Alt sürecin Node bayrakları; sınama testi aynı bayraklarla bir yoklama betiği çalıştırır. */
export function sandboxArgs(): string[] {
  return [
    '--permission',
    ...readRoots().map((p) => `--allow-fs-read=${p}`),
    // sharp yerel eklentidir; yerel kod izin modelinin dışındadır (Node PERM0001 uyarısı). Bu nedenle girdi yalnız
    // şablondan kurulan, dış referanssız SVG; kalan risk belgelerde (43-api GRP-12 notu). Uyarı her başlatmada
    // tekrarlanmasın diye susturulur.
    '--allow-addons',
    '--disable-warning=PERM0001',
    '--max-old-space-size=64',
    '--disallow-code-generation-from-strings',
  ];
}

@Injectable()
export class OgRenderer implements OnModuleDestroy {
  private readonly logger = new Logger('OgRenderer');
  private child: ChildProcess | undefined;
  private readonly pending = new Map<number, Pending>();
  private seq = 0;
  private fallback: Buffer | undefined;

  /** Varsayılan kart: yalnız marka rengi, metin yok. */
  defaultCard(): Buffer {
    this.fallback ??= solidPng(CARD_WIDTH, CARD_HEIGHT, [0x12, 0x3d, 0x2f]);
    return this.fallback;
  }

  /** Çizilmiş PNG ya da null (sınır dolu, süre aşımı, çizim hatası): çağıran varsayılan kartı döner. */
  render(card: ShareCard): Promise<Buffer | null> {
    if (this.pending.size >= MAX_PENDING) return Promise.resolve(null);
    let child: ChildProcess;
    try {
      child = this.ensureChild();
    } catch (err) {
      this.logger.error({ event: 'og.render_start_failed', err: (err as Error).name });
      return Promise.resolve(null);
    }
    const id = ++this.seq;
    return new Promise<Buffer | null>((resolve) => {
      const timer = setTimeout(() => {
        this.logger.warn({ event: 'og.render_timeout' });
        this.stop();
      }, TIMEOUT_MS);
      this.pending.set(id, { resolve, timer });
      child.send({ id, card }, (err) => {
        if (err) this.finish(id, null);
      });
    });
  }

  onModuleDestroy(): void {
    this.stop();
  }

  private ensureChild(): ChildProcess {
    if (this.child && this.child.connected) return this.child;
    const script = fileURLToPath(new URL('./render-child.js', import.meta.url));
    const child = fork(script, [], {
      env: {},
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      execArgv: sandboxArgs(),
    });
    child.stderr?.on('data', (d: Buffer) => {
      this.logger.warn({ event: 'og.render_stderr', bytes: d.length });
    });
    child.on('message', (msg: Reply) => {
      const png = msg.png === undefined ? undefined : Buffer.from(msg.png.buffer, msg.png.byteOffset, msg.png.byteLength);
      const size = png === undefined ? undefined : pngSize(png);
      const ok = png !== undefined && png.length <= MAX_BYTES && size?.width === CARD_WIDTH && size.height === CARD_HEIGHT;
      if (!ok) this.logger.warn({ event: 'og.render_failed', reason: msg.error ?? 'invalid_output' });
      this.finish(msg.id, ok ? png : null);
    });
    child.on('exit', () => {
      if (this.child === child) this.child = undefined;
      for (const id of [...this.pending.keys()]) this.finish(id, null);
    });
    child.on('error', (err) => {
      this.logger.error({ event: 'og.render_process_error', err: err.name });
    });
    this.child = child;
    return child;
  }

  private finish(id: number, png: Buffer | null): void {
    const p = this.pending.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(id);
    p.resolve(png);
  }

  private stop(): void {
    const child = this.child;
    this.child = undefined;
    if (child && child.exitCode === null) child.kill('SIGKILL');
    for (const id of [...this.pending.keys()]) this.finish(id, null);
  }
}

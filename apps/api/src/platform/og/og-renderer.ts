// Paylaşım kartı çizimi (GRP-12; FIL-02, RES-01, INP-03). api süreci içinde, ama çizim ayrı bir alt süreçte:
// - Alt süreç Node izin modeliyle başlar: ağ yok (izin modeli ağ izni vermez), dosya yazma, alt süreç ve worker
//   yok; dosya okuma yalnız uygulama paketi ve bağımlılık deposu. Çevre değişkenleri aktarılmaz (sır yok).
// - Sınırlar: JS yığını 64 MB; açılış (süreç, sharp ve yazı tiplerini ısıtan ilk çizim) en çok 10 sn; iş başına 3 sn,
//   yalnız hazır sürece gönderildiği andan sayılır (açılış iş süresine yazılmaz; yavaş makinede ilk çizim varsayılan
//   karta düşmez). Bütçelerden biri aşılırsa süreç öldürülür, sonraki istekte yeniden başlar. Aynı anda en çok 8
//   bekleyen iş (açılışı bekleyenler dahil); sınır doluysa ya da çizim başarısızsa çağıran varsayılan kartı döner (null).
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

const START_TIMEOUT_MS = 10_000;
const JOB_TIMEOUT_MS = 3_000;
const MAX_PENDING = 8;
const MAX_BYTES = 1_000_000;

interface Pending {
  resolve: (png: Buffer | null) => void;
  card: ShareCard;
  /** Süreç hazır olup iş gönderilince kurulur; açılışı bekleyen işte yok. */
  timer?: NodeJS.Timeout;
}

interface Reply {
  id: number;
  png?: Uint8Array;
  error?: string;
}

/** Alt süreç ısınma çizimini bitirince bir kez gönderir. */
interface Ready {
  ready: true;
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
  private ready = false;
  private startTimer: NodeJS.Timeout | undefined;
  /** Bekleyen her iş o anki alt sürece aittir: süreç değişirken (stop) hepsi kapatılır. */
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
      this.pending.set(id, { resolve, card });
      if (this.ready) this.dispatch(child, id);
    });
  }

  onModuleDestroy(): void {
    this.stop();
  }

  /** Süre bütçeleri; test yavaş açılışı kısa bütçeyle sınar. */
  protected budgets(): { startMs: number; jobMs: number } {
    return { startMs: START_TIMEOUT_MS, jobMs: JOB_TIMEOUT_MS };
  }

  /** Alt sürecin betiği; test yavaş açılan bir sarmalayıcıyla değiştirir. */
  protected childScript(): string {
    return fileURLToPath(new URL('./render-child.js', import.meta.url));
  }

  /** İşi hazır sürece gönderir; iş süresi burada başlar. */
  private dispatch(child: ChildProcess, id: number): void {
    const p = this.pending.get(id);
    if (!p || p.timer) return;
    p.timer = setTimeout(() => {
      this.logger.warn({ event: 'og.render_timeout' });
      this.stop();
    }, this.budgets().jobMs);
    child.send({ id, card: p.card }, (err) => {
      if (err) this.finish(id, null);
    });
  }

  private ensureChild(): ChildProcess {
    if (this.child && this.child.connected) return this.child;
    this.stop();
    const child = fork(this.childScript(), [], {
      env: {},
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      execArgv: sandboxArgs(),
    });
    child.stderr?.on('data', (d: Buffer) => {
      this.logger.warn({ event: 'og.render_stderr', bytes: d.length });
    });
    child.on('message', (msg: Reply | Ready) => {
      if (this.child !== child) return;
      if ('ready' in msg) {
        if (this.ready) return;
        this.ready = true;
        clearTimeout(this.startTimer);
        this.startTimer = undefined;
        for (const id of [...this.pending.keys()]) this.dispatch(child, id);
        return;
      }
      const png = msg.png === undefined ? undefined : Buffer.from(msg.png.buffer, msg.png.byteOffset, msg.png.byteLength);
      const size = png === undefined ? undefined : pngSize(png);
      const ok = png !== undefined && png.length <= MAX_BYTES && size?.width === CARD_WIDTH && size.height === CARD_HEIGHT;
      if (!ok) this.logger.warn({ event: 'og.render_failed', reason: msg.error ?? 'invalid_output' });
      this.finish(msg.id, ok ? png : null);
    });
    child.on('exit', () => {
      // Durdurulmuş eski sürecin geç gelen çıkışı yenisinin işlerine dokunmaz.
      if (this.child === child) this.stop();
    });
    child.on('error', (err) => {
      this.logger.error({ event: 'og.render_process_error', err: err.name });
    });
    this.child = child;
    this.ready = false;
    this.startTimer = setTimeout(() => {
      this.logger.warn({ event: 'og.render_start_timeout' });
      this.stop();
    }, this.budgets().startMs);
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
    this.ready = false;
    clearTimeout(this.startTimer);
    this.startTimer = undefined;
    if (child && child.exitCode === null) child.kill('SIGKILL');
    for (const id of [...this.pending.keys()]) this.finish(id, null);
  }
}

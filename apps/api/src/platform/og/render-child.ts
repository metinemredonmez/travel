// Paylaşım kartı çizim alt süreci (GRP-12; FIL-02, RES-01). OgRenderer bunu Node izin modeliyle başlatır:
// ağ, dosya yazma, alt süreç ve worker yok; dosya okuma yalnız kendi derlenmiş kodu ve bağımlılıkları; çevre
// değişkeni olarak sır taşınmaz. Girdi yalnız yapılandırılmış kart alanlarıdır; SVG burada şablondan kurulur.
import sharp from 'sharp';
import { CARD_HEIGHT, CARD_WIDTH, cardSvg, type ShareCard } from './card.js';

sharp.cache(false);
sharp.concurrency(1);

interface Job {
  id: number;
  card: ShareCard;
}

async function render(job: Job): Promise<void> {
  try {
    const png = await sharp(Buffer.from(cardSvg(job.card)), { limitInputPixels: CARD_WIDTH * CARD_HEIGHT })
      .png({ compressionLevel: 9 })
      .toBuffer();
    process.send?.({ id: job.id, png });
  } catch {
    process.send?.({ id: job.id, error: 'render_failed' });
  }
}

process.on('message', (job: Job) => {
  void render(job);
});
process.on('disconnect', () => process.exit(0));

// Isınma: ilk çizim libvips, librsvg ve yazı tiplerini yükler (yavaş makinede saniyeler sürebilir). Bitince süreç
// hazır bildirir; ana süreç iş süresini ancak bundan sonra sayar. Isınma hatası işleri durdurmaz: iş hata döner.
async function warmUp(): Promise<void> {
  try {
    await sharp(Buffer.from(cardSvg({ kicker: 'Hazırlık', title: 'Hazırlık', lines: ['Hazırlık'] })), {
      limitInputPixels: CARD_WIDTH * CARD_HEIGHT,
    })
      .png({ compressionLevel: 9 })
      .toBuffer();
  } catch {
    // iş çiziminde aynı hata `render_failed` olarak döner
  }
  process.send?.({ ready: true });
}
void warmUp();

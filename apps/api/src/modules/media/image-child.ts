// Yüklenen görseli yeniden kodlayan alt süreç (ADM-03; FIL-02, RES-01): geliştirme ve testte. MediaImageProcessor her dosya
// için bir kez, Node izin modeliyle başlatır: JavaScript tarafında ağ, dosya yazma, alt süreç ve worker yok; dosya okuma
// yalnız uygulama paketi ve bağımlılıkları; çevre değişkeni aktarılmaz. Görsel süreçler arası iletiyle gelir ve gider.
// İzin modeli yerel kodu (sharp / libvips) bağlamaz: çözücüdeki bir açık bu süreci worker'ın yetkileriyle çalıştırır. Bu
// yüzden üretimde bu yol kullanılmaz; çözücü ayrı systemd biriminde çalışır (image-service.ts; G-111).
import { type ImageJob, type ImageReply, reencode } from './image-encode.js';

function reply(message: ImageReply): void {
  process.send?.(message);
}

process.once('message', (job: ImageJob) => {
  void reencode(job).then(reply);
});
process.on('disconnect', () => process.exit(0));
reply({ ready: true });

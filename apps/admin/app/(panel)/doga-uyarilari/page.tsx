'use client';
// A-25 Doğa uyarıları (G-15; WX-02): orman yasağı, yangın riski, korunan alan, kapalı yol ve otomatik gelen depremler.
// Açık kayıt adreste durur: `#<kimlik>`, yeni kayıt `#yeni`.
import { Loading } from '@/components/catalog/ui';
import { NatureAlertScreen } from '@/components/nature/alerts';
import { useHash } from '@/lib/use-hash';

export default function NatureAlertsPage() {
  const [hash, go, ready] = useHash();
  if (!ready) return <Loading />;
  return <NatureAlertScreen item={hash[0]} onItem={go} />;
}

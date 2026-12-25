'use client';
// A-24 Tatil takvimi (G-13; RAD-13): resmî tatiller, dinî bayramlar, idari izinler ve hesaplanan uzun hafta sonları.
// Açık kayıt adreste durur: `#<kimlik>`, yeni kayıt `#yeni` ya da `#yeni/dini`.
import { HolidayScreen } from '@/components/holidays/calendar';
import { Loading } from '@/components/catalog/ui';
import { useHash } from '@/lib/use-hash';

export default function HolidaysPage() {
  const [hash, go, ready] = useHash();
  if (!ready) return <Loading />;
  return <HolidayScreen item={hash[0]} preset={hash[1]} onItem={go} />;
}

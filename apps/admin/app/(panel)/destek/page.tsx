'use client';
// A-08 Destek (ADM-08): hesap ve plan araması, maskeli kart ve plan. Açık kayıt adreste kimliğiyle durur: `#kullanici/<kimlik>`,
// `#plan/<kimlik>`. E-posta adrese yazılmaz (LOG-02).
import { useCatalog } from '@/components/catalog/hooks';
import { Loading } from '@/components/catalog/ui';
import { PageHeader } from '@/components/ingot/shell/kit';
import { Lookup } from '@/components/support/lookup';
import { TripCard } from '@/components/support/trip-card';
import { UserCard } from '@/components/support/user-card';
import { useHash } from '@/lib/use-hash';

const USER = 'kullanici';
const TRIP = 'plan';

export default function SupportPage() {
  const { m, t } = useCatalog();
  const [hash, go, ready] = useHash();
  if (!ready) return <Loading />;
  const [kind, id] = hash;
  const back = () => go();
  const onTrip = (tripId: string) => go(TRIP, tripId);
  // `key`: başka hesaba geçince açılmış adres ve yarım form kalmaz.
  if (kind === USER && id !== undefined) return <UserCard key={id} id={id} back={back} onTrip={onTrip} />;
  if (kind === TRIP && id !== undefined) return <TripCard key={id} id={id} back={back} />;
  return (
    <>
      <PageHeader title={m.nav.support} sub={t.support.sub} />
      <Lookup onUser={(userId) => go(USER, userId)} onTrip={onTrip} />
    </>
  );
}

// Davet bağlantısı (U-13; GRP-02, GRP-03). Üye adları ve sayısı görünmez. Geçersiz, süresi dolmuş ve kapatılmış davet
// aynı sayfayı alır (AZ-04). Adresteki kod gizlidir: Referer gitmez (next.config.ts), arama motoruna kapalıdır.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache, type ReactNode } from 'react';
import { rangeLabel } from '../../../../lib/trips';
import { fetchInvite } from '../../../api-client';
import { JoinForm } from './join-form';

export const dynamic = 'force-dynamic';

// Başlık ve sayfa aynı istekte tek okuma yapar.
const readInvite = cache((token: string) => fetchInvite(token));

interface Props { params: Promise<{ token: string }> }
const about = (trip: { dateRange?: { start: string; end: string } | null | undefined; regionName?: string | null | undefined }) =>
  [trip.dateRange ? rangeLabel(trip.dateRange.start, trip.dateRange.end) : null, trip.regionName].filter(Boolean).join(' · ');

export async function generateMetadata(props: Props): Promise<Metadata> {
  const invite = await readInvite((await props.params).token);
  const robots = { index: false, follow: false };
  if (!invite) return { title: 'Davet geçerli değil — birezerve', robots };
  const title = `${invite.trip.title} — plana davet`;
  const description = about(invite.trip) || 'Tarihi ve yeri birlikte seçin.';
  return { title, description, robots, openGraph: { title, description, siteName: 'birezerve', locale: 'tr_TR', type: 'website', images: [{ url: invite.ogImageUrl, width: 1200, height: 630 }] } };
}

export default async function InvitePage(props: Props): Promise<ReactNode> {
  const { token } = await props.params;
  const invite = await readInvite(token);
  if (!invite) notFound();
  const { trip } = invite;
  const line = about(trip);
  return (
    <div className="st-stack st-narrow">
      <div className="st-tight">
        <p className="st-muted">Bir plana davet edildin</p>
        <h1>{trip.title}</h1>
        <p className="st-muted">{line || 'Tarih ve yer henüz seçilmedi.'}</p>
      </div>
      <JoinForm token={token} full={invite.full} alreadyMember={invite.alreadyMember} noticeVersion={invite.privacyNotice.version} />
    </div>
  );
}

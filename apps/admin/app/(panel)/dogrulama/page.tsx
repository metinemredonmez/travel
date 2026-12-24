'use client';
// A-04 Dört göz kuyruğu (ADM-02): onay bekleyen revizyonlar. Ayrıntının kalıcı adresi `#<revizyon>`.
import { useState } from 'react';
import { RevisionDetail } from '@/components/catalog/revision-detail';
import { RevisionTable } from '@/components/catalog/revision-list';
import { useCatalog } from '@/components/catalog/hooks';
import { Loading, RoleNote } from '@/components/catalog/ui';
import { PageHeader } from '@/components/ingot/shell/kit';
import { isId } from '@/lib/catalog';
import { useHash } from '@/lib/use-hash';

export default function RevisionsPage() {
  const { m, t, allowed } = useCatalog();
  const [hash, go, ready] = useHash();
  const [status, setStatus] = useState('pending');
  if (!ready) return <Loading />;
  if (isId(hash[0])) return <RevisionDetail key={hash[0]} id={hash[0]} back={() => go()} />;
  return (
    <>
      <PageHeader title={m.nav.revisions} sub={t.revisions.sub} />
      {allowed('adminListRevisions') && !allowed('adminApproveRevision') && <div className="mb-3"><RoleNote>{t.roleNotes.approve}</RoleNote></div>}
      <RevisionTable status={status} onStatus={setStatus} />
    </>
  );
}

'use client';
// A-26 Tesis üyeleri (G-107): onaylanan işletmeler ve ekipleri. Çıkarma yalnız yöneticide, gerekçe ve yeniden doğrulamayla.
import { useCallback, useState } from 'react';
import { useCatalog } from '@/components/catalog/hooks';
import { type PickedPlace, PlacePicker } from '@/components/catalog/place-picker';
import { EmptyState } from '@/components/catalog/ui';
import { type Column, DataTable, Pill, useToast } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { SecureDialog } from '@/components/secure-dialog';
import { api } from '@/lib/api';
import { type BusinessMember, MEMBER_STATES, NOTE_MAX, REVOKE_MIN } from '@/lib/business';
import { usePages } from '@/lib/use-pages';

export function MemberList({ onClaim }: { onClaim: (id: string) => void }) {
  const { m, t, time, day, handle, allowed } = useCatalog();
  const p = t.business.members;
  const roles = t.business.memberRoles;
  const toast = useToast();
  const [state, setState] = useState<string>('active');
  const [place, setPlace] = useState<PickedPlace | null>(null);
  const [target, setTarget] = useState<BusinessMember | null>(null);
  const placeId = place?.id ?? '';
  const fetcher = useCallback((cursor?: string) => api.businessMembers({ state, placeId, cursor }), [state, placeId]);
  const pages = usePages(fetcher, handle);
  const who = (x: BusinessMember) => x.email ?? m.ops.none;
  const columns: Column<BusinessMember>[] = [
    { key: 'place', label: p.place, sort: (x) => x.placeName, render: (x) => <span className="ig-cell-main">{x.placeName}</span> },
    { key: 'role', label: p.role, sort: (x) => x.role, render: (x) => <Pill tone={x.role === 'owner' ? 'pos' : 'neutral'}>{roles[x.role]}</Pill> },
    { key: 'email', label: p.account, sort: who, render: (x) => <span className="break-all">{who(x)}</span> },
    { key: 'joined', label: p.joined, sort: (x) => x.joinedAt, render: (x) => day(x.joinedAt) },
    { key: 'ended', label: p.ended, sort: (x) => x.revokedAt ?? '', render: (x) => (x.revokedAt === null ? <span className="ig-muted">{m.ops.none}</span> : <span className="flex flex-col"><span>{time(x.revokedAt)}</span>{x.revokeReason !== null && <span className="ig-muted text-xs">{p.reasons[x.revokeReason]}</span>}</span>) },
    {
      key: 'actions', label: p.actions,
      render: (x) => (
        <span className="flex flex-wrap gap-2">
          {x.claimId !== null && <button type="button" className="ig-btn" onClick={() => onClaim(x.claimId ?? '')}>{p.openClaim}</button>}
          {x.revokedAt === null && allowed('adminRevokeBusinessMember') && <button type="button" className="ig-btn ig-danger" onClick={() => setTarget(x)}>{p.revoke}</button>}
        </span>
      ),
    },
  ];
  return (
    <>
      <p className="mb-3 max-w-prose text-sm text-fu-body">{p.lead}</p>
      <div className="mb-3 flex flex-wrap items-start gap-3">
        <PlacePicker value={place} onChange={setPlace} />
        <FilterSelect label={p.state} value={state} onChange={setState} options={MEMBER_STATES.map((id) => ({ id, label: p.states[id] }))} />
      </div>
      <PagedList pages={pages}>
        {(rows) => (rows.length > 0 ? <DataTable<BusinessMember> title={p.title} rows={rows} columns={columns} pageSize={20} /> : <EmptyState title={p.emptyTitle} text={p.emptyText} />)}
      </PagedList>
      {target !== null && (
        <SecureDialog
          title={p.revokeTitle} danger confirm={p.revoke} reason={{ label: p.reason, required: true, min: REVOKE_MIN, max: NOTE_MAX }}
          body={<><p>{p.revokeBody(who(target), target.placeName)}</p>{target.role === 'owner' && <p className="mt-2 text-fu-negative-text">{p.revokeOwner}</p>}</>}
          work={(reason) => api.revokeBusinessMember(target.id, { reason, version: target.version })}
          onDone={() => { setTarget(null); toast(p.revoked); void pages.reload(true); }}
          onClose={() => setTarget(null)}
        />
      )}
    </>
  );
}

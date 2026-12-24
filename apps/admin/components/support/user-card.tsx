'use client';
// A-08 Hesap kartı (ADM-08 AC1): maskeli bilgiler ve kişinin planları. Açılan adres yalnız bu ekranın belleğinde durur; sayfadan
// ayrılınca gider. Adresi yönetici açar, silme isteğini destek işler (AZ-05).
import { useCallback, useState } from 'react';
import { useAttemptKey, useCatalog, useLoad } from '@/components/catalog/hooks';
import { LoadError, Loading, RoleNote, SelectField } from '@/components/catalog/ui';
import { Card, type Column, DataTable, FieldRow, Icons, PageHeader, Pill, useToast } from '@/components/ingot/shell/kit';
import { SecureDialog } from '@/components/secure-dialog';
import { api, type DeletionInput, type SupportUser } from '@/lib/api';
import { CHANNELS, ticketOk, TRIP_TONE, USER_TONE } from '@/lib/support';
import { CheckLine, TicketField, useReason } from './shared';

type TripRow = SupportUser['trips'][number];

export function UserCard({ id, back, onTrip }: { id: string; back: () => void; onTrip: (id: string) => void }) {
  const { t, time, day, number, allowed } = useCatalog();
  const p = t.support;
  const u = p.user;
  const load = useCallback(() => api.supportUser(id), [id]);
  const { data: user, error, reload } = useLoad(load);
  const [dialog, setDialog] = useState<'unmask' | 'remove' | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const button = <button type="button" className="ig-btn" onClick={back}><Icons.ChevronsLeft size={16} />{p.back}</button>;
  if (error !== null && user === null) return <><PageHeader title={u.title} actions={button} /><LoadError error={error} onRetry={() => void reload()} /></>;
  if (user === null) return <Loading />;
  const canUnmask = allowed('adminSupportUnmask');
  const canRemove = allowed('adminSupportRequestDeletion');
  const columns: Column<TripRow>[] = [
    { key: 'title', label: u.tripTitle, sort: (x) => x.title, render: (x) => <span className="ig-cell-main">{x.title}</span> },
    { key: 'status', label: u.tripStatus, sort: (x) => x.status, render: (x) => <Pill tone={TRIP_TONE[x.status]}>{p.tripStatuses[x.status]}</Pill> },
    { key: 'role', label: u.tripRole, sort: (x) => x.role, render: (x) => p.roles[x.role] },
    { key: 'members', label: u.tripMembers, sort: (x) => x.memberCount, render: (x) => number(x.memberCount) },
    { key: 'joined', label: u.tripJoined, sort: (x) => x.joinedAt, render: (x) => day(x.joinedAt) },
  ];
  return (
    <>
      <PageHeader
        title={user.displayName ?? u.noName} sub={u.title}
        actions={
          <>
            {button}
            {canRemove && user.status === 'active' && <button type="button" className="ig-btn ig-danger" onClick={() => setDialog('remove')}>{p.remove.button}</button>}
            {canUnmask && user.emailMasked !== null && email === null && <button type="button" className="ig-primary" onClick={() => setDialog('unmask')}>{p.unmask.button}</button>}
          </>
        }
      />
      {user.deletionScheduledAt !== null && <p role="status" className="mb-4 max-w-prose text-sm text-fu-negative-text">{u.deletion(day(user.deletionScheduledAt))}</p>}
      {!(canUnmask && canRemove) && <div className="mb-4"><RoleNote>{canUnmask ? u.onlySupportDeletes : u.onlyAdminUnmasks}</RoleNote></div>}
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card title={u.facts}>
          <FieldRow
            label={u.email}
            value={email === null ? (user.emailMasked ?? <span className="ig-muted">{u.noEmail}</span>) : (
              <span className="flex flex-wrap items-center justify-end gap-2">
                <span className="break-all">{email}</span>
                <button type="button" className="ig-btn" onClick={() => setEmail(null)}>{p.unmask.hide}</button>
              </span>
            )}
          />
          <FieldRow label={u.status} value={<Pill tone={USER_TONE[user.status]}>{p.statuses[user.status]}</Pill>} />
          <FieldRow label={u.methods} value={user.authMethods.length === 0 ? '—' : user.authMethods.map((x) => p.methods[x]).join(', ')} />
          <FieldRow label={u.active} value={number(user.activeTripCount)} />
          <FieldRow label={u.created} value={time(user.createdAt)} />
          <FieldRow label={u.lastLogin} value={user.lastLoginAt === null ? u.never : time(user.lastLoginAt)} />
          <FieldRow label={u.payout} value={user.hasPayoutInfo ? u.payoutYes : u.payoutNo} />
          <p className="ig-muted mt-3 text-xs">{email === null ? u.payoutHint : p.unmask.shown}</p>
        </Card>
        {user.trips.length === 0
          ? <Card title={u.trips}><p className="text-sm text-fu-body">{u.noTrips}</p></Card>
          : <DataTable<TripRow> title={u.trips} rows={user.trips} columns={columns} pageSize={10} onRowClick={(x) => onTrip(x.id)} />}
      </div>
      {dialog === 'unmask' && (
        <UnmaskDialog
          id={user.id} onClose={() => setDialog(null)}
          onDone={(value) => {
            setDialog(null);
            setEmail(value);
          }}
        />
      )}
      {dialog === 'remove' && (
        <RemoveDialog
          user={user} onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            void reload(true);
          }}
        />
      )}
    </>
  );
}

function UnmaskDialog({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: (email: string | null) => void }) {
  const { t } = useCatalog();
  const p = t.support.unmask;
  const reason = useReason();
  const [ticket, setTicket] = useState('');
  return (
    <SecureDialog
      title={p.title} body={<p>{p.body}</p>} confirm={p.confirm} reason={reason} disabled={!ticketOk(ticket)} onClose={onClose}
      work={(text) => api.unmaskSupportUser(id, { fields: ['email'], reason: text, ticketRef: ticket.trim() })}
      onDone={(r) => onDone(r.email ?? null)}
    >
      <TicketField value={ticket} onChange={setTicket} />
    </SecureDialog>
  );
}

function RemoveDialog({ user, onClose, onDone }: { user: SupportUser; onClose: () => void; onDone: () => void }) {
  const { t } = useCatalog();
  const p = t.support.remove;
  const toast = useToast();
  const reason = useReason();
  const keyFor = useAttemptKey();
  const [ticket, setTicket] = useState('');
  const [channel, setChannel] = useState('');
  const [verified, setVerified] = useState(false);
  const picked = CHANNELS.find((x) => x === channel);
  return (
    <SecureDialog
      title={p.title} confirm={p.confirm} danger reason={reason} disabled={picked === undefined || !verified || !ticketOk(ticket)} onClose={onClose}
      body={<div className="flex flex-col gap-2"><p className="text-fu-ink">{[user.displayName, user.emailMasked].filter(Boolean).join(' · ')}</p><p>{p.body}</p></div>}
      work={(text) => {
        const body = { userId: user.id, channel: picked as DeletionInput['channel'], reason: text, ticketRef: ticket.trim() };
        return api.requestSupportDeletion(body, keyFor(body));
      }}
      onDone={() => {
        toast(p.done);
        onDone();
      }}
    >
      <SelectField label={p.channel} required value={channel} onChange={setChannel} options={CHANNELS.map((x) => ({ id: x, label: p.channels[x] }))} />
      <TicketField value={ticket} onChange={setTicket} />
      <CheckLine checked={verified} onChange={setVerified}>{p.verified}</CheckLine>
    </SecureDialog>
  );
}

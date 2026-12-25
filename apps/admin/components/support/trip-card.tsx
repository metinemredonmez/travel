'use client';
// A-08 Grup planı (ADM-08): maskeli üyeler ve misafir kayıtlarının birleştirilmesi. Adlar maskeli olduğu için kayıtlar sıra numarası, rol
// ve katılma anıyla ayırt edilir; doğru kişi olduğunu sunucu, destek kaydından yazılan adlarla denetler (BUS-02).
import { useCallback, useState } from 'react';
import { useAttemptKey, useCatalog, useLoad } from '@/components/catalog/hooks';
import { LoadError, Loading, RoleNote, SelectField, TextField } from '@/components/catalog/ui';
import { Card, type Column, DataTable, FieldRow, Icons, PageHeader, Pill, useToast } from '@/components/ingot/shell/kit';
import { SecureDialog } from '@/components/secure-dialog';
import { api, type SupportMember, type SupportTrip } from '@/lib/api';
import { canMerge, isOpenTrip, memberNumber, NAME_MAX, ticketOk, TRIP_TONE } from '@/lib/support';
import { CheckLine, TicketField, useReason } from './shared';

export function TripCard({ id, back }: { id: string; back: () => void }) {
  const { t, time, day, number, allowed } = useCatalog();
  const p = t.support;
  const x = p.trip;
  const toast = useToast();
  const load = useCallback(() => api.supportTrip(id), [id]);
  const { data: trip, error, reload } = useLoad(load);
  const [merging, setMerging] = useState(false);
  const button = <button type="button" className="ig-btn" onClick={back}><Icons.ChevronsLeft size={16} />{p.back}</button>;
  if (error !== null && trip === null) return <><PageHeader title={x.title} actions={button} /><LoadError error={error} onRetry={() => void reload()} /></>;
  if (trip === null) return <Loading />;
  const writer = allowed('adminSupportMergeMembers');
  const columns: Column<SupportMember>[] = [
    { key: 'number', label: x.number, width: 56, render: (m) => number(memberNumber(trip.members, m.id)) },
    { key: 'name', label: x.name, render: (m) => <span className="ig-cell-main">{m.displayNameMasked}</span> },
    { key: 'role', label: x.role, sort: (m) => m.role, render: (m) => p.roles[m.role] },
    { key: 'rsvp', label: x.rsvp, sort: (m) => m.rsvp ?? '', render: (m) => (m.rsvp === undefined ? '—' : p.rsvps[m.rsvp]) },
    { key: 'joined', label: x.joined, sort: (m) => m.joinedAt, render: (m) => time(m.joinedAt) },
  ];
  return (
    <>
      <PageHeader
        title={trip.title} sub={x.title}
        actions={<>{button}{writer && canMerge(trip) && <button type="button" className="ig-primary" onClick={() => setMerging(true)}>{p.merge.button}</button>}</>}
      />
      {(!writer || !canMerge(trip)) && <div className="mb-4"><RoleNote>{!writer ? x.readOnly : isOpenTrip(trip) ? x.noGuest : x.closed}</RoleNote></div>}
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card title={x.facts}>
          <FieldRow label={x.status} value={<Pill tone={TRIP_TONE[trip.status]}>{p.tripStatuses[trip.status]}</Pill>} />
          <FieldRow label={x.created} value={time(trip.createdAt)} />
          <FieldRow label={x.members} value={number(trip.members.length)} />
          <FieldRow label={x.expenses} value={number(trip.expenseCount)} />
          <FieldRow label={x.links} value={number(trip.settlementLinkCount)} />
          {trip.booking !== null && <FieldRow label={x.booking} value={x.bookingStatuses[trip.booking.status]} />}
          {trip.booking !== null && <FieldRow label={x.depositDue} value={trip.booking.depositDueOn === null ? '—' : day(trip.booking.depositDueOn)} />}
          {trip.booking !== null && <FieldRow label={x.freeCancel} value={trip.booking.freeCancelUntil === null ? '—' : day(trip.booking.freeCancelUntil)} />}
          <p className="ig-muted mt-3 text-xs">{x.expensesHint}</p>
        </Card>
        <DataTable<SupportMember> title={x.members} rows={trip.members} columns={columns} pageSize={20} />
      </div>
      {merging && (
        <MergeDialog
          trip={trip} onClose={() => setMerging(false)}
          onDone={() => {
            setMerging(false);
            toast(p.merge.done);
            void reload(true);
          }}
          onConflict={() => {
            setMerging(false);
            toast(p.conflict);
            void reload(true);
          }}
        />
      )}
    </>
  );
}

function MergeDialog({ trip, onClose, onDone, onConflict }: { trip: SupportTrip; onClose: () => void; onDone: () => void; onConflict: () => void }) {
  const { t, time, number } = useCatalog();
  const s = t.support;
  const p = s.merge;
  const reason = useReason();
  const keyFor = useAttemptKey();
  const [f, setF] = useState({ source: '', target: '', sourceName: '', targetName: '', ticket: '', consent: false });
  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch });
  const option = (m: SupportMember) => ({ id: m.id, label: p.option(number(memberNumber(trip.members, m.id)), m.displayNameMasked, s.roles[m.role], time(m.joinedAt)) });
  const ready = f.source !== '' && f.target !== '' && f.source !== f.target && f.sourceName.trim() !== '' && f.targetName.trim() !== '' && f.consent && ticketOk(f.ticket);
  return (
    <SecureDialog
      title={p.title} body={<p>{p.body}</p>} confirm={p.confirm} danger reason={reason} disabled={!ready} onClose={onClose} onDone={onDone} onConflict={onConflict}
      work={(text) => {
        const body = {
          sourceMemberId: f.source, targetMemberId: f.target, sourceDisplayName: f.sourceName.trim(), targetDisplayName: f.targetName.trim(),
          reason: text, ticketRef: f.ticket.trim(), tripVersion: trip.version,
        };
        return api.mergeSupportMembers(trip.id, body, keyFor(body));
      }}
    >
      <SelectField label={p.source} required value={f.source} options={trip.members.filter((m) => m.isGuest).map(option)} onChange={(source) => set({ source, ...(source === f.target ? { target: '' } : {}) })} />
      <TextField label={p.sourceName} required maxLength={NAME_MAX} value={f.sourceName} onChange={(sourceName) => set({ sourceName })} hint={p.nameHint} />
      <SelectField label={p.target} required value={f.target} options={trip.members.filter((m) => m.id !== f.source).map(option)} onChange={(target) => set({ target })} />
      <TextField label={p.targetName} required maxLength={NAME_MAX} value={f.targetName} onChange={(targetName) => set({ targetName })} />
      <TicketField value={f.ticket} onChange={(ticket) => set({ ticket })} />
      <CheckLine checked={f.consent} onChange={(consent) => set({ consent })}>{p.consent}</CheckLine>
    </SecureDialog>
  );
}

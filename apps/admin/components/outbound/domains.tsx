'use client';
// A-13 Alan adları (ADM-05; EXT-01, AZ-04): yönlendirmenin gidebileceği siteler ve onay istekleri. Eklemek iki kişi ister;
// iptal tek kişiyle ama yeniden doğrulamayla (bir alan adı çok bağlantı kapatabilir).
import { useCallback, useEffect, useState } from 'react';
import { useCatalog, useWrite } from '@/components/catalog/hooks';
import { ItemForm } from '@/components/catalog/items-tab';
import { useSearchText } from '@/components/catalog/place-list';
import { ConfirmDialog, CsvButton, EmptyState, RoleNote, SelectField, TextArea, TextField } from '@/components/catalog/ui';
import { type Column, DataTable, Drawer, FieldRow, Icons, Pill, type Tone, useToast } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { ApiError, api, type DomainRequest, type OutboundDomain } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { domainValue } from '@/lib/outbound';
import { useSession } from '@/lib/session';
import { usePages } from '@/lib/use-pages';

const STATE_TONE: Record<OutboundDomain['state'], Tone> = { approved: 'pos', revoked: 'neg', not_approved: 'neutral' };
const REQUEST_TONE: Record<DomainRequest['status'], Tone> = { pending: 'warn', approved: 'pos', rejected: 'neg', withdrawn: 'neutral' };

export function Domains({ item, onItem, onChanged }: { item: string | undefined; onItem: (item?: string) => void; onChanged: () => void }) {
  const { t, allowed } = useCatalog();
  const p = t.outbound.domains;
  const toast = useToast();
  const [tick, setTick] = useState(0);
  const changed = () => {
    setTick((n) => n + 1);
    onChanged();
  };
  const add = allowed('adminRequestDomain') && <button type="button" className="ig-primary" onClick={() => onItem('yeni')}><Icons.Plus size={16} />{p.request}</button>;
  return (
    <>
      <p className="mb-4 max-w-prose text-sm text-fu-body">{p.lead}</p>
      <Requests tick={tick} item={item} onItem={onItem} onChanged={changed} add={add} />
      <div className="mt-6"><Allowed tick={tick} item={item} onItem={onItem} onChanged={changed} /></div>
      {item === 'yeni' && allowed('adminRequestDomain') && (
        <Drawer title={p.request} onClose={() => onItem()}>
          <RequestForm onSaved={() => { onItem(); changed(); toast(p.requested); }} />
        </Drawer>
      )}
    </>
  );
}

function Requests({ tick, item, onItem, onChanged, add }: { tick: number; item: string | undefined; onItem: (item?: string) => void; onChanged: () => void; add: React.ReactNode }) {
  const { t, time, me, handle, allowed } = useCatalog();
  const p = t.outbound.domains;
  const [status, setStatus] = useState('pending');
  const [deciding, setDeciding] = useState<{ request: DomainRequest; action: 'approve' | 'reject' | 'withdraw' } | null>(null);
  const fetcher = useCallback((cursor?: string) => api.domainRequests({ status, cursor }), [status]);
  const pages = usePages(fetcher, handle);
  const { reload } = pages;
  useEffect(() => {
    if (tick > 0) void reload(true);
  }, [tick, reload]);
  const open = pages.rows?.find((x) => x.id === item) ?? null;
  const own = open !== null && open.requestedBy === me?.id;
  const decider = allowed('adminApproveDomainRequest');
  const columns: Column<DomainRequest>[] = [
    { key: 'domain', label: p.domain, sort: (x) => x.domain, render: (x) => <span className="ig-cell-main">{x.domain}</span> },
    { key: 'purpose', label: p.purpose, sort: (x) => x.purpose, render: (x) => <span className="flex flex-col"><span>{p.purposes[x.purpose]}</span>{x.partnerName !== null && <span className="ig-muted text-xs">{x.partnerName}</span>}</span> },
    { key: 'by', label: p.requestedBy, sort: (x) => x.requestedByName, render: (x) => x.requestedByName },
    { key: 'at', label: p.requestedAt, sort: (x) => x.requestedAt, render: (x) => time(x.requestedAt) },
    { key: 'status', label: p.state, sort: (x) => x.status, render: (x) => <Pill tone={REQUEST_TONE[x.status]}>{p.requestStatus[x.status]}</Pill> },
  ];
  return (
    <section aria-label={p.requests}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <FilterSelect label={p.state} value={status} onChange={setStatus} options={Object.entries(p.requestStatus).map(([id, label]) => ({ id, label }))} />
        {add}
      </div>
      <PagedList pages={pages}>
        {(rows) =>
          rows.length > 0 ? <DataTable<DomainRequest> title={p.requests} rows={rows} columns={columns} pageSize={10} onRowClick={(x) => onItem(x.id)} />
          : <p className="ig-muted text-sm">{status === 'pending' ? p.noRequests : p.noRequestsFilter}</p>
        }
      </PagedList>
      {open !== null && (
        <Drawer
          title={open.domain} sub={p.requestStatus[open.status]} onClose={() => onItem()} covered={deciding !== null}
          footer={open.status === 'pending' && (
            own ? <button type="button" className="ig-btn" onClick={() => setDeciding({ request: open, action: 'withdraw' })}>{p.withdraw}</button>
            : decider ? (
              <>
                <button type="button" className="ig-btn ig-danger" onClick={() => setDeciding({ request: open, action: 'reject' })}>{p.reject}</button>
                <button type="button" className="ig-primary" onClick={() => setDeciding({ request: open, action: 'approve' })}><Icons.Check size={16} />{p.approve}</button>
              </>
            ) : null
          )}
        >
          <div>
            <FieldRow label={p.purpose} value={p.purposes[open.purpose]} />
            {open.partnerName !== null && <FieldRow label={p.partner} value={open.partnerName} />}
            <FieldRow label={p.requestedBy} value={open.requestedByName} />
            <FieldRow label={p.requestedAt} value={time(open.requestedAt)} />
            {open.decidedByName !== null && <FieldRow label={p.decidedBy} value={`${open.decidedByName}${open.decidedAt === null ? '' : ` · ${time(open.decidedAt)}`}`} />}
          </div>
          {open.note !== null && <p className="whitespace-pre-line text-sm text-fu-body">{p.note}: {open.note}</p>}
          {open.decisionNote !== null && <p className="whitespace-pre-line text-sm text-fu-body">{p.decision}: {open.decisionNote}</p>}
          {open.status === 'pending' && (own ? <RoleNote>{p.own}</RoleNote> : decider ? <p className="text-sm text-fu-body">{p.approveCheck}</p> : <RoleNote>{p.readerNote}</RoleNote>)}
        </Drawer>
      )}
      {deciding !== null && <DecisionDialog {...deciding} onClose={() => setDeciding(null)} onDone={() => { setDeciding(null); onItem(); onChanged(); }} />}
    </section>
  );
}

function DecisionDialog({ request, action, onClose, onDone }: { request: DomainRequest; action: 'approve' | 'reject' | 'withdraw'; onClose: () => void; onDone: () => void }) {
  const { t } = useCatalog();
  const p = t.outbound.domains;
  const toast = useToast();
  const write = useWrite();
  const body = action === 'approve' ? p.approveBody(request.domain) : action === 'reject' ? p.rejectBody(request.domain) : p.withdrawBody(request.domain);
  return (
    <ConfirmDialog
      title={`${p[action]}: ${request.domain}`} confirm={p[action]} danger={action === 'reject'} busy={write.busy} failure={write.failure} onClose={onClose}
      body={<><p>{body}</p>{action === 'approve' && <p className="mt-2">{p.approveCheck}</p>}</>}
      reason={{ label: action === 'reject' ? p.reason : p.decisionNote, required: action === 'reject', max: 500 }}
      onConfirm={(text) => {
        const note = text === '' ? {} : { note: text };
        const send = () => (action === 'approve' ? api.approveDomainRequest(request.id, note) : action === 'reject' ? api.rejectDomainRequest(request.id, { reason: text }) : api.withdrawDomainRequest(request.id, note));
        void write.run(send).then((ok) => {
          if (!ok) return;
          toast(action === 'approve' ? p.approved : action === 'reject' ? p.rejected : p.withdrawn);
          onDone();
        });
      }}
    />
  );
}

function Allowed({ tick, item, onItem, onChanged }: { tick: number; item: string | undefined; onItem: (item?: string) => void; onChanged: () => void }) {
  const { t, number, day, handle, allowed } = useCatalog();
  const p = t.outbound.domains;
  const [text, setText] = useState('');
  const [purpose, setPurpose] = useState('');
  const [state, setState] = useState('');
  const [revoking, setRevoking] = useState<OutboundDomain | null>(null);
  const q = useSearchText(text);
  const fetcher = useCallback((cursor?: string) => api.outboundDomains({ q, purpose, state, cursor }), [q, purpose, state]);
  const pages = usePages(fetcher, handle);
  const { reload } = pages;
  useEffect(() => {
    if (tick > 0) void reload(true);
  }, [tick, reload]);
  const filtered = q !== '' || purpose !== '' || state !== '';
  const open = pages.rows?.find((x) => x.domain === item) ?? null;
  const columns: Column<OutboundDomain & { id: string }>[] = [
    { key: 'domain', label: p.domain, sort: (x) => x.domain, render: (x) => <span className="ig-cell-main">{x.domain}</span> },
    { key: 'purpose', label: p.purpose, sort: (x) => x.purpose, render: (x) => <span className="flex flex-col"><span>{p.purposes[x.purpose]}</span>{x.partners.length > 0 && <span className="ig-muted text-xs">{x.partners.map((a) => a.name).join(', ')}</span>}</span> },
    { key: 'state', label: p.state, sort: (x) => x.state, render: (x) => <Pill tone={STATE_TONE[x.state]}>{p.states[x.state]}</Pill> },
    { key: 'links', label: p.links, sort: (x) => x.activeLinkCount, render: (x) => number(x.activeLinkCount) },
    { key: 'approved', label: p.approvedBy, sort: (x) => x.approvedByName ?? '', render: (x) => x.approvedByName ?? '–' },
    { key: 'created', label: p.created, sort: (x) => x.createdAt, render: (x) => day(x.createdAt) },
  ];
  return (
    <section aria-label={p.title}>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <label className="ig-label min-w-60">
          {p.search}
          <input className="ig-field" type="search" value={text} maxLength={60} onChange={(e) => setText(e.target.value)} />
        </label>
        <FilterSelect label={p.purpose} value={purpose} onChange={setPurpose} options={Object.entries(p.purposes).map(([id, label]) => ({ id, label }))} />
        <FilterSelect label={p.state} value={state} onChange={setState} options={Object.entries(p.states).map(([id, label]) => ({ id, label }))} />
      </div>
      <PagedList pages={pages}>
        {(rows) =>
          rows.length > 0 ? (
            <DataTable<OutboundDomain & { id: string }>
              title={p.title} rows={rows.map((x) => ({ ...x, id: x.domain }))} columns={columns} pageSize={20} onRowClick={(x) => onItem(x.domain)}
              toolbar={<CsvButton disabled={false} onClick={() => downloadCsv('izinli-alan-adlari.csv', [p.domain, p.purpose, p.state, p.links, p.partners, p.addedBy, p.approvedBy, p.created, p.revokedAt], rows.map((x) => [
                x.domain, p.purposes[x.purpose], p.states[x.state], x.activeLinkCount, x.partners.map((a) => a.name).join(', '), x.addedByName, x.approvedByName ?? '', x.createdAt, x.revokedAt ?? '',
              ]))} />}
            />
          ) : filtered ? <EmptyState title={p.noMatchTitle} text={p.noMatchText} /> : <EmptyState title={p.emptyTitle} text={p.emptyText} />
        }
      </PagedList>
      {open !== null && (
        <Drawer
          title={open.domain} sub={p.states[open.state]} onClose={() => onItem()} covered={revoking !== null}
          footer={open.state !== 'revoked' && allowed('adminRevokeOutboundDomain') && <button type="button" className="ig-btn ig-danger" onClick={() => setRevoking(open)}>{p.revoke}</button>}
        >
          <div>
            <FieldRow label={p.purpose} value={p.purposes[open.purpose]} />
            <FieldRow label={p.links} value={number(open.activeLinkCount)} />
            {open.partners.length > 0 && <FieldRow label={p.partners} value={open.partners.map((a) => a.name).join(', ')} />}
            <FieldRow label={p.addedBy} value={open.addedByName} />
            <FieldRow label={p.approvedBy} value={open.approvedByName ?? '–'} />
            <FieldRow label={p.created} value={day(open.createdAt)} />
            {open.revokedAt !== null && <FieldRow label={p.revokedAt} value={day(open.revokedAt)} />}
          </div>
        </Drawer>
      )}
      {revoking !== null && <RevokeDialog domain={revoking} onClose={() => setRevoking(null)} onDone={() => { setRevoking(null); onItem(); onChanged(); }} />}
    </section>
  );
}

/** İptal: önce kimlik, sonra işlem; doğrulama işlemi kendiliğinden göndermez, düğmeye yeniden basılır (SES-02). */
function RevokeDialog({ domain, onClose, onDone }: { domain: OutboundDomain; onClose: () => void; onDone: () => void }) {
  const { t, number } = useCatalog();
  const p = t.outbound.domains;
  const session = useSession();
  const toast = useToast();
  const write = useWrite();
  const [expired, setExpired] = useState(false);
  const until = session.me?.reauthValidUntil ?? null;
  const verified = !expired && until !== null && new Date(until).getTime() > Date.now();
  return (
    <ConfirmDialog
      title={p.revokeTitle} body={<p>{domain.activeLinkCount === 0 ? p.revokeNone(domain.domain) : p.revokeBody(domain.domain, number(domain.activeLinkCount))}</p>} confirm={verified ? p.revoke : p.reauthButton} danger busy={write.busy} failure={write.failure} onClose={onClose}
      reason={{ label: p.reason, required: true, max: 500 }}
      onConfirm={(reason) => {
        if (!verified) {
          void session.reauth().then((ok) => {
            if (ok) setExpired(false);
          });
          return;
        }
        void write
          .run(async () => {
            try {
              await api.revokeOutboundDomain(domain.domain, reason);
            } catch (err) {
              if (err instanceof ApiError && (err.problem?.code ?? err.kind) === 'reauth-required') setExpired(true);
              throw err;
            }
          })
          .then((ok) => {
            if (!ok) return;
            toast(p.revoked);
            onDone();
          });
      }}
    >
      {!verified && <p className="flex items-center gap-2 text-sm text-fu-body"><Icons.Shield size={16} />{p.reauthNeeded}</p>}
    </ConfirmDialog>
  );
}

const keyOf = (pointer: string) => pointer.slice(1);

function RequestForm({ onSaved }: { onSaved: () => void }) {
  const { t } = useCatalog();
  const p = t.outbound.domains;
  const write = useWrite();
  const [text, setText] = useState('');
  const [purpose, setPurpose] = useState<'direct' | 'affiliate'>('direct');
  const [note, setNote] = useState('');
  const [checked, setChecked] = useState(false);
  const domain = domainValue(text);
  const error = write.failure?.fields['/domain'] ?? (checked && domain === null ? p.domainBad : undefined);
  const submit = () => {
    setChecked(true);
    if (domain === null) return;
    void write.run(() => api.requestDomain({ domain, purpose, ...(note.trim() === '' ? {} : { note: note.trim() }) })).then((ok) => {
      if (ok) onSaved();
    });
  };
  return (
    <ItemForm onSubmit={submit} busy={write.busy} failure={write.failure} known={(x) => ['domain', 'note'].includes(keyOf(x))}>
      <TextField label={p.domain} required maxLength={300} inputMode="url" value={text} onChange={setText} error={error} hint={p.domainHint} />
      {domain !== null && domain !== text.trim() && <p role="status" className="text-sm text-fu-body">{p.willRequest(domain)}</p>}
      <SelectField label={p.purpose} required empty={null} value={purpose} onChange={(v) => setPurpose(v as 'direct' | 'affiliate')} options={[{ id: 'direct', label: p.purposes.direct }, { id: 'affiliate', label: p.purposes.affiliate }]} hint={p.purposeHint} />
      <TextArea label={p.note} maxLength={500} value={note} onChange={setNote} error={write.failure?.fields['/note']} hint={p.noteHint} />
    </ItemForm>
  );
}

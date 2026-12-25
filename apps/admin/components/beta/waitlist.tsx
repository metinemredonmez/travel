'use client';
// A-12 Bekleme listesi (ADM-09, ACC-03): seçip davet etme, listeden çıkarma ve geri alma. Adres maskelidir; arama ve dışa
// aktarma yoktur (API-02, LOG-02). Davet dış gönderimdir: yeniden doğrulama ister, kodu ve e-postayı arka plan işi hazırlar.
import { useCallback, useState } from 'react';
import { useAttemptKey, useCatalog } from '@/components/catalog/hooks';
import { EmptyState, TextField } from '@/components/catalog/ui';
import { Card, type Column, DataTable, Drawer, FieldRow, Pill, useToast } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { SecureDialog } from '@/components/secure-dialog';
import { api, type WaitlistCounts, type WaitlistEntry, type WaitlistInviteResult } from '@/lib/api';
import { canInvite, countInvites, ENTRY_TONE, entryState, firstInvitable, INVITE_BATCH, INVITE_DAYS, INVITE_OUTCOMES, MARKETING, WAITLIST_STATUSES } from '@/lib/beta';
import { whole } from '@/lib/providers';
import { usePages } from '@/lib/use-pages';
import { usePolling } from '@/lib/use-refresh';

const QUICK = 10;
const POLL_MS = 5000;

export function Waitlist({ item, onItem }: { item: string | undefined; onItem: (item?: string) => void }) {
  const { t, number, time, day, handle } = useCatalog();
  const p = t.beta.list;
  const toast = useToast();
  const [filters, setFilters] = useState({ status: '', marketing: '' });
  const { status, marketing } = filters;
  const [counts, setCounts] = useState<WaitlistCounts | null>(null);
  const fetcher = useCallback(async (cursor?: string, auto?: boolean) => {
    const page = await api.waitlist({ status, marketing, cursor }, auto);
    setCounts(page.counts);
    return page;
  }, [status, marketing]);
  const pages = usePages(fetcher, handle);
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [inviting, setInviting] = useState<readonly string[] | null>(null);
  const [moving, setMoving] = useState<{ entry: WaitlistEntry; remove: boolean } | null>(null);
  const [result, setResult] = useState<WaitlistInviteResult['results'] | null>(null);
  const rows = pages.rows ?? [];
  // Süzgeç değişince ya da kişi artık davet edilemiyorsa seçimden düşer: görünmeyen kimseye davet gitmez.
  const chosen = picked.filter((id) => rows.some((x) => x.id === id && canInvite(x)));
  const full = chosen.length >= INVITE_BATCH;
  const open = rows.find((x) => x.id === item) ?? null;
  const filtered = status !== '' || marketing !== '';
  const preparing = rows.some((x) => entryState(x) === 'preparing');
  // Davet hazırlanırken durum kendiliğinden yenilenir; tek sayfa okunduysa (daha eskileri getirilmiş liste kısalmasın).
  usePolling(useCallback((auto: boolean) => pages.reload(true, auto), [pages.reload]), POLL_MS, preparing && rows.length <= 50);
  const clear = <button type="button" className="ig-btn" onClick={() => setFilters({ status: '', marketing: '' })}>{t.clearFilters}</button>;
  const toggle = (id: string) => setPicked(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);
  const quick = firstInvitable(rows, QUICK);
  const columns: Column<WaitlistEntry>[] = [
    { key: 'pick', label: p.select, width: 56, render: (x) => (canInvite(x) ? <input type="checkbox" className="size-4 accent-[var(--ig-accent)]" checked={chosen.includes(x.id)} disabled={full && !chosen.includes(x.id)} aria-label={p.selectOne(x.emailMasked)} onChange={() => toggle(x.id)} /> : null) },
    { key: 'email', label: p.email, render: (x) => <span className="ig-cell-main">{x.emailMasked}</span> },
    { key: 'status', label: p.status, sort: entryState, render: (x) => <Pill tone={ENTRY_TONE[entryState(x)]}>{p.states[entryState(x)]}</Pill> },
    { key: 'joined', label: p.joined, sort: (x) => x.createdAt, render: (x) => day(x.createdAt) },
    { key: 'city', label: p.city, sort: (x) => x.city ?? '', render: (x) => x.city ?? '—' },
    { key: 'marketing', label: p.marketing, sort: (x) => x.marketing, render: (x) => p.marketings[x.marketing] },
    { key: 'until', label: p.until, sort: (x) => x.inviteExpiresAt ?? '', render: (x) => (x.inviteExpiresAt === null ? '—' : day(x.inviteExpiresAt)) },
  ];
  const shares = result === null ? null : countInvites(result);
  return (
    <>
      <p className="mb-3 max-w-prose text-sm text-fu-body">{p.lead}</p>
      {counts !== null && (
        <dl className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
          {(['waiting', 'invited', 'joined', 'removed'] as const).map((k) => (
            <div key={k} className="ig-card flex flex-col gap-1"><dt className="ig-muted text-sm">{p.counts[k]}</dt><dd className="text-xl text-fu-ink">{number(counts[k])}</dd></div>
          ))}
        </dl>
      )}
      {shares !== null && (
        <div className="mb-4" role="status">
          <Card title={p.result} action={<button type="button" className="ig-btn" onClick={() => setResult(null)}>{p.resultClose}</button>}>
            <ul className="flex flex-col gap-1 text-sm text-fu-body">{INVITE_OUTCOMES.filter((k) => shares[k] > 0).map((k) => <li key={k}>{p.outcomes[k](number(shares[k]))}</li>)}</ul>
            {shares.invited > 0 && <p className="ig-muted mt-2 text-sm">{p.resultHint}</p>}
          </Card>
        </div>
      )}
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <FilterSelect label={p.status} value={status} onChange={(v) => setFilters({ ...filters, status: v })} options={WAITLIST_STATUSES.map((id) => ({ id, label: p.statuses[id] }))} />
        <FilterSelect label={p.marketing} value={marketing} onChange={(v) => setFilters({ ...filters, marketing: v })} options={MARKETING.map((id) => ({ id, label: p.marketings[id] }))} />
        {filtered && clear}
      </div>
      <PagedList pages={pages}>
        {(all) =>
          all.length > 0 ? (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-2" aria-live="polite">
                <button type="button" className="ig-primary" disabled={chosen.length === 0} onClick={() => setInviting(chosen)}>{chosen.length === 0 ? p.inviteOne : p.invite(number(chosen.length))}</button>
                {quick.length > 1 && <button type="button" className="ig-btn" onClick={() => setPicked(quick)}>{p.selectFirst(number(quick.length))}</button>}
                {chosen.length > 0 && <button type="button" className="ig-btn" onClick={() => setPicked([])}>{p.clearSelection}</button>}
                {full && <span className="ig-muted text-sm">{p.max}</span>}
              </div>
              <DataTable<WaitlistEntry> title={p.title} rows={all} columns={columns} pageSize={20} onRowClick={(x) => onItem(x.id)} />
            </>
          )
          : filtered ? <EmptyState title={p.noMatchTitle} text={p.noMatchText} action={clear} />
          : <EmptyState title={p.emptyTitle} text={p.emptyText} />
        }
      </PagedList>
      <p className="ig-muted mt-3 text-xs">{p.privacy}</p>
      {open !== null && (
        <Drawer
          title={open.emailMasked} sub={p.states[entryState(open)]} onClose={() => onItem()} covered={moving !== null || inviting !== null}
          footer={open.status === 'removed'
            ? <button type="button" className="ig-btn" onClick={() => setMoving({ entry: open, remove: false })}>{p.restore}</button>
            : (
              <>
                <button type="button" className="ig-btn ig-danger" onClick={() => setMoving({ entry: open, remove: true })}>{p.remove}</button>
                {canInvite(open) && <button type="button" className="ig-primary" onClick={() => setInviting([open.id])}>{entryState(open) === 'expired' ? p.inviteAgain : p.inviteOne}</button>}
              </>
            )}
        >
          <div>
            <FieldRow label={p.joined} value={time(open.createdAt)} />
            <FieldRow label={p.source} value={p.sources[open.source]} />
            <FieldRow label={p.city} value={open.city ?? '—'} />
            <FieldRow label={p.marketing} value={p.marketings[open.marketing]} />
            {open.invitedAt !== null && <FieldRow label={p.invitedAt} value={time(open.invitedAt)} />}
            {open.invitedByName !== null && <FieldRow label={p.invitedBy} value={open.invitedByName} />}
            {open.inviteExpiresAt !== null && <FieldRow label={p.until} value={time(open.inviteExpiresAt)} />}
            {open.removedAt !== null && <FieldRow label={p.removedAt} value={time(open.removedAt)} />}
          </div>
        </Drawer>
      )}
      {inviting !== null && (
        <InviteDialog
          ids={inviting} onClose={() => setInviting(null)}
          onDone={(r) => {
            setInviting(null);
            setPicked([]);
            onItem();
            setResult(r.results);
            void pages.reload(true);
          }}
        />
      )}
      {moving !== null && (
        <SecureDialog
          title={moving.remove ? p.removeTitle : p.restoreTitle} confirm={moving.remove ? p.remove : p.restore} danger={moving.remove}
          body={<div className="flex flex-col gap-2"><p className="text-fu-ink">{moving.entry.emailMasked}</p><p>{moving.remove ? p.removeBody : p.restoreBody}</p></div>}
          work={() => (moving.remove ? api.removeWaitlistEntry(moving.entry.id) : api.restoreWaitlistEntry(moving.entry.id))}
          onDone={() => {
            toast(moving.remove ? p.removed : p.restored);
            setMoving(null);
            onItem();
            void pages.reload(true);
          }}
          onClose={() => setMoving(null)}
        />
      )}
    </>
  );
}

function InviteDialog({ ids, onClose, onDone }: { ids: readonly string[]; onClose: () => void; onDone: (r: WaitlistInviteResult) => void }) {
  const { t, number } = useCatalog();
  const p = t.beta.list;
  const keyFor = useAttemptKey();
  const [days, setDays] = useState(String(INVITE_DAYS.default));
  const validDays = whole(days, 1, INVITE_DAYS.max);
  const count = number(ids.length);
  return (
    <SecureDialog<WaitlistInviteResult>
      title={p.inviteTitle(count)} body={<p>{p.inviteBody}</p>} confirm={p.invite(count)} disabled={validDays === null} onClose={onClose} onDone={onDone}
      work={() => {
        const body = { entryIds: [...ids], validDays: validDays ?? INVITE_DAYS.default };
        return api.inviteWaitlist(body, keyFor(body));
      }}
    >
      <TextField label={p.days} required inputMode="numeric" maxLength={2} value={days} onChange={setDays} hint={p.daysHint} error={validDays === null ? p.daysBad : undefined} />
    </SecureDialog>
  );
}

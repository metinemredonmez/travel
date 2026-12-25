'use client';
// A-19 Telefon bildirimi sekmesi (G-07): bildirim ve cihaz başına tek satır. Metin ve cihaz anahtarı panele gelmez (LOG-02).
import { useCallback, useEffect, useState } from 'react';
import { useCatalog } from '@/components/catalog/hooks';
import { CsvButton } from '@/components/deliveries/shared';
import { type Column, DataTable, Drawer, FieldRow, Pill, type Tone } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { api, type PushDelivery } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { label, reasonText } from '@/lib/ops-codes';
import { useSession } from '@/lib/session';
import { usePages } from '@/lib/use-pages';

const TONE: Record<PushDelivery['status'], Tone> = { sent: 'pos', skipped: 'neutral', revoked: 'neutral', failed: 'neg' };

export function Push({ tick }: { tick: number }) {
  const { m, t: cat, time, number } = useCatalog();
  const p = cat.consents;
  const t = m.deliveriesPage;
  const { handle } = useSession();
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState<PushDelivery | null>(null);
  const fetcher = useCallback((cursor?: string) => api.pushDeliveries({ status, cursor }), [status]);
  const pages = usePages(fetcher, handle);
  const { reload } = pages;
  useEffect(() => {
    if (tick > 0) void reload(true);
  }, [tick, reload]);
  const notice = (r: PushDelivery) => label(p.notices, r.noticeType);
  const who = (r: PushDelivery) => r.toMasked ?? t.addressDeleted;
  const why = (r: PushDelivery) => (r.errorCode === null ? null : reasonText(m.codes, r.errorCode));
  const columns: Column<PushDelivery>[] = [
    { key: 'at', label: t.created, sort: (r) => r.createdAt, render: (r) => time(r.createdAt) },
    { key: 'notice', label: p.notice, sort: notice, render: (r) => <span className="ig-cell-main">{notice(r)}</span> },
    { key: 'to', label: p.account, render: who },
    { key: 'device', label: p.device, sort: (r) => r.platform, render: (r) => p.devices[r.platform] },
    { key: 'status', label: m.ops.status, sort: (r) => r.status, render: (r) => <Pill tone={TONE[r.status]}>{p.pushStatus[r.status]}</Pill> },
    { key: 'reason', label: m.ops.reasonCode, render: (r) => why(r) ?? m.ops.none },
    { key: 'attempts', label: m.ops.attempts, sort: (r) => r.attempts, render: (r) => number(r.attempts) },
  ];
  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <FilterSelect label={m.ops.status} value={status} onChange={setStatus} options={Object.entries(p.pushStatus).map(([id, l]) => ({ id, label: l }))} />
      </div>
      <PagedList pages={pages}>
        {(rows) => (
          <DataTable<PushDelivery>
            title={p.pushTitle} rows={rows} columns={columns} pageSize={20} empty={p.pushEmpty} onRowClick={setOpen}
            searchText={(r) => `${notice(r)} ${r.toMasked ?? ''} ${r.errorCode ?? ''} ${r.id}`}
            toolbar={
              <CsvButton rows={rows} onClick={() => downloadCsv('telefon-bildirimleri.csv', [t.created, p.notice, p.account, p.device, m.ops.status, m.ops.reasonCode, m.ops.attempts, p.lastTry], rows.map((r) => [
                r.createdAt, notice(r), who(r), p.devices[r.platform], p.pushStatus[r.status], r.errorCode, r.attempts, r.updatedAt,
              ]))} />
            }
          />
        )}
      </PagedList>
      {open !== null && (
        <Drawer title={notice(open)} sub={who(open)} onClose={() => setOpen(null)}>
          <FieldRow label={m.ops.status} value={<Pill tone={TONE[open.status]}>{p.pushStatus[open.status]}</Pill>} />
          {(open.status === 'skipped' || open.status === 'revoked') && <p className="text-sm text-fu-body">{p.pushStatusText[open.status]}</p>}
          {open.errorCode !== null && <FieldRow label={m.ops.reasonCode} value={<span className="flex flex-col items-end text-right">{why(open)}<code className="ig-muted text-xs">{open.errorCode}</code></span>} />}
          <FieldRow label={p.device} value={p.devices[open.platform]} />
          <FieldRow label={m.ops.attempts} value={number(open.attempts)} />
          <FieldRow label={t.created} value={time(open.createdAt)} />
          <FieldRow label={p.lastTry} value={time(open.updatedAt)} />
        </Drawer>
      )}
    </>
  );
}

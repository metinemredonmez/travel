'use client';
// A-23 Satış bildirimleri (ADM-18): sağlayıcının bildirdiği rezervasyon olayları. Kişi bilgisi ve tutar gelmez, tutulmaz.
import { useCallback, useState } from 'react';
import { useCatalog } from '@/components/catalog/hooks';
import { GuardedLink } from '@/components/catalog/leave-guard';
import { CsvButton, EmptyState } from '@/components/catalog/ui';
import { type Column, DataTable, Drawer, FieldRow, Pill } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { api, type ProviderBooking } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { BOOKING_EVENTS, BOOKING_TONE } from '@/lib/providers';
import { usePages } from '@/lib/use-pages';

type Row = ProviderBooking & { id: string };

export function Bookings({ item, onItem }: { item: string | undefined; onItem: (item?: string) => void }) {
  const { t, day, time, handle } = useCatalog();
  const p = t.providers.bookings;
  const [event, setEvent] = useState('');
  const fetcher = useCallback(async (cursor?: string) => {
    const page = await api.providerBookings({ event, cursor });
    return { ...page, items: page.items.map((x): Row => ({ ...x, id: x.eventRef })) };
  }, [event]);
  const pages = usePages(fetcher, handle);
  const open = pages.rows?.find((x) => x.id === item) ?? null;
  const clear = <button type="button" className="ig-btn" onClick={() => setEvent('')}>{t.clearFilters}</button>;
  const columns: Column<Row>[] = [
    { key: 'at', label: p.happened, sort: (x) => x.happenedAt, render: (x) => time(x.happenedAt) },
    { key: 'event', label: p.event, sort: (x) => x.event, render: (x) => <Pill tone={BOOKING_TONE[x.event]}>{p.events[x.event]}</Pill> },
    { key: 'place', label: p.place, sort: (x) => x.placeName ?? '', render: (x) => x.placeName ?? <span className="ig-muted">{p.noPlace}</span> },
    { key: 'product', label: p.product, sort: (x) => x.productCode, render: (x) => x.productCode },
    { key: 'day', label: p.day, sort: (x) => x.travelDate ?? '', render: (x) => (x.travelDate === null ? '—' : day(x.travelDate)) },
  ];
  const exportCsv = (rows: Row[]) =>
    downloadCsv('satis-bildirimleri.csv', [p.happened, p.event, p.place, p.product, p.day, p.ref], rows.map((x) => [x.happenedAt, p.events[x.event], x.placeName ?? '', x.productCode, x.travelDate ?? '', x.eventRef]));
  return (
    <>
      <p className="mb-3 max-w-prose text-sm text-fu-body">{p.lead}</p>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <FilterSelect label={p.event} value={event} onChange={setEvent} options={BOOKING_EVENTS.map((id) => ({ id, label: p.events[id] }))} />
        {event !== '' && clear}
      </div>
      <PagedList pages={pages}>
        {(rows) =>
          rows.length > 0 ? <DataTable<Row> title={p.title} rows={rows} columns={columns} pageSize={20} onRowClick={(x) => onItem(x.id)} toolbar={<CsvButton disabled={false} onClick={() => exportCsv(rows)} />} />
          : event !== '' ? <EmptyState title={p.noMatchTitle} text={p.noMatchText} action={clear} />
          : <EmptyState title={p.emptyTitle} text={p.emptyText} />
        }
      </PagedList>
      {open !== null && (
        <Drawer title={p.events[open.event]} sub={time(open.happenedAt)} onClose={() => onItem()}>
          <div>
            <FieldRow label={p.place} value={open.placeId === null ? p.noPlace : <GuardedLink className="text-fu-accent-text hover:underline" href={`/tesisler#${open.placeId}/dis-baglantilar`}>{open.placeName ?? open.placeId}</GuardedLink>} />
            <FieldRow label={p.product} value={open.productCode} />
            <FieldRow label={p.day} value={open.travelDate === null ? '—' : day(open.travelDate)} />
            <FieldRow label={p.ref} value={open.eventRef} />
          </div>
          {open.placeId === null && <p className="ig-muted text-sm">{p.noPlaceHint}</p>}
        </Drawer>
      )}
    </>
  );
}

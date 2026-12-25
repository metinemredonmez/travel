'use client';
// A-23 Bağlı ürünler (ADM-18): satışta mı, sitede görünüyor mu, güncel fiyatı, tıklaması ve satışı. Fiyat yalnız saklama
// süresi içinde gösterilir; süresi dolan tutar yazılmaz.
import { useCallback, useState } from 'react';
import { useCatalog, useWrite } from '@/components/catalog/hooks';
import { GuardedLink } from '@/components/catalog/leave-guard';
import { useSearchText } from '@/components/catalog/place-list';
import { ConfirmDialog, CsvButton, EmptyState, RoleNote } from '@/components/catalog/ui';
import { type Column, DataTable, Drawer, FieldRow, Icons, Pill, useToast } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { api, type OfferProvider, type ProviderProduct } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { linkTone } from '@/lib/outbound';
import { freshPrice, priceText, PRODUCT_STATUSES, PRODUCT_TONE } from '@/lib/providers';
import { usePages } from '@/lib/use-pages';
import { RequestStatus, useProviderRequest } from './request';

const LINK = 'inline-flex items-center gap-1 self-start text-sm text-fu-accent-text hover:underline';

export function Products({ provider, item, onItem, onFind, onChanged }: { provider: OfferProvider; item: string | undefined; onItem: (item?: string) => void; onFind: () => void; onChanged: () => void }) {
  const { t, lang, number, time, handle, allowed } = useCatalog();
  const p = t.providers.products;
  const states = t.outbound.states;
  const toast = useToast();
  const [text, setText] = useState('');
  const [status, setStatus] = useState('');
  const [removing, setRemoving] = useState<ProviderProduct | null>(null);
  const q = useSearchText(text);
  const fetcher = useCallback((cursor?: string) => api.providerProducts({ q, status, cursor }), [q, status]);
  const pages = usePages(fetcher, handle);
  const write = useWrite(() => pages.reload(true));
  const writable = allowed('adminLinkProviderProduct');
  const open = pages.rows?.find((x) => x.id === item) ?? null;
  const filtered = q !== '' || status !== '';
  const clear = <button type="button" className="ig-btn" onClick={() => { setText(''); setStatus(''); }}>{t.clearFilters}</button>;
  const find = writable && <button type="button" className="ig-primary" onClick={onFind}><Icons.Search size={16} />{p.find}</button>;
  const name = (x: ProviderProduct) => x.label ?? x.productCode;
  const price = (x: ProviderProduct): string | null => {
    const v = freshPrice(x, Date.now());
    return v === null ? null : priceText(v, x.currency, lang);
  };
  const columns: Column<ProviderProduct>[] = [
    { key: 'name', label: p.product, sort: name, render: (x) => <span className="flex flex-col"><span className="ig-cell-main">{name(x)}</span><span className="ig-muted text-xs">{x.productCode}</span></span> },
    { key: 'place', label: p.place, sort: (x) => x.placeName, render: (x) => <span className="flex flex-col"><span>{x.placeName}</span>{x.experienceName !== null && <span className="ig-muted text-xs">{x.experienceName}</span>}</span> },
    { key: 'status', label: p.status, sort: (x) => x.status, render: (x) => <Pill tone={PRODUCT_TONE[x.status]}>{p.statuses[x.status]}</Pill> },
    { key: 'state', label: p.state, sort: (x) => x.linkState, render: (x) => <Pill tone={linkTone(x.linkState)}>{states[x.linkState]}</Pill> },
    { key: 'price', label: p.price, sort: (x) => freshPrice(x, Date.now()) ?? -1, render: (x) => price(x) ?? <span className="ig-muted">{p.noPrice}</span> },
    { key: 'clicks', label: p.clicks, sort: (x) => x.clicks30d, render: (x) => number(x.clicks30d) },
    { key: 'bookings', label: p.bookings, sort: (x) => x.bookings, render: (x) => number(x.bookings) },
  ];
  const exportCsv = (rows: ProviderProduct[]) =>
    downloadCsv('bagli-urunler.csv', [p.product, p.code, p.place, p.experience, p.status, p.state, p.clicks, p.bookings, p.checked, p.created], rows.map((x) => [
      name(x), x.productCode, x.placeName, x.experienceName ?? '', p.statuses[x.status], states[x.linkState], x.clicks30d, x.bookings, x.checkedAt, x.createdAt,
    ]));
  return (
    <>
      <p className="mb-3 max-w-prose text-sm text-fu-body">{p.lead}</p>
      {!writable && <div className="mb-3"><RoleNote>{p.readerNote}</RoleNote></div>}
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <label className="ig-label min-w-60">
          {p.search}
          <input className="ig-field" type="search" value={text} maxLength={60} placeholder={p.searchHint} onChange={(e) => setText(e.target.value)} />
        </label>
        <FilterSelect label={p.status} value={status} onChange={setStatus} options={PRODUCT_STATUSES.map((id) => ({ id, label: p.statuses[id] }))} />
        {(filtered || text !== '') && clear}
      </div>
      <PagedList pages={pages}>
        {(rows) =>
          rows.length > 0 ? <DataTable<ProviderProduct> title={p.title} rows={rows} columns={columns} pageSize={20} onRowClick={(x) => onItem(x.id)} toolbar={<><CsvButton disabled={false} onClick={() => exportCsv(rows)} />{find}</>} />
          : filtered ? <EmptyState title={p.noMatchTitle} text={p.noMatchText} action={clear} />
          : <EmptyState title={p.emptyTitle} text={p.emptyText} action={find} />
        }
      </PagedList>
      {open !== null && (
        <Drawer
          title={name(open)} sub={open.placeName} onClose={() => onItem()} covered={removing !== null}
          footer={writable && <button type="button" className="ig-btn ig-danger" onClick={() => { write.clear(); setRemoving(open); }}><Icons.Trash size={15} />{p.unlink}</button>}
        >
          <div>
            <div className="mb-2 flex flex-col items-start gap-1.5">
              <Pill tone={PRODUCT_TONE[open.status]}>{p.statuses[open.status]}</Pill>
              <p className="text-sm text-fu-body">{p.statusHelp[open.status]}</p>
            </div>
            <FieldRow label={p.state} value={states[open.linkState]} />
            {open.experienceName !== null && <FieldRow label={p.experience} value={open.experienceName} />}
            <FieldRow label={p.code} value={open.productCode} />
            {open.rating !== null && <FieldRow label={p.rating} value={t.providers.search.ratingValue(number(open.rating), number(open.reviewCount ?? 0))} />}
            <FieldRow label={p.clicks} value={number(open.clicks30d)} />
            <FieldRow label={p.bookings} value={number(open.bookings)} />
            <FieldRow label={p.checked} value={time(open.checkedAt)} />
            <FieldRow label={p.created} value={time(open.createdAt)} />
          </div>
          <Price key={open.id} provider={provider} product={open} text={price(open)} onDone={() => { void pages.reload(true); onChanged(); }} />
          <div className="flex flex-col gap-2 border-t border-fu-line pt-3">
            <p className="ig-muted text-sm">{t.outbound.stateHelp[open.linkState]}</p>
            <a className={LINK} href={open.url} target="_blank" rel="noopener noreferrer">{p.open}<Icons.ChevronRight size={14} /></a>
            <GuardedLink className={LINK} href={`/dis-baglantilar#baglantilar/${open.linkId}`}>{p.openLink}<Icons.ChevronRight size={14} /></GuardedLink>
            <GuardedLink className={LINK} href={`/tesisler#${open.placeId}/dis-baglantilar`}>{p.openPlace}<Icons.ChevronRight size={14} /></GuardedLink>
          </div>
        </Drawer>
      )}
      {removing !== null && (
        <ConfirmDialog
          title={p.unlinkTitle} body={<p>{p.unlinkBody(name(removing), removing.placeName)}</p>} confirm={p.unlink} danger busy={write.busy} failure={write.failure} onClose={() => setRemoving(null)}
          onConfirm={() => {
            const current = pages.rows?.find((x) => x.id === removing.id) ?? removing;
            void write.run(() => api.deleteOutboundLink(current.linkId, current.linkVersion)).then((ok) => {
              if (!ok) return;
              setRemoving(null);
              onItem();
              void pages.reload(true);
              onChanged();
              toast(p.unlinked);
            });
          }}
        />
      )}
    </>
  );
}

function Price({ provider, product, text, onDone }: { provider: OfferProvider; product: ProviderProduct; text: string | null; onDone: () => void }) {
  const { t, time } = useCatalog();
  const p = t.providers.products;
  const toast = useToast();
  const call = useProviderRequest(provider.code, (r) => {
    if (r.status === 'done') toast(p.refreshed);
    onDone();
  });
  const live = provider.enabled && provider.environment === 'production';
  return (
    <div className="flex flex-col items-start gap-2 border-t border-fu-line pt-3">
      <span className="text-sm text-fu-ink">{text === null || product.offerAt === null ? p.noPrice : p.priceAt(text, time(product.offerAt))}</span>
      <span className="ig-muted text-xs">{p.priceHint}</span>
      {live ? <button type="button" className="ig-btn" disabled={call.busy} onClick={() => call.start({ kind: 'price', productId: product.id })}><Icons.Refresh size={15} />{call.busy ? p.refreshing : p.refresh}</button>
      : <span className="text-sm text-fu-body">{provider.enabled ? p.sandbox : t.providers.search.offTitle}</span>}
      <RequestStatus call={call} />
    </div>
  );
}

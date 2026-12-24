'use client';
// A-23 Ürün bul (ADM-18): tesis seçilir, sağlayıcıda aranır, seçilen ürün tesise bağlanır. Adres kişiden alınmaz: sunucu
// sağlayıcının saklanan yanıtından okur (EXT-01). Sonuçlar en çok saklama süresi kadar durur.
import { useCallback, useState } from 'react';
import { useCatalog, useLoad, useWrite } from '@/components/catalog/hooks';
import { ItemForm } from '@/components/catalog/items-tab';
import { type PickedPlace, PlacePicker } from '@/components/catalog/place-picker';
import { EmptyState, Form, Loading, LoadError, RoleNote, SelectField, TextField } from '@/components/catalog/ui';
import { type Column, DataTable, Drawer, FieldRow, Icons, Pill, useToast } from '@/components/ingot/shell/kit';
import { api, type OfferProvider, type ProviderItem, type ProviderRequest } from '@/lib/api';
import { duration, priceText } from '@/lib/providers';
import { RequestStatus, useProviderRequest } from './request';

type Row = ProviderItem & { id: string };

function useItemText() {
  const { t, lang, number } = useCatalog();
  const p = t.providers.search;
  const one = (m: number): string => {
    const d = duration(m);
    return [d.days > 0 ? p.days(number(d.days)) : '', d.hours > 0 ? p.hours(number(d.hours)) : '', d.minutes > 0 ? p.minutes(number(d.minutes)) : ''].filter(Boolean).join(' ');
  };
  return {
    price: (x: ProviderItem) => (x.price === null ? '—' : priceText(x.price, x.currency, lang)),
    rating: (x: ProviderItem) => (x.rating === null ? p.noRating : p.ratingValue(number(x.rating), number(x.reviews))),
    length: (x: ProviderItem) => (x.minutes === null || x.minutes === 0 ? '—' : x.maxMinutes !== null && x.maxMinutes > x.minutes ? p.lengthRange(one(x.minutes), one(x.maxMinutes)) : one(x.minutes)),
  };
}

export function Search({ provider, onLinked, onConnection }: { provider: OfferProvider; onLinked: () => void; onConnection: () => void }) {
  const { t, number, time, allowed } = useCatalog();
  const p = t.providers;
  const s = p.search;
  const text = useItemText();
  const loadPlaces = useCallback(() => api.providerDestinations(provider.code), [provider.code]);
  const { data: places, error, reload } = useLoad(provider.enabled && provider.destinations > 0 ? loadPlaces : null);
  const [place, setPlace] = useState<PickedPlace | null>(null);
  const [chosen, setChosen] = useState('');
  const [term, setTerm] = useState('');
  const [checked, setChecked] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [asked, setAsked] = useState<PickedPlace | null>(null);
  const call = useProviderRequest(provider.code, () => setOpen(null));
  const connection = <button type="button" className="ig-btn" onClick={onConnection}>{p.openConnection}</button>;

  if (!provider.enabled) return <EmptyState title={s.offTitle} text={s.offText} action={connection} />;
  if (provider.destinations === 0) return <EmptyState title={s.noPlacesTitle} text={s.noPlacesText} action={connection} />;
  if (error !== null) return <LoadError error={error} onRetry={() => void reload()} />;
  if (places === null) return <Loading />;

  const destination = chosen !== '' ? chosen : (places[0]?.ref ?? '');
  const query = term.trim();
  const short = query.length === 1;
  const submit = () => {
    setChecked(true);
    if (place === null || short || destination === '') return;
    setAsked(place);
    call.start({ kind: 'search', placeId: place.id, destination, ...(query === '' ? {} : { term: query }) });
  };
  const result: ProviderRequest | null = call.request?.status === 'done' ? call.request : null;
  const rows: Row[] = (result?.items ?? []).map((x) => ({ ...x, id: x.code }));
  const shown = rows.find((x) => x.id === open) ?? null;
  const sandbox = result?.environment === 'sandbox';
  const columns: Column<Row>[] = [
    { key: 'title', label: s.product, sort: (x) => x.title, render: (x) => <span className="flex flex-col"><span className="ig-cell-main">{x.title}</span><span className="ig-muted text-xs">{x.code}</span></span> },
    { key: 'price', label: s.price, sort: (x) => x.price ?? 0, render: text.price },
    { key: 'rating', label: s.rating, sort: (x) => x.rating ?? 0, render: text.rating },
    { key: 'length', label: s.length, sort: (x) => x.minutes ?? 0, render: text.length },
    { key: 'linked', label: s.linked, sort: (x) => (x.linked ? 0 : 1), render: (x) => (x.linked ? <Pill tone="pos">{s.linked}</Pill> : null) },
  ];
  return (
    <>
      <p className="mb-3 max-w-prose text-sm text-fu-body">{s.lead}</p>
      {!allowed('adminLinkProviderProduct') && <div className="mb-3"><RoleNote>{s.adminNote}</RoleNote></div>}
      <Form onSubmit={submit} busy={call.busy} failure={call.failure} className="mb-4 grid grid-cols-1 items-start gap-4 md:grid-cols-3">
        <PlacePicker value={place} onChange={setPlace} required error={checked && place === null ? t.issues.required : undefined} />
        <SelectField label={s.destination} empty={null} value={destination} onChange={setChosen} options={places.map((x) => ({ id: x.ref, label: x.root ? s.whole(x.name) : x.name }))} hint={s.destinationHint} />
        <TextField label={s.term} maxLength={80} value={term} onChange={setTerm} hint={s.termHint} error={checked && short ? s.termShort : undefined} />
        <div><button type="submit" className="ig-primary" disabled={call.busy}><Icons.Search size={16} />{call.busy ? s.running : s.run}</button></div>
      </Form>
      <RequestStatus call={call} />
      {result !== null && rows.length === 0 && <EmptyState title={s.noneTitle} text={s.noneText} />}
      {result !== null && rows.length > 0 && (
        <>
          <p role="status" className="mb-3 text-sm text-fu-body">
            {asked !== null && `${asked.name}: `}{(result.total ?? 0) > rows.length ? s.found(number(rows.length), number(result.total ?? 0)) : s.foundAll(number(rows.length))} {s.until(time(result.expiresAt))}
            {sandbox && <span className="text-fu-negative-text"> {s.sandbox}</span>}
          </p>
          <DataTable<Row> title={s.title} rows={rows} columns={columns} pageSize={12} searchText={(x) => `${x.title} ${x.code}`} onRowClick={(x) => setOpen(x.id)} />
        </>
      )}
      {shown !== null && result !== null && asked !== null && (
        <Drawer title={shown.title} sub={asked.name} onClose={() => setOpen(null)}>
          <div>
            {shown.summary !== null && <p className="mb-2 text-sm text-fu-body">{shown.summary}</p>}
            <FieldRow label={s.price} value={text.price(shown)} />
            <FieldRow label={s.rating} value={text.rating(shown)} />
            <FieldRow label={s.length} value={text.length(shown)} />
            <FieldRow label={s.freeCancel} value={shown.freeCancel ? t.yes : t.no} />
            <FieldRow label={s.code} value={shown.code} />
            <a className="mt-3 inline-flex items-center gap-1 text-sm text-fu-accent-text hover:underline" href={shown.url} target="_blank" rel="noopener noreferrer">{s.open}<Icons.ChevronRight size={14} /></a>
          </div>
          {shown.linked ? <p role="status" className="text-sm text-fu-body">{s.linkedNote}</p>
          : sandbox ? <p className="text-sm text-fu-body">{s.sandbox}</p>
          : allowed('adminLinkProviderProduct') ? (
            <LinkProduct
              key={shown.id} request={result} place={asked} item={shown}
              onDone={() => {
                setOpen(null);
                void call.refresh();
                onLinked();
              }}
            />
          ) : <RoleNote>{s.adminNote}</RoleNote>}
        </Drawer>
      )}
    </>
  );
}

const KNOWN = ['label', 'experienceId'];
const keyOf = (pointer: string) => pointer.slice(1);

function LinkProduct({ request, place, item, onDone }: { request: ProviderRequest; place: PickedPlace; item: ProviderItem; onDone: () => void }) {
  const { t } = useCatalog();
  const s = t.providers.search;
  const toast = useToast();
  const write = useWrite();
  const [label, setLabel] = useState('');
  const [experienceId, setExperienceId] = useState('');
  const [checked, setChecked] = useState(false);
  const load = useCallback(() => api.experiences(place.id), [place.id]);
  const { data: experiences } = useLoad(load);
  const name = label.trim();
  const fields = Object.fromEntries(Object.entries(write.failure?.fields ?? {}).map(([k, v]) => [keyOf(k), v]));
  const submit = () => {
    setChecked(true);
    if (name === '') return;
    void write.run(() => api.linkProviderProduct({ requestId: request.id, code: item.code, label: name, ...(experienceId === '' ? {} : { experienceId }) })).then((ok) => {
      if (!ok) return;
      toast(s.done);
      onDone();
    });
  };
  return (
    <div className="flex flex-col gap-3 border-t border-fu-line pt-3">
      <span className="text-sm text-fu-ink">{s.linkTo(place.name)}</span>
      <ItemForm onSubmit={submit} busy={write.busy} failure={write.failure} known={(k) => KNOWN.includes(keyOf(k))} submit={s.link}>
        <TextField label={s.label} required maxLength={60} value={label} onChange={setLabel} error={checked && name === '' ? t.issues.required : fields.label} hint={s.labelHint} />
        {experiences !== null && experiences.length > 0 && (
          <SelectField label={s.experience} value={experienceId} onChange={setExperienceId} empty={s.wholePlace} options={experiences.map((x) => ({ id: x.id, label: x.name }))} error={fields.experienceId} />
        )}
      </ItemForm>
    </div>
  );
}

'use client';
// A-13 Bağlantılar ve A-03 "Dış bağlantılar" sekmesi (ADM-05): aynı tablo, süzgeç ve çekmece. Kanal bağlantısı salt
// okunurdur (İletişim sekmesinden gelir). Bağlantının sitede neden görünmediği durum rozetinde ve çekmecede yazar.
import { useCallback, useEffect, useState } from 'react';
import { useCatalog, useDraft, useLoad, useWrite } from '@/components/catalog/hooks';
import { ItemForm, RecordGone } from '@/components/catalog/items-tab';
import { GuardedLink } from '@/components/catalog/leave-guard';
import { useSearchText } from '@/components/catalog/place-list';
import { type PickedPlace, PlacePicker } from '@/components/catalog/place-picker';
import { ConfirmDialog, CsvButton, EmptyState, Loading, RoleNote, SelectField, TextField } from '@/components/catalog/ui';
import { type Column, DataTable, Drawer, FieldRow, Icons, Pill, useToast } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { type AdminPlace, type AffiliatePartner, api, type OutboundLink } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { leave } from '@/lib/leave';
import { LINK_STATES, linkTone, urlProblem } from '@/lib/outbound';
import { useOpenRecord, usePages } from '@/lib/use-pages';

/** Bağlantının okunur adı: elle eklenende etiket, kanalda kanalın türü. */
export function useLinkName() {
  const { t } = useCatalog();
  return (x: OutboundLink): string => x.label ?? (x.channelType === null ? x.allowedDomain : (t.outbound.channels[x.channelType] ?? x.allowedDomain));
}

/** Tesis ayrıntısındaki sekme. */
export function PlaceLinks({ place, item, onItem }: { place: AdminPlace; item: string | undefined; onItem: (item?: string) => void }) {
  const { t, allowed } = useCatalog();
  if (!allowed('adminListOutboundLinks')) return <RoleNote>{t.errors.forbidden}</RoleNote>;
  return (
    <>
      <p className="mb-3 max-w-prose text-sm text-fu-body">{t.outbound.links.placeLead}</p>
      <LinkTable place={{ id: place.id, name: place.name }} archived={place.status === 'archived'} item={item} onItem={onItem} />
    </>
  );
}

interface Filters {
  q: string;
  kind: string;
  partnerId: string;
  state: string;
  source: string;
}
const NONE: Filters = { q: '', kind: '', partnerId: '', state: '', source: '' };

export function LinkTable({ place, archived = false, item, onItem }: { place?: PickedPlace; archived?: boolean; item: string | undefined; onItem: (item?: string) => void }) {
  const { t, number, day, handle, allowed } = useCatalog();
  const o = t.outbound;
  const p = o.links;
  const toast = useToast();
  const linkName = useLinkName();
  const [filters, setFilters] = useState(NONE);
  const [removing, setRemoving] = useState<OutboundLink | null>(null);
  const { data: partnerList, error: partnerError, reload: reloadPartners } = useLoad(api.allAffiliatePartners);
  const partners = partnerList ?? [];
  const placeId = place?.id ?? '';
  const q = useSearchText(filters.q);
  const { kind, partnerId, state, source } = filters;
  const fetcher = useCallback((cursor?: string) => api.outboundLinks({ placeId, q, kind, partnerId, state, source, cursor }), [placeId, q, kind, partnerId, state, source]);
  const pages = usePages(fetcher, handle);
  // Form açılırken partnerin alan adı onayları tazelenir: onay başka bir ekranda verilmiş olabilir.
  useEffect(() => {
    if (item !== undefined) void reloadPartners(true);
  }, [item, reloadPartners]);
  const write = useWrite(() => pages.reload(true));
  const writable = allowed('adminCreateOutboundLink') && !archived;
  const { record: open, gone } = useOpenRecord(pages.rows, item);
  const editable = writable && open?.source === 'manual';
  const set = (patch: Partial<Filters>) => setFilters({ ...filters, ...patch });
  const filtered = q !== '' || kind !== '' || partnerId !== '' || state !== '' || source !== '';
  const clear = () => setFilters(NONE);
  const saved = () => {
    onItem();
    void pages.reload(true);
    toast(t.saved);
  };
  const add = writable && <button type="button" className="ig-primary" onClick={() => onItem('yeni')}><Icons.Plus size={16} />{p.add}</button>;
  const clearButton = <button type="button" className="ig-btn" onClick={clear}>{t.clearFilters}</button>;

  const columns: Column<OutboundLink>[] = [
    { key: 'name', label: p.name, sort: linkName, render: (x) => <span className="flex flex-col"><span className="ig-cell-main">{linkName(x)}</span><span className="ig-muted text-xs">{x.allowedDomain}</span></span> },
    ...(place === undefined ? [{ key: 'place', label: p.place, sort: (x: OutboundLink) => x.placeName, render: (x: OutboundLink) => <span className="flex flex-col"><span>{x.placeName}</span>{x.experienceName !== null && <span className="ig-muted text-xs">{x.experienceName}</span>}</span> }] : []),
    { key: 'kind', label: p.kind, sort: (x) => `${x.kind}${x.partnerName ?? ''}`, render: (x) => <span className="flex flex-col"><span>{o.kinds[x.kind]}</span><span className="ig-muted text-xs">{x.partnerName ?? o.sources[x.source]}</span></span> },
    { key: 'state', label: p.state, sort: (x) => x.state, render: (x) => <Pill tone={linkTone(x.state)}>{o.states[x.state]}</Pill> },
    { key: 'clicks', label: p.clicks, sort: (x) => x.clicks30d, render: (x) => number(x.clicks30d) },
    { key: 'updated', label: p.updated, sort: (x) => x.updatedAt, render: (x) => day(x.updatedAt) },
  ];
  const exportCsv = (rows: OutboundLink[]) =>
    downloadCsv('dis-baglantilar.csv', [p.name, p.place, p.experience, p.kind, p.partner, p.source, p.state, p.url, p.domain, p.clicks, p.clicksTotal, p.updated], rows.map((x) => [
      linkName(x), x.placeName, x.experienceName ?? '', o.kinds[x.kind], x.partnerName ?? '', o.sources[x.source], o.states[x.state], x.targetUrl, x.allowedDomain, x.clicks30d, x.clicksTotal, x.updatedAt,
    ]));

  return (
    <>
      {!allowed('adminCreateOutboundLink') && <div className="mb-3"><RoleNote>{o.roleNotes.links}</RoleNote></div>}
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <label className="ig-label min-w-60">
          {p.search}
          <input className="ig-field" type="search" value={filters.q} maxLength={60} placeholder={p.searchHint} onChange={(e) => set({ q: e.target.value })} />
        </label>
        <FilterSelect label={p.kind} value={kind} onChange={(v) => set({ kind: v })} options={Object.entries(o.kinds).map(([id, label]) => ({ id, label }))} />
        <FilterSelect label={p.partner} value={partnerId} onChange={(v) => set({ partnerId: v })} options={partners.map((x) => ({ id: x.id, label: x.name }))} />
        <FilterSelect label={p.state} value={state} onChange={(v) => set({ state: v })} options={LINK_STATES.map((id) => ({ id, label: o.states[id] }))} />
        <FilterSelect label={p.source} value={source} onChange={(v) => set({ source: v })} options={Object.entries(o.sources).map(([id, label]) => ({ id, label }))} />
        {(filtered || filters.q !== '') && clearButton}
      </div>
      <PagedList pages={pages}>
        {(rows) =>
          rows.length > 0 ? (
            <DataTable<OutboundLink> title={p.title} rows={rows} columns={columns} pageSize={20} onRowClick={(x) => onItem(x.id)} toolbar={<><CsvButton disabled={false} onClick={() => exportCsv(rows)} />{add}</>} />
          ) : filtered ? <EmptyState title={p.noMatchTitle} text={p.noMatchText} action={<>{clearButton}{add}</>} />
          : <EmptyState title={p.emptyTitle} text={place === undefined ? p.emptyText : p.emptyPlace} action={add} />
        }
      </PagedList>
      {item === 'yeni' && writable && (
        <Drawer title={p.add} sub={place?.name} onClose={() => leave(() => onItem())}>
          {partnerList === null && partnerError === null ? <Loading /> : <LinkForm item={null} place={place ?? null} partners={partners} onSaved={saved} onConflict={() => pages.reload(true)} />}
        </Drawer>
      )}
      {open !== null && (
        <Drawer
          title={editable ? p.edit : linkName(open)} sub={open.placeName} onClose={() => leave(() => onItem())} covered={removing !== null}
          footer={editable && <button type="button" className="ig-btn ig-danger" disabled={gone} onClick={() => { write.clear(); setRemoving(open); }}><Icons.Trash size={15} />{t.remove}</button>}
        >
          <LinkFacts link={open} />
          {editable && <RecordGone.Provider value={gone}><LinkForm key={open.id} item={open} place={null} partners={partners} onSaved={saved} onConflict={() => pages.reload(true)} /></RecordGone.Provider>}
        </Drawer>
      )}
      {removing !== null && (
        <ConfirmDialog
          title={p.removeTitle} body={<p>{p.removeBody(linkName(removing))}</p>} confirm={t.remove} danger busy={write.busy} failure={write.failure} onClose={() => setRemoving(null)}
          onConfirm={() => {
            const current = pages.rows?.find((x) => x.id === removing.id) ?? removing;
            void write.run(() => api.deleteOutboundLink(current.id, current.version)).then((ok) => {
              if (!ok) return;
              setRemoving(null);
              onItem();
              void pages.reload(true);
              toast(t.removed);
            });
          }}
        />
      )}
    </>
  );
}

/** Bağlantının değişmeyen bilgisi: durum ve nedeni, gideceği adres, tıklama. */
function LinkFacts({ link: x }: { link: OutboundLink }) {
  const { t, number, day } = useCatalog();
  const o = t.outbound;
  const p = o.links;
  return (
    <div>
      <div className="mb-2 flex flex-col items-start gap-1.5">
        <Pill tone={linkTone(x.state)}>{o.states[x.state]}</Pill>
        <p className="text-sm text-fu-body">{o.stateHelp[x.state]}</p>
      </div>
      <FieldRow label={p.place} value={<GuardedLink className="text-fu-accent-text hover:underline" href={`/tesisler#${x.placeId}/dis-baglantilar`}>{x.placeName}</GuardedLink>} />
      {x.experienceName !== null && <FieldRow label={p.experience} value={x.experienceName} />}
      <FieldRow label={p.kind} value={x.partnerName === null ? `${o.kinds[x.kind]} · ${o.sources[x.source]}` : `${o.kinds[x.kind]} · ${x.partnerName}`} />
      <FieldRow label={p.clicks} value={number(x.clicks30d)} />
      <FieldRow label={p.clicksTotal} value={number(x.clicksTotal)} />
      <FieldRow label={p.updated} value={day(x.updatedAt)} />
      <div className="mt-3 flex flex-col gap-1">
        <span className="ig-muted text-xs">{p.target}</span>
        <span className="break-all text-sm text-fu-ink">{x.targetUrl}</span>
        <a className="inline-flex items-center gap-1 self-start text-sm text-fu-accent-text hover:underline" href={x.targetUrl} target="_blank" rel="noopener noreferrer">{p.openTarget}<Icons.ChevronRight size={14} /></a>
      </div>
      {x.disclosure !== null && <p className="ig-muted mt-3 text-xs">{p.disclosure}: {x.disclosure}</p>}
      <p className="ig-muted mt-2 text-xs">{p.clicksHint}</p>
      {x.providerProductId !== null && (
        <div className="mt-3 flex flex-col gap-2 border-t border-fu-line pt-3">
          <p className="text-sm text-fu-body">{p.productNote}</p>
          <GuardedLink className="inline-flex items-center gap-1 self-start text-sm text-fu-accent-text hover:underline" href={`/saglayicilar#urunler/${x.providerProductId}`}>{p.openProduct}<Icons.ChevronRight size={14} /></GuardedLink>
        </div>
      )}
      {x.source === 'channel' && (
        <div className="mt-3 flex flex-col gap-2 border-t border-fu-line pt-3">
          <p className="text-sm text-fu-body">{p.channelNote}</p>
          <GuardedLink className="inline-flex items-center gap-1 self-start text-sm text-fu-accent-text hover:underline" href={`/tesisler#${x.placeId}/iletisim`}>{p.openContacts}<Icons.ChevronRight size={14} /></GuardedLink>
        </div>
      )}
    </div>
  );
}

const KEYS = ['placeId', 'experienceId', 'partnerId', 'label', 'url'];
const keyOf = (pointer: string) => pointer.slice(1);
const linkForm = (x: OutboundLink | null) => ({ label: x?.label ?? '', url: x?.url ?? '', active: x?.active ?? true });
const NO_GROUPS: readonly never[] = [];

function LinkForm({ item, place: fixed, partners, onSaved, onConflict }: { item: OutboundLink | null; place: PickedPlace | null; partners: readonly AffiliatePartner[]; onSaved: () => void; onConflict: () => unknown }) {
  const { t } = useCatalog();
  const o = t.outbound;
  const p = o.links;
  const write = useWrite(onConflict);
  const draft = useDraft(linkForm(item), NO_GROUPS);
  const { form: f, set } = draft;
  const [kind, setKind] = useState<'direct' | 'affiliate'>(item?.kind ?? (partners.length > 0 ? 'affiliate' : 'direct'));
  const [partnerId, setPartnerId] = useState(item?.partnerId ?? '');
  const [place, setPlace] = useState<PickedPlace | null>(fixed);
  const [experienceId, setExperienceId] = useState('');
  const [checked, setChecked] = useState(false);
  const wanted = place?.id ?? null;
  const loadPlace = useCallback(() => api.experiences(wanted ?? ''), [wanted]);
  const { data: experiences } = useLoad(item === null && wanted !== null ? loadPlace : null);
  useEffect(() => setExperienceId(''), [wanted]);
  const partner = partners.find((x) => x.id === partnerId) ?? null;
  const approved = (partner?.domains ?? []).filter((d) => d.state === 'approved').map((d) => d.domain);
  const problem = urlProblem(f.url);
  const local: Record<string, string> = {};
  if (checked) {
    if (item === null && place === null) local.placeId = t.issues.required;
    if (kind === 'affiliate' && partnerId === '') local.partnerId = t.issues.required;
    if (f.label.trim() === '') local.label = t.issues.required;
    if (problem !== null) local.url = p.errors[problem];
  }
  const errors: Record<string, string> = { ...Object.fromEntries(Object.entries(write.failure?.fields ?? {}).map(([k, v]) => [keyOf(k), v])), ...local };

  const submit = () => {
    setChecked(true);
    if ((item === null && place === null) || (kind === 'affiliate' && partnerId === '') || f.label.trim() === '' || problem !== null) return;
    const label = f.label.trim();
    const url = f.url.trim();
    void write
      .run(() =>
        item === null
          ? api.createOutboundLink({ ...(experienceId === '' ? { placeId: place?.id ?? '' } : { experienceId }), kind, ...(kind === 'affiliate' ? { partnerId } : {}), label, url })
          : api.updateOutboundLink(item.id, { ...(label === item.label ? {} : { label }), ...(url === item.url ? {} : { url }), ...(f.active === item.active ? {} : { active: f.active }), version: item.version }),
      )
      .then((ok) => {
        if (ok) onSaved();
      });
  };
  return (
    <ItemForm onSubmit={submit} busy={write.busy} failure={write.failure} known={(x) => KEYS.includes(keyOf(x))} draft={draft} labels={{ label: p.label, url: p.url, active: p.active }}>
      {item === null && fixed === null && <PlacePicker value={place} onChange={setPlace} error={errors.placeId} required />}
      {item === null && experiences !== null && experiences.length > 0 && (
        <SelectField label={p.experience} value={experienceId} onChange={setExperienceId} empty={p.wholePlace} options={experiences.map((x) => ({ id: x.id, label: x.name }))} error={errors.experienceId} />
      )}
      {item === null && <SelectField label={p.kind} required empty={null} value={kind} onChange={(v) => setKind(v as 'direct' | 'affiliate')} options={Object.entries(o.kinds).map(([id, label]) => ({ id, label }))} hint={kind === 'affiliate' && partners.length === 0 ? p.noPartners : undefined} />}
      {item === null && kind === 'affiliate' && partners.length > 0 && (
        <SelectField label={p.partner} required value={partnerId} onChange={setPartnerId} options={partners.map((x) => ({ id: x.id, label: x.active ? x.name : `${x.name} (${o.partners.paused})` }))} error={errors.partnerId} />
      )}
      <TextField label={p.label} required maxLength={60} value={f.label} onChange={(label) => set({ label })} error={errors.label} hint={p.labelHint} />
      {(item?.providerProductId ?? null) === null && <TextField label={p.url} required maxLength={2048} inputMode="url" value={f.url} onChange={(url) => set({ url })} error={errors.url} hint={kind === 'affiliate' && partner !== null ? (approved.length > 0 ? p.affiliateUrlHint(approved.join(', ')) : p.noPartnerDomain) : p.urlHint} />}
      {errors.url !== undefined && problem === null && <GuardedLink className="self-start text-sm text-fu-accent-text hover:underline" href="/dis-baglantilar#alan-adlari/yeni">{p.requestDomain}</GuardedLink>}
      {item !== null && (
        <label className="flex items-center gap-2 text-sm text-fu-body">
          <input type="checkbox" checked={f.active} onChange={(e) => set({ active: e.target.checked })} />
          <span>{p.active}</span>
        </label>
      )}
    </ItemForm>
  );
}

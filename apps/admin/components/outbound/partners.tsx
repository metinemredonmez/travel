'use client';
// A-13 Partnerler (ADM-05): affiliate programları. Yalnız admin yazar. Yeni alan adı başka birinin onayını bekler; takip
// kodu bağlantılara yönlendirmede eklenir. Tutarlar partnerin kendi panelindedir, burada yalnız tıklama sayısı var.
import { useState } from 'react';
import { useCatalog, useDraft, useWrite } from '@/components/catalog/hooks';
import { ItemForm, RecordGone } from '@/components/catalog/items-tab';
import { CsvButton, EmptyState, RoleNote, TextArea, TextField } from '@/components/catalog/ui';
import { type Column, DataTable, Drawer, FieldRow, Icons, Pill, type Tone, useToast } from '@/components/ingot/shell/kit';
import { PagedList } from '@/components/ops-ui';
import { useVerified, VerifyNote } from '@/components/secure-dialog';
import { type AffiliatePartner, api } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { leave } from '@/lib/leave';
import { defaultDisclosure, domainList, trackingValue } from '@/lib/outbound';
import { useOpenRecord, usePages } from '@/lib/use-pages';

export const DOMAIN_TONE: Record<AffiliatePartner['domains'][number]['state'], Tone> = { approved: 'pos', pending: 'warn', revoked: 'neg', not_approved: 'neutral' };

function Domains({ partner }: { partner: AffiliatePartner }) {
  const { t } = useCatalog();
  return (
    <span className="flex flex-col items-start gap-1">
      {partner.domains.map((d) => <span key={d.domain} className="flex flex-wrap items-center gap-1.5">{d.domain}<Pill tone={DOMAIN_TONE[d.state]}>{t.outbound.partners.domainStates[d.state]}</Pill></span>)}
    </span>
  );
}

export function Partners({ item, onItem, onChanged }: { item: string | undefined; onItem: (item?: string) => void; onChanged: () => void }) {
  const { t, number, day, handle, allowed } = useCatalog();
  const o = t.outbound;
  const p = o.partners;
  const toast = useToast();
  const pages = usePages(api.affiliatePartners, handle);
  const writable = allowed('adminCreatePartner');
  const { record: open, gone } = useOpenRecord(pages.rows, item);
  const add = writable && <button type="button" className="ig-primary" onClick={() => onItem('yeni')}><Icons.Plus size={16} />{p.add}</button>;
  const saved = () => {
    onItem();
    void pages.reload(true);
    onChanged();
    toast(t.saved);
  };
  const columns: Column<AffiliatePartner>[] = [
    { key: 'name', label: p.name, sort: (x) => x.name, render: (x) => <span className="ig-cell-main">{x.name}</span> },
    { key: 'domains', label: p.domains, render: (x) => <Domains partner={x} /> },
    { key: 'state', label: p.state, sort: (x) => (x.active ? 0 : 1), render: (x) => <Pill tone={x.active ? 'pos' : 'neutral'}>{x.active ? p.open : p.paused}</Pill> },
    { key: 'links', label: p.links, sort: (x) => x.activeLinkCount, render: (x) => number(x.activeLinkCount) },
    { key: 'clicks', label: p.clicks, sort: (x) => x.clicks30d, render: (x) => number(x.clicks30d) },
    { key: 'terms', label: p.termsColumn, sort: (x) => x.termsReviewedAt ?? '', render: (x) => (x.termsReviewedAt === null ? <span className="ig-muted">{p.termsNever}</span> : day(x.termsReviewedAt)) },
  ];
  const exportCsv = (rows: AffiliatePartner[]) =>
    downloadCsv('partnerler.csv', [p.name, p.domains, p.state, p.links, p.clicks, p.termsColumn, p.tracking, p.disclosure], rows.map((x) => [
      x.name, x.domains.map((d) => `${d.domain} (${p.domainStates[d.state]})`).join(', '), x.active ? p.open : p.paused, x.activeLinkCount, x.clicks30d, x.termsReviewedAt ?? '', x.trackingQuery ?? '', x.disclosure,
    ]));
  return (
    <>
      <p className="mb-3 max-w-prose text-sm text-fu-body">{p.lead} {p.commission}</p>
      {!writable && <div className="mb-3"><RoleNote>{o.roleNotes.partners}</RoleNote></div>}
      <PagedList pages={pages}>
        {(rows) =>
          rows.length > 0 ? (
            <DataTable<AffiliatePartner> title={p.title} rows={rows} columns={columns} pageSize={20} searchText={(x) => `${x.name} ${x.domains.map((d) => d.domain).join(' ')}`} onRowClick={(x) => onItem(x.id)} toolbar={<><CsvButton disabled={false} onClick={() => exportCsv(rows)} />{add}</>} />
          ) : <EmptyState title={p.emptyTitle} text={writable ? p.emptyText : p.emptyReader} action={add} />
        }
      </PagedList>
      {item === 'yeni' && writable && (
        <Drawer title={p.add} onClose={() => leave(() => onItem())}>
          <PartnerForm item={null} onSaved={saved} onConflict={() => pages.reload(true)} />
        </Drawer>
      )}
      {open !== null && (
        <Drawer title={writable ? p.edit : open.name} sub={open.name} onClose={() => leave(() => onItem())}>
          <div>
            <FieldRow label={p.domains} value={<Domains partner={open} />} />
            <FieldRow label={p.links} value={number(open.activeLinkCount)} />
            <FieldRow label={p.clicks} value={number(open.clicks30d)} />
            {!writable && <FieldRow label={p.state} value={open.active ? p.open : p.paused} />}
            {!writable && <FieldRow label={p.disclosure} value={open.disclosure} />}
          </div>
          {writable && <RecordGone.Provider value={gone}><PartnerForm key={open.id} item={open} onSaved={saved} onConflict={() => pages.reload(true)} /></RecordGone.Provider>}
        </Drawer>
      )}
    </>
  );
}

const KEYS = ['name', 'allowedDomains', 'trackingQuery', 'disclosure', 'termsReviewed'];
const keyOf = (pointer: string) => pointer.split('/')[1] ?? '';
const partnerForm = (x: AffiliatePartner | null) => ({
  name: x?.name ?? '', domains: (x?.domains ?? []).map((d) => d.domain).join('\n'), tracking: x?.trackingQuery ?? '', disclosure: x?.disclosure ?? '', active: x?.active ?? false,
});
const NO_GROUPS: readonly never[] = [];

function PartnerForm({ item, onSaved, onConflict }: { item: AffiliatePartner | null; onSaved: () => void; onConflict: () => unknown }) {
  const { m, t, number, day } = useCatalog();
  const p = t.outbound.partners;
  const write = useWrite(onConflict);
  const { verified, ask, watch } = useVerified();
  const draft = useDraft(partnerForm(item), NO_GROUPS);
  const { form: f, set } = draft;
  const [terms, setTerms] = useState(false);
  const [checked, setChecked] = useState(false);
  const { domains, bad } = domainList(f.domains);
  const tracking = trackingValue(f.tracking);
  const name = f.name.trim();
  // Ad yazılırken açıklama hazır gelir; kişi değiştirince kendi metni kalır.
  const setName = (value: string) => set(item === null && (f.disclosure === '' || f.disclosure === defaultDisclosure(f.name)) ? { name: value, disclosure: value.trim() === '' ? '' : defaultDisclosure(value) } : { name: value });
  const removed = (item?.domains ?? []).filter((d) => !domains.includes(d.domain)).reduce((n, d) => n + d.activeLinkCount, 0);
  const local: Record<string, string> = {};
  if (name.length < 2) local.name = p.nameShort;
  if (bad !== null) local.allowedDomains = p.domainBad(bad);
  else if (domains.length === 0) local.allowedDomains = p.domainsRequired;
  else if (domains.length > 10) local.allowedDomains = p.domainsMany;
  if (tracking === null) local.trackingQuery = p.trackingBad;
  if (f.disclosure.trim().length < 10) local.disclosure = p.disclosureShort;
  if (f.active && !terms && (item?.termsReviewedAt ?? null) === null) local.termsReviewed = p.termsRequired;
  // Takip kimliği satışın kime yazılacağını belirler: değişince kimlik yeniden doğrulanır (AZ-05).
  const blocked = item !== null && tracking !== null && tracking !== (item.trackingQuery ?? '') && !verified;
  const errors: Record<string, string> = { ...Object.fromEntries(Object.entries(write.failure?.fields ?? {}).map(([k, v]) => [keyOf(k), v])), ...(checked ? local : {}) };

  const submit = () => {
    setChecked(true);
    if (Object.keys(local).length > 0 || tracking === null) return;
    if (blocked) {
      ask();
      return;
    }
    const disclosure = f.disclosure.trim();
    const before = (item?.domains ?? []).map((d) => d.domain);
    const sameDomains = before.length === domains.length && before.every((d) => domains.includes(d));
    void write
      .run(() =>
        item === null
          ? api.createAffiliatePartner({ name, allowedDomains: domains, disclosure, ...(tracking === '' ? {} : { trackingQuery: tracking }), termsReviewed: terms, active: f.active })
          : watch(() => api.updateAffiliatePartner(item.id, {
              ...(name === item.name ? {} : { name }), ...(sameDomains ? {} : { allowedDomains: domains }), ...(disclosure === item.disclosure ? {} : { disclosure }),
              ...(tracking === (item.trackingQuery ?? '') ? {} : { trackingQuery: tracking === '' ? null : tracking }), ...(terms ? { termsReviewed: true } : {}), ...(f.active === item.active ? {} : { active: f.active }), version: item.version,
            })),
      )
      .then((ok) => {
        if (ok) onSaved();
      });
  };
  return (
    <ItemForm onSubmit={submit} busy={write.busy} failure={write.failure} known={(x) => KEYS.includes(keyOf(x))} draft={draft} labels={{ name: p.name, domains: p.domains, tracking: p.tracking, disclosure: p.disclosure, active: p.active }} {...(blocked ? { submit: m.command.reauthButton } : {})}>
      <TextField label={p.name} required maxLength={60} value={f.name} onChange={setName} error={errors.name} />
      <TextArea label={p.domains} required maxLength={2000} value={f.domains} onChange={(v) => set({ domains: v })} error={errors.allowedDomains} hint={p.domainsHint} />
      {removed > 0 && <p role="status" className="text-sm text-fu-negative-text">{p.narrow(number(removed))}</p>}
      <TextField label={p.tracking} maxLength={2048} value={f.tracking} onChange={(v) => set({ tracking: v })} error={errors.trackingQuery} hint={p.trackingHint} />
      {tracking !== null && tracking !== '' && tracking !== f.tracking.trim() && <p role="status" className="break-all text-sm text-fu-body">{p.trackingFound(tracking)}</p>}
      {tracking === '' && <p className="ig-muted text-xs">{p.noTracking}</p>}
      {blocked && <VerifyNote />}
      <TextField label={p.disclosure} required maxLength={200} value={f.disclosure} onChange={(v) => set({ disclosure: v })} error={errors.disclosure} hint={p.disclosureHint} />
      <div className="flex flex-col gap-1">
        <label className="flex items-start gap-2 text-sm text-fu-body">
          <input type="checkbox" className="mt-1" checked={terms} aria-invalid={errors.termsReviewed === undefined ? undefined : true} onChange={(e) => setTerms(e.target.checked)} />
          <span>{p.terms}</span>
        </label>
        <span className="ig-muted text-xs">{item?.termsReviewedAt ? p.termsAt(day(item.termsReviewedAt)) : p.termsHint}</span>
        {errors.termsReviewed !== undefined && <span className="text-xs text-fu-negative-text">{errors.termsReviewed}</span>}
      </div>
      <label className="flex items-center gap-2 text-sm text-fu-body">
        <input type="checkbox" checked={f.active} onChange={(e) => set({ active: e.target.checked })} />
        <span>{p.active}</span>
      </label>
      {item !== null && item.active && !f.active && item.activeLinkCount > 0 && <p role="status" className="text-sm text-fu-body">{p.pauseNote(number(item.activeLinkCount))}</p>}
    </ItemForm>
  );
}

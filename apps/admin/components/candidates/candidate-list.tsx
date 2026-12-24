'use client';
// A-22 Adaylar (ADM-17): süzgeçli liste ve kalıcı adresli çekmece (`#adaylar/<id>`). Editör adayı taslağa dönüştürür,
// reddeder ya da "tekrar" işaretini kaldırır; ret iletişim bilgisini siler (DAT-05). Karar sunucudadır.
import { useCallback, useState } from 'react';
import { useCatalog, useLoad, useOptions, useWrite } from '@/components/catalog/hooks';
import { GuardedLink } from '@/components/catalog/leave-guard';
import { useSearchText } from '@/components/catalog/place-list';
import { ConfirmDialog, CsvButton, EmptyState, FailureText, Loading, LoadError, RoleNote, SelectField } from '@/components/catalog/ui';
import { type Column, DataTable, Drawer, FieldRow, Icons, Pill, useToast } from '@/components/ingot/shell/kit';
import { FilterSelect, PagedList } from '@/components/ops-ui';
import { api, type ImportRule, type PlaceCandidate, type RejectReason } from '@/lib/api';
import { CANDIDATE_STATUSES, CANDIDATE_TONE, convertible, mainCodes, REJECT_REASONS } from '@/lib/candidates';
import { codeOptions, codeText } from '@/lib/catalog-codes';
import { downloadCsv } from '@/lib/csv';
import { usePages } from '@/lib/use-pages';
import { OuterLink, useCodeName, usePercent } from './shared';

export interface CandidateFilters {
  q: string;
  status: string;
  regionId: string;
  category: string;
  ruleId: string;
  sort: string;
}
export const WAITING: CandidateFilters = { q: '', status: 'new', regionId: '', category: '', ruleId: '', sort: 'newest' };

export function CandidateList({ filters, setFilters, rules, item, onItem, onAddRule }: {
  filters: CandidateFilters; setFilters: (f: CandidateFilters) => void; rules: readonly ImportRule[]; item: string | undefined; onItem: (item?: string) => void; onAddRule: () => void;
}) {
  const { t, c, time, handle, allowed } = useCatalog();
  const o = t.candidates;
  const p = o.list;
  const codeName = useCodeName();
  const percent = usePercent();
  const { options } = useOptions();
  const q = useSearchText(filters.q);
  const { status, regionId, category, ruleId, sort } = filters;
  const fetcher = useCallback((cursor?: string) => api.placeCandidates({ q, status, regionId, category, ruleId, sort, cursor }), [q, status, regionId, category, ruleId, sort]);
  const pages = usePages(fetcher, handle);
  const set = (patch: Partial<CandidateFilters>) => setFilters({ ...filters, ...patch });
  const narrowed = q !== '' || regionId !== '' || category !== '' || ruleId !== '';
  const changed = narrowed || filters.q !== '' || status !== WAITING.status || sort !== WAITING.sort;
  const clearButton = <button type="button" className="ig-btn" onClick={() => setFilters(WAITING)}>{t.clearFilters}</button>;
  const add = allowed('adminCreateImportRule') && rules.length === 0 && <button type="button" className="ig-primary" onClick={onAddRule}><Icons.Plus size={16} />{o.rules.add}</button>;

  const columns: Column<PlaceCandidate>[] = [
    { key: 'name', label: p.name, sort: (x) => x.name, render: (x) => <span className="flex flex-col"><span className="ig-cell-main">{x.name}</span>{x.address !== null && <span className="ig-muted text-xs">{x.address}</span>}</span> },
    { key: 'where', label: p.where, sort: (x) => `${x.regionName}${x.category}`, render: (x) => <span className="flex flex-col"><span>{x.regionName}</span><span className="ig-muted text-xs">{codeText(c.category, x.category)}</span></span> },
    { key: 'codes', label: p.codes, render: (x) => mainCodes(x.codes).map(codeName).join(', ') },
    { key: 'confidence', label: p.confidence, sort: (x) => x.confidence, render: (x) => percent(x.confidence) },
    { key: 'status', label: p.status, sort: (x) => x.status, render: (x) => <Pill tone={CANDIDATE_TONE[x.status]}>{o.statuses[x.status]}</Pill> },
    { key: 'found', label: p.found, sort: (x) => x.createdAt, render: (x) => time(x.createdAt) },
  ];
  const exportCsv = (rows: PlaceCandidate[]) =>
    downloadCsv('aday-tesisler.csv', [p.name, p.region, p.category, p.codes, p.confidence, p.status, p.address, p.phone, p.website, p.location, p.rule, p.release, p.externalId, p.found], rows.map((x) => [
      x.name, x.regionName, codeText(c.category, x.category), x.codes.join(', '), x.confidence, o.statuses[x.status], x.address ?? '', x.phone ?? '', x.website ?? '', `${x.location.lat}, ${x.location.lon}`, x.ruleName ?? '', `${x.sourceName} ${x.release}`, x.externalId, x.createdAt,
    ]));

  return (
    <>
      {!allowed('adminRejectCandidate') && <div className="mb-3"><RoleNote>{o.roleNotes.candidates}</RoleNote></div>}
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <label className="ig-label min-w-60">
          {p.search}
          <input className="ig-field" type="search" value={filters.q} maxLength={60} placeholder={p.searchHint} onChange={(e) => set({ q: e.target.value })} />
        </label>
        <FilterSelect label={p.status} value={status} onChange={(v) => set({ status: v })} options={CANDIDATE_STATUSES.map((id) => ({ id, label: o.statuses[id] }))} />
        <FilterSelect label={p.region} value={regionId} onChange={(v) => set({ regionId: v })} options={(options?.regions ?? []).map((r) => ({ id: r.id, label: r.name }))} />
        <FilterSelect label={p.category} value={category} onChange={(v) => set({ category: v })} options={codeOptions(c.category)} />
        <FilterSelect label={p.rule} value={ruleId} onChange={(v) => set({ ruleId: v })} options={rules.map((r) => ({ id: r.id, label: r.name }))} />
        <label className="ig-label min-w-44">
          {p.sort}
          <select className="ig-field" value={sort} onChange={(e) => set({ sort: e.target.value })}>
            {Object.entries(p.sorts).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        {changed && clearButton}
      </div>
      <PagedList pages={pages}>
        {(rows) =>
          rows.length > 0 ? <DataTable<PlaceCandidate> title={p.title} rows={rows} columns={columns} pageSize={20} onRowClick={(x) => onItem(x.id)} toolbar={<CsvButton disabled={false} onClick={() => exportCsv(rows)} />} />
          : narrowed || (status !== '' && status !== 'new') ? <EmptyState title={p.noMatchTitle} text={p.noMatchText} action={clearButton} />
          : rules.some((r) => r.candidateCount > 0) ? <EmptyState title={p.allDoneTitle} text={p.allDoneText} />
          : <EmptyState title={p.emptyTitle} text={allowed('adminCreateImportRule') ? p.emptyText : p.emptyReader} action={add} />
        }
      </PagedList>
      {item !== undefined && <CandidateDrawer key={item} id={item} onItem={onItem} onChanged={() => void pages.reload(true)} />}
    </>
  );
}

function CandidateDrawer({ id, onItem, onChanged }: { id: string; onItem: (item?: string) => void; onChanged: () => void }) {
  const { t, allowed } = useCatalog();
  const o = t.candidates;
  const p = o.list;
  const toast = useToast();
  const load = useCallback(() => api.placeCandidate(id), [id]);
  const { data: x, error, reload, set } = useLoad(load);
  const write = useWrite(() => reload(true));
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState<RejectReason>('closed');
  const writable = allowed('adminRejectCandidate');
  const decide = (work: (x: PlaceCandidate) => Promise<PlaceCandidate>, done: string) => {
    if (x === null) return;
    void write.run(async () => set(await work(x))).then((ok) => {
      if (!ok) return;
      setRejecting(false);
      onChanged();
      toast(done);
    });
  };
  const restore = () => decide((c) => api.restoreCandidate(c.id, { version: c.version }), p.restored);
  if (x === null) return <Drawer title={p.name} onClose={() => onItem()}>{error === null ? <Loading /> : <LoadError error={error} onRetry={() => void reload()} />}</Drawer>;
  if (rejecting) {
    return (
      <ConfirmDialog
        title={p.rejectTitle} body={<p>{p.rejectBody(x.name)}</p>} confirm={p.reject} danger busy={write.busy} failure={write.failure} onClose={() => setRejecting(false)}
        onConfirm={() => decide((c) => api.rejectCandidate(c.id, { reason, version: c.version }), p.rejected)}
      >
        <SelectField label={p.reason} required empty={null} value={reason} onChange={(v) => setReason(v as RejectReason)} options={REJECT_REASONS.map((r) => ({ id: r, label: o.reasons[r] }))} hint={p.contactGone} />
      </ConfirmDialog>
    );
  }
  const busy = write.busy;
  const actions = writable && x.status !== 'converted' && (
    <div className="flex flex-wrap gap-2">
      {convertible(x) && <GuardedLink className="ig-primary" href={`/tesisler#yeni/${x.id}`}><Icons.Plus size={16} />{p.convert}</GuardedLink>}
      {x.status === 'duplicate' && <button type="button" className="ig-btn" disabled={busy} onClick={restore}>{p.separate}</button>}
      {x.status === 'rejected' && <button type="button" className="ig-btn" disabled={busy} onClick={restore}><Icons.Refresh size={15} />{p.restore}</button>}
      {convertible(x) && <button type="button" className="ig-btn ig-danger" disabled={busy} onClick={() => { write.clear(); setReason(x.status === 'duplicate' ? 'already_listed' : 'closed'); setRejecting(true); }}>{p.reject}</button>}
    </div>
  );
  return (
    <Drawer title={x.name} sub={x.regionName} onClose={() => onItem()} footer={actions}>
      <CandidateFacts candidate={x} onItem={onItem} />
      <FailureText failure={write.failure} />
    </Drawer>
  );
}

function CandidateFacts({ candidate: x, onItem }: { candidate: PlaceCandidate; onItem: (item?: string) => void }) {
  const { t, c, time } = useCatalog();
  const o = t.candidates;
  const p = o.list;
  const codeName = useCodeName();
  const percent = usePercent();
  const twin = x.duplicateOf;
  const link = 'text-fu-accent-text hover:underline';
  return (
    <div>
      <div className="mb-2 flex flex-col items-start gap-1.5">
        <Pill tone={CANDIDATE_TONE[x.status]}>{o.statuses[x.status]}</Pill>
        {x.status === 'duplicate' && <p className="text-sm text-fu-body">{p.duplicateNote}</p>}
        {x.status === 'rejected' && <p className="text-sm text-fu-body">{p.contactGone}</p>}
      </div>
      {twin !== null && (
        <FieldRow
          label={p.duplicateOf}
          value={
            <span className="flex flex-col items-end">
              {twin.kind === 'place' ? <GuardedLink className={link} href={`/tesisler#${twin.id}`}>{twin.name}</GuardedLink> : <button type="button" className={link} onClick={() => onItem(twin.id)}>{twin.name}</button>}
              <span className="ig-muted text-xs">{twin.kind === 'place' ? p.duplicatePlace : p.duplicateCandidate}</span>
            </span>
          }
        />
      )}
      {x.placeId !== null && <FieldRow label={p.draft} value={<GuardedLink className={link} href={`/tesisler#${x.placeId}`}>{x.placeName ?? x.name}</GuardedLink>} />}
      <FieldRow label={p.category} value={codeText(c.category, x.category)} />
      <FieldRow label={p.codes} value={mainCodes(x.codes).map(codeName).join(', ')} />
      <FieldRow label={p.confidence} value={percent(x.confidence)} />
      <FieldRow label={p.phone} value={x.phone ?? <span className="ig-muted">{p.none}</span>} />
      <FieldRow label={p.website} value={x.website === null ? <span className="ig-muted">{p.none}</span> : <OuterLink url={x.website} />} />
      <FieldRow label={p.address} value={x.address ?? <span className="ig-muted">{p.none}</span>} />
      <FieldRow label={p.location} value={`${x.location.lat}, ${x.location.lon}`} />
      <FieldRow label={p.rule} value={x.ruleName ?? <span className="ig-muted">{p.ruleGone}</span>} />
      <FieldRow label={p.found} value={time(x.createdAt)} />
      {x.decidedAt !== null && <FieldRow label={p.decided} value={p.decidedBy(x.decidedByName ?? '', time(x.decidedAt))} />}
      {x.decisionReason !== null && <FieldRow label={p.reason} value={o.reasons[x.decisionReason]} />}
      <FieldRow label={p.release} value={`${x.sourceName} · ${x.release}`} />
      {x.providers.length > 0 && <FieldRow label={p.providers} value={x.providers.join(', ')} />}
      <FieldRow label={p.externalId} value={<span className="break-all">{x.externalId}</span>} />
      <p className="ig-muted mt-3 text-xs">{p.confidenceHint}</p>
    </div>
  );
}

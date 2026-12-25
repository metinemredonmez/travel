'use client';
// A-25 Doğa uyarıları (G-15): liste, ekleme, düzenleme, kaldırma. Uyarı silinmez, kaldırılır; her değişiklik denetim kaydında.
// Deprem EMSC'den otomatik gelir: içeriği değişmez, yalnız kaldırılıp geri alınır.
import { useState } from 'react';
import { useCatalog, useDraft, useLoad, useOptions, useWrite } from '@/components/catalog/hooks';
import { ItemForm, RecordGone } from '@/components/catalog/items-tab';
import { ConfirmDialog, CsvButton, EmptyState, LoadError, Loading, RoleNote, SelectField, TextArea, TextField } from '@/components/catalog/ui';
import { type Column, DataTable, Drawer, FieldRow, Icons, PageHeader, Pill, useToast } from '@/components/ingot/shell/kit';
import { FilterSelect } from '@/components/ops-ui';
import { api, type NatureAlert } from '@/lib/api';
import type { FormGroup } from '@/lib/catalog';
import { downloadCsv } from '@/lib/csv';
import { dayCount, withStart } from '@/lib/holidays';
import { allowLeave, leave } from '@/lib/leave';
import {
  filterNatureAlerts, MANUAL_KINDS, NATURE_DETAIL, NATURE_SEVERITIES, NATURE_SOURCE, NATURE_TITLE, NATURE_URL_MAX, type NatureAlertForm, natureForm, natureState, readNatureAlert, SEVERITY_TONE, STATE_TONE,
} from '@/lib/nature-alerts';
import { useOpenRecord } from '@/lib/use-pages';

const NEW = 'yeni';
type District = { id: string; name: string; provinceName: string };
const districtName = (d: District) => `${d.name}, ${d.provinceName}`;

export function NatureAlertScreen({ item, onItem }: { item: string | undefined; onItem: (...parts: string[]) => void }) {
  const { m, t, number, day, time, allowed } = useCatalog();
  const p = t.nature;
  const toast = useToast();
  const { data, error, reload } = useLoad(api.natureAlerts);
  const [filters, setFilters] = useState({ kind: '', severity: '', state: '' });
  const [asking, setAsking] = useState(false);
  const { record: open, gone } = useOpenRecord(data, item);
  const writable = allowed('adminUpdateNatureAlert');
  const add = writable && <button type="button" className="ig-primary" onClick={() => onItem(NEW)}><Icons.Plus size={16} />{p.add}</button>;
  const header = <PageHeader title={m.nav.nature} sub={p.sub} />;
  if (data === null) return <>{header}{error !== null ? <LoadError error={error} onRetry={() => void reload()} /> : <Loading />}</>;

  const range = (x: { startsOn: string; endsOn: string }) => (x.startsOn === x.endsOn ? day(x.startsOn) : `${day(x.startsOn)} – ${day(x.endsOn)}`);
  const scope = (x: NatureAlert) => {
    if (x.radiusKm !== null) return p.scopeRadius(number(x.radiusKm));
    const [first, ...rest] = x.districts;
    return first === undefined ? '' : rest.length === 0 ? districtName(first) : p.scopeDistricts(districtName(first), number(rest.length));
  };
  const level = (x: NatureAlert) => <Pill tone={SEVERITY_TONE[x.severity]}>{p.severities[x.severity]}</Pill>;
  const state = (x: NatureAlert) => <Pill tone={STATE_TONE[natureState(x)]}>{p.states[natureState(x)]}</Pill>;
  const rows = filterNatureAlerts(data, filters);
  const set = (patch: Partial<typeof filters>) => setFilters({ ...filters, ...patch });
  const options = (all: Record<string, string>) => Object.entries(all).map(([id, label]) => ({ id, label }));
  const columns: Column<NatureAlert>[] = [
    { key: 'title', label: p.name, sort: (x) => x.title, render: (x) => <span className="flex flex-col"><span className="ig-cell-main">{x.title}</span><span className="ig-muted text-xs">{p.kinds[x.kind]}</span></span> },
    { key: 'level', label: p.severity, sort: (x) => NATURE_SEVERITIES.indexOf(x.severity), render: level },
    { key: 'dates', label: p.dates, sort: (x) => x.startsOn, render: range },
    { key: 'scope', label: p.scope, render: scope },
    { key: 'places', label: p.places, sort: (x) => x.placeCount, render: (x) => number(x.placeCount) },
    { key: 'state', label: p.state, sort: natureState, render: state },
  ];
  const exportCsv = () =>
    downloadCsv(p.csv, [p.name, p.kind, p.severity, p.startsOn, p.endsOn, p.scope, p.places, p.state, p.origin, p.source, p.sourceUrl], rows.map((x) => [
      x.title, p.kinds[x.kind], p.severities[x.severity], x.startsOn, x.endsOn, x.radiusKm === null ? x.districts.map(districtName).join('; ') : scope(x), String(x.placeCount), p.states[natureState(x)], p.origins[x.origin], x.source, x.sourceUrl ?? '',
    ]));
  const saved = () => {
    allowLeave();
    onItem();
    void reload(true);
    toast(t.saved);
  };
  const editable = open !== null && writable && open.origin === 'manual';
  return (
    <>
      {header}
      <p className="mb-4 max-w-prose text-sm text-fu-body">{p.lead}</p>
      {!writable && <div className="mb-4"><RoleNote>{p.readOnly}</RoleNote></div>}
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <FilterSelect label={p.kind} value={filters.kind} onChange={(kind) => set({ kind })} options={options(p.kinds)} />
        <FilterSelect label={p.severity} value={filters.severity} onChange={(severity) => set({ severity })} options={options(p.severities)} />
        <FilterSelect label={p.state} value={filters.state} onChange={(v) => set({ state: v })} options={options(p.states)} />
      </div>
      {rows.length > 0 ? (
        <DataTable<NatureAlert>
          title={p.title} rows={rows} columns={columns} pageSize={10} searchText={(x) => `${x.title} ${x.source} ${x.districts.map(districtName).join(' ')}`} onRowClick={(x) => onItem(x.id)}
          toolbar={<><CsvButton disabled={false} onClick={exportCsv} />{add}</>}
        />
      ) : data.length > 0 ? <EmptyState title={p.noMatchTitle} text={p.noMatchText} /> : <EmptyState title={p.emptyTitle} text={p.emptyText} action={add} />}
      <p className="ig-muted mt-4 text-xs">{p.credit}</p>
      {item === NEW && writable && (
        <Drawer title={p.add} onClose={() => leave(() => onItem())}>
          <NatureAlertEditor key={NEW} item={null} onSaved={saved} onConflict={() => reload(true)} />
        </Drawer>
      )}
      {open !== null && (
        <Drawer
          title={editable ? p.edit : p.kinds[open.kind]} sub={open.title} onClose={() => leave(() => onItem())} covered={asking}
          footer={writable && !gone && <button type="button" className={open.status === 'active' ? 'ig-btn ig-danger' : 'ig-btn'} onClick={() => setAsking(true)}>{open.status === 'active' ? p.remove : p.restore}</button>}
        >
          {natureState(open) !== 'active' && <RoleNote>{open.status === 'cancelled' ? p.cancelledNote : p.expiredNote}</RoleNote>}
          {open.origin === 'emsc' && <RoleNote>{p.automaticNote}</RoleNote>}
          <div>
            {!editable && <FieldRow label={p.severity} value={level(open)} />}
            {!editable && <FieldRow label={p.dates} value={range(open)} />}
            {!editable && <FieldRow label={p.scope} value={open.radiusKm === null ? open.districts.map(districtName).join('; ') : scope(open)} />}
            {open.magnitude !== null && <FieldRow label={p.magnitude} value={number(open.magnitude)} />}
            {open.occurredAt !== null && <FieldRow label={p.occurredAt} value={time(open.occurredAt)} />}
            <FieldRow label={p.places} value={p.placeCount(number(open.placeCount))} />
            <FieldRow label={p.state} value={state(open)} />
            <FieldRow label={p.origin} value={p.origins[open.origin]} />
            <FieldRow label={p.updated} value={time(open.updatedAt)} />
          </div>
          {editable ? (
            <RecordGone.Provider value={gone}><NatureAlertEditor key={open.id} item={open} onSaved={saved} onConflict={() => reload(true)} /></RecordGone.Provider>
          ) : (
            <div className="flex flex-col gap-3 text-sm">
              {open.detail !== null && <div className="flex flex-col gap-1"><span className="ig-muted">{p.detail}</span><span className="break-words text-fu-body">{open.detail}</span></div>}
              <div className="flex flex-col items-start gap-1">
                <span className="ig-muted">{p.source}</span>
                <span className="break-words text-fu-body">{open.source}</span>
                {open.sourceUrl !== null && <a className="underline underline-offset-2" href={open.sourceUrl} target="_blank" rel="noreferrer noopener">{p.creditLink}</a>}
              </div>
            </div>
          )}
        </Drawer>
      )}
      {open !== null && asking && (
        <StatusDialog
          item={open} onClose={() => setAsking(false)} onConflict={() => reload(true)}
          onDone={() => {
            // Çekmece açık kalır: formda yazılan varsa durur, yeni durumla birleşir.
            setAsking(false);
            void reload(true);
            toast(open.status === 'active' ? p.removed : p.restored);
          }}
        />
      )}
    </>
  );
}

const KEYS = ['kind', 'severity', 'title', 'detail', 'startsOn', 'endsOn', 'source', 'sourceUrl', 'districtIds'];
/** `/districtIds/3` gibi iç içe hata da ilçe alanında görünür. */
const keyOf = (pointer: string) => pointer.split('/')[1] ?? '';
/** Günler tek bilgidir: biri başkasınca değiştiyse seçim birlikte yapılır. */
const GROUPS: readonly FormGroup<NatureAlertForm>[] = [{ id: 'startsOn', keys: ['startsOn', 'endsOn'] }];

function NatureAlertEditor({ item, onSaved, onConflict }: { item: NatureAlert | null; onSaved: () => void; onConflict: () => unknown }) {
  const { t, number } = useCatalog();
  const p = t.nature;
  const write = useWrite(onConflict);
  const draft = useDraft(natureForm(item), GROUPS);
  const { form: f, set } = draft;
  const [checked, setChecked] = useState(false);
  const { value, issues } = readNatureAlert(f);
  const errors: Record<string, string> = {
    ...Object.fromEntries(Object.entries(write.failure?.fields ?? {}).map(([k, v]) => [keyOf(k), v])),
    ...(checked ? Object.fromEntries(Object.entries(issues).map(([k, code]) => [k, p.issues[code]])) : {}),
  };
  const submit = () => {
    setChecked(true);
    if (Object.keys(issues).length > 0) return;
    void write.run(() => (item === null ? api.createNatureAlert(value) : api.updateNatureAlert(item.id, { ...value, version: item.version }))).then((ok) => {
      if (ok) onSaved();
    });
  };
  const length = issues.startsOn === undefined && issues.endsOn === undefined ? p.days(number(dayCount(f.startsOn, f.endsOn))) : null;
  const labels = { kind: p.kind, severity: p.severity, title: p.name, detail: p.detail, startsOn: p.dates, endsOn: p.endsOn, source: p.source, sourceUrl: p.sourceUrl, districtIds: p.districts };
  return (
    <ItemForm onSubmit={submit} busy={write.busy} failure={write.failure} known={(x) => KEYS.includes(keyOf(x))} draft={draft} labels={labels}>
      <SelectField label={p.kind} required empty={null} value={f.kind} onChange={(v) => set({ kind: v as NatureAlert['kind'] })} options={MANUAL_KINDS.map((id) => ({ id, label: p.kinds[id] }))} error={errors.kind} />
      <SelectField label={p.severity} required empty={null} value={f.severity} onChange={(v) => set({ severity: v as NatureAlert['severity'] })} options={NATURE_SEVERITIES.map((id) => ({ id, label: p.severities[id] }))} error={errors.severity} hint={p.severityHint} />
      <TextField label={p.name} required maxLength={NATURE_TITLE.max} value={f.title} onChange={(title) => set({ title })} error={errors.title} hint={p.nameHint} />
      <TextArea label={p.detail} maxLength={NATURE_DETAIL.max} value={f.detail} onChange={(detail) => set({ detail })} error={errors.detail} hint={p.detailHint} />
      <div className="grid grid-cols-2 gap-3">
        <TextField label={p.startsOn} required type="date" value={f.startsOn} onChange={(v) => set(withStart(f, v))} error={errors.startsOn} />
        <TextField label={p.endsOn} required type="date" value={f.endsOn} {...(f.startsOn === '' ? {} : { min: f.startsOn })} onChange={(endsOn) => set({ endsOn })} error={errors.endsOn} hint={length ?? p.endsOnHint} />
      </div>
      <DistrictPicker value={f.districtIds} known={item?.districts ?? []} onChange={(districtIds) => set({ districtIds })} error={errors.districtIds} />
      <TextField label={p.source} required maxLength={NATURE_SOURCE.max} value={f.source} onChange={(source) => set({ source })} error={errors.source} hint={p.sourceHint} />
      <TextField label={p.sourceUrl} inputMode="url" maxLength={NATURE_URL_MAX} value={f.sourceUrl} onChange={(sourceUrl) => set({ sourceUrl })} error={errors.sourceUrl} hint={p.sourceUrlHint} />
    </ItemForm>
  );
}

/** Seçilen ilçeler ve kalanlardan ekleme. Adlar katalog seçeneklerinden; liste gelmeden kayıttaki adlar görünür. */
function DistrictPicker({ value, known, onChange, error }: { value: readonly string[]; known: readonly District[]; onChange: (v: string[]) => void; error: string | undefined }) {
  const { m, t } = useCatalog();
  const p = t.nature;
  const { options, failed, retry } = useOptions();
  const all: District[] = (options?.districts ?? []).map((d) => ({ id: d.id, name: d.name, provinceName: d.province }));
  const label = (id: string) => {
    const d = all.find((x) => x.id === id) ?? known.find((x) => x.id === id);
    return d === undefined ? id : districtName(d);
  };
  const rest = all.filter((d) => !value.includes(d.id)).sort((a, b) => `${a.provinceName} ${a.name}`.localeCompare(`${b.provinceName} ${b.name}`, 'tr'));
  return (
    <div className="flex flex-col gap-2">
      <span className="ig-label">{p.districts}</span>
      {value.length === 0 ? <span className="ig-muted text-sm">{p.noDistricts}</span> : (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((id) => (
            <li key={id}>
              <button type="button" className="inline-flex items-center gap-1 rounded-full border border-fu-line px-2.5 py-1 text-xs text-fu-body hover:bg-fu-hover" aria-label={p.removeDistrict(label(id))} onClick={() => onChange(value.filter((x) => x !== id))}>
                {label(id)}<Icons.X size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <SelectField label={p.addDistrict} required={value.length === 0} value="" disabled={options === null} onChange={(id) => id !== '' && onChange([...value, id])} options={rest.map((d) => ({ id: d.id, label: districtName(d) }))} error={error} hint={p.addDistrictHint} />
      {failed && <button type="button" className="ig-btn self-start" onClick={retry}>{m.common.retry}</button>}
    </div>
  );
}

function StatusDialog({ item, onClose, onDone, onConflict }: { item: NatureAlert; onClose: () => void; onDone: () => void; onConflict: () => unknown }) {
  const { t } = useCatalog();
  const p = t.nature;
  const write = useWrite(onConflict);
  const active = item.status === 'active';
  return (
    <ConfirmDialog
      title={active ? p.removeTitle : p.restoreTitle} body={<p>{active ? p.removeBody(item.title) : p.restoreBody(item.title)}</p>} confirm={active ? p.remove : p.restore} danger={active}
      busy={write.busy} failure={write.failure} onClose={onClose}
      onConfirm={() => {
        void write.run(() => api.updateNatureAlert(item.id, { status: active ? 'cancelled' : 'active', version: item.version })).then((ok) => {
          if (ok) onDone();
        });
      }}
    />
  );
}

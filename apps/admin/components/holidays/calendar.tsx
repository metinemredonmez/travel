'use client';
// A-24 Tatil takvimi (G-13): liste, düzenleme, iptal ve hesaplanan uzun hafta sonları. Tatil silinmez, iptal edilir; her
// değişiklik denetim kaydında. Eksik dinî bayram yılı üstte yazar: dinî bayram tarihleri hesaplanmaz, elle girilir.
import { useState } from 'react';
import { useCatalog, useDraft, useLoad, useWrite } from '@/components/catalog/hooks';
import { ItemForm, RecordGone } from '@/components/catalog/items-tab';
import { ConfirmDialog, CsvButton, EmptyState, LoadError, Loading, RoleNote, SelectField, TextArea, TextField } from '@/components/catalog/ui';
import { type Column, DataTable, Drawer, FieldRow, Icons, PageHeader, Pill, useToast } from '@/components/ingot/shell/kit';
import { FilterSelect } from '@/components/ops-ui';
import { api, type Holiday, type LongWeekend } from '@/lib/api';
import type { FormGroup } from '@/lib/catalog';
import { downloadCsv } from '@/lib/csv';
import { dayCount, filterHolidays, HOLIDAY_KINDS, HOLIDAY_NAME, HOLIDAY_SOURCE, type HolidayForm, holidayForm, holidayYears, readHoliday, withStart } from '@/lib/holidays';
import { allowLeave, leave } from '@/lib/leave';
import { useOpenRecord } from '@/lib/use-pages';

const NEW = 'yeni';
const RELIGIOUS = 'dini';

export function HolidayScreen({ item, preset, onItem }: { item: string | undefined; preset: string | undefined; onItem: (...parts: string[]) => void }) {
  const { m, t, lang, number, day, time, allowed } = useCatalog();
  const p = t.holidays;
  const toast = useToast();
  const { data, error, reload } = useLoad(api.holidays);
  const [filters, setFilters] = useState({ year: '', kind: '', status: '' });
  const [asking, setAsking] = useState(false);
  const { record: open, gone } = useOpenRecord(data?.items ?? null, item);
  const writable = allowed('adminUpdateHoliday');
  const add = writable && <button type="button" className="ig-primary" onClick={() => onItem(NEW)}><Icons.Plus size={16} />{p.add}</button>;
  const header = <PageHeader title={m.nav.holidays} sub={p.sub} />;
  if (data === null) return <>{header}{error !== null ? <LoadError error={error} onRetry={() => void reload()} /> : <Loading />}</>;

  const range = (x: { startsOn: string; endsOn: string }) => (x.startsOn === x.endsOn ? day(x.startsOn) : `${day(x.startsOn)} – ${day(x.endsOn)}`);
  const name = (x: Holiday) => (lang === 'tr' ? x.nameTr : x.nameEn);
  const length = (x: Holiday) => `${p.dayCount(number(dayCount(x.startsOn, x.endsOn)))}${x.eveHalfDay ? ` ${p.eveShort}` : ''}`;
  const state = (x: Holiday) => <Pill tone={x.status === 'active' ? 'pos' : 'neutral'}>{p.states[x.status]}</Pill>;
  const rows = filterHolidays(data.items, filters);
  const set = (patch: Partial<typeof filters>) => setFilters({ ...filters, ...patch });
  const options = (all: Record<string, string>) => Object.entries(all).map(([id, label]) => ({ id, label }));
  const columns: Column<Holiday>[] = [
    { key: 'name', label: p.name, sort: name, render: (x) => <span className="ig-cell-main">{name(x)}</span> },
    { key: 'dates', label: p.dates, sort: (x) => x.startsOn, render: range },
    { key: 'days', label: p.days, sort: (x) => dayCount(x.startsOn, x.endsOn), render: length },
    { key: 'kind', label: p.kind, sort: (x) => x.kind, render: (x) => p.kinds[x.kind] },
    { key: 'state', label: p.state, sort: (x) => x.status, render: state },
  ];
  const exportCsv = () =>
    downloadCsv(p.csv, [p.nameTr, p.nameEn, p.kind, p.startsOn, p.endsOn, p.eve, p.state, p.source], rows.map((x) => [
      x.nameTr, x.nameEn, p.kinds[x.kind], x.startsOn, x.endsOn, x.eveHalfDay ? t.yes : t.no, p.states[x.status], x.source,
    ]));
  const saved = () => {
    allowLeave();
    onItem();
    void reload(true);
    toast(t.saved);
  };
  return (
    <>
      {header}
      <p className="mb-4 max-w-prose text-sm text-fu-body">{p.lead}</p>
      {!writable && <div className="mb-4"><RoleNote>{p.readOnly}</RoleNote></div>}
      {data.missingReligiousYears.length > 0 && (
        <div role="status" className="mb-4 flex max-w-prose flex-col items-start gap-2 text-sm">
          <span className="text-fu-negative-text">{p.missingTitle(data.missingReligiousYears.join(', '))}</span>
          <span className="text-fu-body">{p.missingText}</span>
          {writable && <button type="button" className="ig-btn" onClick={() => onItem(NEW, RELIGIOUS)}>{p.missingAdd}</button>}
        </div>
      )}
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <FilterSelect label={p.year} value={filters.year} onChange={(year) => set({ year })} options={holidayYears(data.items).map((y) => ({ id: y, label: y }))} />
        <FilterSelect label={p.kind} value={filters.kind} onChange={(kind) => set({ kind })} options={options(p.kinds)} />
        <FilterSelect label={p.state} value={filters.status} onChange={(status) => set({ status })} options={options(p.states)} />
      </div>
      {rows.length > 0 ? (
        <DataTable<Holiday>
          title={p.title} rows={rows} columns={columns} pageSize={10} searchText={(x) => `${x.nameTr} ${x.nameEn}`} onRowClick={(x) => onItem(x.id)}
          toolbar={<><CsvButton disabled={false} onClick={exportCsv} />{add}</>}
        />
      ) : data.items.length > 0 ? <EmptyState title={p.noMatchTitle} text={p.noMatchText} /> : <EmptyState title={p.emptyTitle} text={p.emptyText} action={add} />}
      <div className="mt-6"><Weekends items={data.longWeekends} range={range} /></div>
      {item === NEW && writable && (
        <Drawer title={p.add} onClose={() => leave(() => onItem())}>
          <HolidayEditor key={preset ?? NEW} item={null} kind={preset === RELIGIOUS ? 'religious' : 'national'} onSaved={saved} onConflict={() => reload(true)} />
        </Drawer>
      )}
      {open !== null && (
        <Drawer
          title={writable ? p.edit : name(open)} sub={name(open)} onClose={() => leave(() => onItem())} covered={asking}
          footer={writable && !gone && <button type="button" className={open.status === 'active' ? 'ig-btn ig-danger' : 'ig-btn'} onClick={() => setAsking(true)}>{open.status === 'active' ? p.remove : p.restore}</button>}
        >
          {open.status === 'cancelled' && <RoleNote>{p.cancelledNote}</RoleNote>}
          <div>
            {!writable && <FieldRow label={p.dates} value={range(open)} />}
            {!writable && <FieldRow label={p.kind} value={p.kinds[open.kind]} />}
            <FieldRow label={p.days} value={length(open)} />
            <FieldRow label={p.state} value={state(open)} />
            <FieldRow label={p.updated} value={time(open.updatedAt)} />
          </div>
          {writable ? (
            <RecordGone.Provider value={gone}><HolidayEditor key={open.id} item={open} kind={open.kind} onSaved={saved} onConflict={() => reload(true)} /></RecordGone.Provider>
          ) : <div className="flex flex-col gap-1 text-sm"><span className="ig-muted">{p.source}</span><span className="break-words text-fu-body">{open.source}</span></div>}
        </Drawer>
      )}
      {open !== null && asking && (
        <StatusDialog
          item={open} name={name(open)} range={range(open)} onClose={() => setAsking(false)} onConflict={() => reload(true)}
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

/** Hesaplanan uzun hafta sonları; sitede çıkan önerilerle aynı fonksiyondan (platform/holidays.ts). */
function Weekends({ items, range }: { items: readonly LongWeekend[]; range: (x: { startsOn: string; endsOn: string }) => string }) {
  const { t, number, day } = useCatalog();
  const p = t.holidays;
  type Row = LongWeekend & { id: string };
  const days = (list: readonly string[], none: string) => (list.length === 0 ? <span className="ig-muted">{none}</span> : list.map((d) => day(d)).join(', '));
  const columns: Column<Row>[] = [
    { key: 'range', label: p.dates, sort: (x) => x.startsOn, render: (x) => <span className="ig-cell-main">{range(x)}</span> },
    { key: 'days', label: p.days, sort: (x) => x.days, render: (x) => p.dayCount(number(x.days)) },
    { key: 'names', label: p.holidayNames, render: (x) => x.holidays.map((h) => h.name).join(', ') },
    { key: 'leave', label: p.leave, sort: (x) => x.leaveDays.length, render: (x) => days(x.leaveDays, p.noLeave) },
    { key: 'half', label: p.half, render: (x) => days(x.halfDays, p.noHalf) },
  ];
  return (
    <section aria-label={p.weekends}>
      <p className="mb-3 max-w-prose text-sm text-fu-body">{p.weekendsLead}</p>
      {items.length === 0 ? <p className="ig-muted text-sm">{p.weekendsEmpty}</p> : <DataTable<Row> title={p.weekends} rows={items.map((x) => ({ ...x, id: x.startsOn }))} columns={columns} pageSize={10} />}
    </section>
  );
}

const KEYS = ['nameTr', 'nameEn', 'kind', 'startsOn', 'endsOn', 'eveHalfDay', 'source'];
const keyOf = (pointer: string) => pointer.slice(1);
/** Günler ve arife tek bilgidir: biri başkasınca değiştiyse seçim birlikte yapılır. */
const GROUPS: readonly FormGroup<HolidayForm>[] = [{ id: 'startsOn', keys: ['startsOn', 'endsOn', 'eveHalfDay'] }];

function HolidayEditor({ item, kind, onSaved, onConflict }: { item: Holiday | null; kind: Holiday['kind']; onSaved: () => void; onConflict: () => unknown }) {
  const { t, number } = useCatalog();
  const p = t.holidays;
  const write = useWrite(onConflict);
  const draft = useDraft(holidayForm(item, kind), GROUPS);
  const { form: f, set } = draft;
  const [checked, setChecked] = useState(false);
  const { value, issues } = readHoliday(f);
  const errors: Record<string, string> = {
    ...Object.fromEntries(Object.entries(write.failure?.fields ?? {}).map(([k, v]) => [keyOf(k), v])),
    ...(checked ? Object.fromEntries(Object.entries(issues).map(([k, code]) => [k, p.issues[code]])) : {}),
  };
  const submit = () => {
    setChecked(true);
    if (Object.keys(issues).length > 0) return;
    void write.run(() => (item === null ? api.createHoliday(value) : api.updateHoliday(item.id, { ...value, version: item.version }))).then((ok) => {
      if (ok) onSaved();
    });
  };
  const length = issues.startsOn === undefined && issues.endsOn === undefined ? p.dayCount(number(dayCount(f.startsOn, f.endsOn))) : null;
  return (
    <ItemForm onSubmit={submit} busy={write.busy} failure={write.failure} known={(x) => KEYS.includes(keyOf(x))} draft={draft} labels={{ nameTr: p.nameTr, nameEn: p.nameEn, kind: p.kind, startsOn: p.dates, endsOn: p.endsOn, eveHalfDay: p.eve, source: p.source }}>
      <TextField label={p.nameTr} required maxLength={HOLIDAY_NAME.max} value={f.nameTr} onChange={(nameTr) => set({ nameTr })} error={errors.nameTr} hint={p.nameHint} />
      <TextField label={p.nameEn} required maxLength={HOLIDAY_NAME.max} value={f.nameEn} onChange={(nameEn) => set({ nameEn })} error={errors.nameEn} />
      <SelectField label={p.kind} required empty={null} value={f.kind} onChange={(v) => set({ kind: v as Holiday['kind'] })} options={HOLIDAY_KINDS.map((id) => ({ id, label: p.kinds[id] }))} error={errors.kind} />
      <div className="grid grid-cols-2 gap-3">
        <TextField label={p.startsOn} required type="date" value={f.startsOn} onChange={(v) => set(withStart(f, v))} error={errors.startsOn} />
        <TextField label={p.endsOn} required type="date" value={f.endsOn} {...(f.startsOn === '' ? {} : { min: f.startsOn })} onChange={(endsOn) => set({ endsOn })} error={errors.endsOn} hint={length ?? p.endsOnHint} />
      </div>
      <div className="flex flex-col gap-1">
        <label className="flex items-center gap-2 text-sm text-fu-body">
          <input type="checkbox" checked={f.eveHalfDay} onChange={(e) => set({ eveHalfDay: e.target.checked })} />
          <span>{p.eve}</span>
        </label>
        <span className="ig-muted text-xs">{p.eveHint}</span>
      </div>
      <TextArea label={p.source} required maxLength={HOLIDAY_SOURCE.max} value={f.source} onChange={(source) => set({ source })} error={errors.source} hint={p.sourceHint} />
    </ItemForm>
  );
}

function StatusDialog({ item, name, range, onClose, onDone, onConflict }: { item: Holiday; name: string; range: string; onClose: () => void; onDone: () => void; onConflict: () => unknown }) {
  const { t } = useCatalog();
  const p = t.holidays;
  const write = useWrite(onConflict);
  const active = item.status === 'active';
  return (
    <ConfirmDialog
      title={active ? p.removeTitle : p.restoreTitle} body={<p>{active ? p.removeBody(name, range) : p.restoreBody(name, range)}</p>} confirm={active ? p.remove : p.restore} danger={active}
      busy={write.busy} failure={write.failure} onClose={onClose}
      onConfirm={() => {
        void write.run(() => api.updateHoliday(item.id, { status: active ? 'cancelled' : 'active', version: item.version })).then((ok) => {
          if (ok) onDone();
        });
      }}
    />
  );
}

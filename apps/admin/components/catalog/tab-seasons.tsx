'use client';
// A-03 Sezonlar: tesisin, bir birimin ya da bir aktivitenin açık ve kapalı olduğu dönem.
import { useCallback, useState } from 'react';
import { type Column, FieldRow, Pill } from '@/components/ingot/shell/kit';
import { type AdminPlace, api, type Season } from '@/lib/api';
import { type FormGroup, isIssue, istanbulDay, type Issues, observedAt } from '@/lib/catalog';
import { codeOptions, codeText } from '@/lib/catalog-codes';
import { type PlaceTabProps, useCatalog, useDraft, useLoad, useWrite } from './hooks';
import { ItemForm, type ItemFormProps, ItemsTab } from './items-tab';
import { SelectField, TextField } from './ui';

export interface Subject {
  type: Season['subjectType'];
  id: string;
  name: string;
}

/** Sezonun ve fiyatın bağlanabileceği kayıtlar: tesisin kendisi, birimleri ve aktiviteleri. */
export function useSubjects(place: AdminPlace): { subjects: Subject[]; nameOf: (type: string, id: string) => string } {
  const { c } = useCatalog();
  const { id, category } = place;
  const load = useCallback(async (): Promise<Subject[]> => {
    if (category === 'accommodation') return (await api.units(id)).map((u) => ({ type: 'unit' as const, id: u.id, name: u.name }));
    if (category === 'activity') return (await api.experiences(id)).map((e) => ({ type: 'experience' as const, id: e.id, name: e.name }));
    return [];
  }, [id, category]);
  const { data } = useLoad(load);
  const subjects: Subject[] = [{ type: 'place', id, name: codeText(c.subject, 'place') }, ...(data ?? [])];
  return { subjects, nameOf: (type, key) => subjects.find((s) => s.type === type && s.id === key)?.name ?? codeText(c.subject, type) };
}

const SOURCES = ['phone', 'website', 'onsite', 'partner'] as const;

export function SeasonsTab(props: PlaceTabProps) {
  const { t, c, day, allowed } = useCatalog();
  const s = t.seasons;
  const id = props.place.id;
  const { subjects, nameOf } = useSubjects(props.place);
  const load = useCallback(() => api.seasons(id), [id]);
  const range = (x: Season) => `${day(x.from)} – ${day(x.to)}`;
  const state = (x: Season) => <Pill tone={x.state === 'open' ? 'pos' : 'warn'}>{codeText(c.seasonState, x.state)}</Pill>;
  const source = (x: Season) => [codeText(c.source, x.source), day(x.observedAt)].filter(Boolean).join(' · ');
  const columns: Column<Season>[] = [
    { key: 'subject', label: c.field.subject ?? '', sort: (x) => nameOf(x.subjectType, x.subjectId), render: (x) => <span className="ig-cell-main">{nameOf(x.subjectType, x.subjectId)}</span> },
    { key: 'range', label: s.range, sort: (x) => x.from, render: range },
    { key: 'state', label: c.field.state ?? '', sort: (x) => x.state, render: state },
    { key: 'recurring', label: c.field.recurring ?? '', render: (x) => (x.recurring ? t.yes : t.no) },
    { key: 'source', label: t.source.label, render: source },
  ];
  return (
    <ItemsTab<Season>
      {...props} text={s} load={load} columns={columns} name={(x) => `${nameOf(x.subjectType, x.subjectId)} ${range(x)}`} editable={allowed('adminUpdateSeason')} remove={(x) => api.deleteSeason(x.id, x.version)}
      csv={{ file: 'sezonlar.csv', header: [c.field.subject ?? '', c.field.from ?? '', c.field.to ?? '', c.field.state ?? '', c.field.recurring ?? '', t.source.label, c.field.observedAt ?? ''], row: (x) => [nameOf(x.subjectType, x.subjectId), x.from, x.to, codeText(c.seasonState, x.state), x.recurring ? t.yes : t.no, codeText(c.source, x.source), x.observedAt] }}
      form={(p) => <SeasonForm key={p.item?.id ?? 'yeni'} {...p} placeId={id} subjects={subjects} />}
      view={(x) => (
        <div>
          <FieldRow label={c.field.subject ?? ''} value={nameOf(x.subjectType, x.subjectId)} />
          <FieldRow label={s.range} value={range(x)} />
          <FieldRow label={c.field.state ?? ''} value={state(x)} />
          <FieldRow label={c.field.recurring ?? ''} value={x.recurring ? t.yes : t.no} />
          <FieldRow label={t.source.label} value={source(x)} />
        </div>
      )}
    />
  );
}

const KEYS = ['subjectType', 'subjectId', 'from', 'to', 'state', 'recurring', 'source', 'observedAt'];
const keyOf = (pointer: string) => pointer.slice(1);

const seasonForm = (x: Season | null, placeId: string) => ({
  subject: x === null ? `place/${placeId}` : `${x.subjectType}/${x.subjectId}`, from: x?.from ?? '', to: x?.to ?? '', state: x?.state ?? 'open',
  recurring: x?.recurring ?? true, source: (x?.source ?? '') as string, day: x === null ? '' : istanbulDay(x.observedAt),
});
/** Tarih aralığı, açık ya da kapalı olması ve tekrarı tek bilgidir; kaynağı da onu anlatır. */
const GROUPS: readonly FormGroup<ReturnType<typeof seasonForm>>[] = [{ id: 'state', keys: ['state', 'from', 'to', 'recurring', 'source', 'day'] }];

function SeasonForm({ item, placeId, subjects, onSaved, onConflict }: ItemFormProps<Season> & { placeId: string; subjects: Subject[] }) {
  const { t, c, issueTexts } = useCatalog();
  const s = t.seasons;
  const write = useWrite(onConflict);
  const [issues, setIssues] = useState<Issues>({});
  const today = istanbulDay(new Date());
  const draft = useDraft(seasonForm(item, placeId), GROUPS);
  const { form: f, set } = draft;

  const submit = () => {
    const found: Issues = {};
    if (f.from === '') found.from = { code: 'date' };
    if (f.to === '') found.to = { code: 'date' };
    if (f.from !== '' && f.to !== '' && f.to < f.from) found.to = { code: 'order' };
    if (f.source === '') found.source = { code: 'source' };
    const at = item !== null && f.day === istanbulDay(item.observedAt) ? item.observedAt : observedAt(f.day, new Date());
    if (isIssue(at)) found.observedAt = at;
    setIssues(found);
    if (isIssue(at) || Object.keys(found).length > 0) return;
    const values = { from: f.from, to: f.to, state: f.state, recurring: f.recurring, source: f.source as Season['source'], observedAt: at };
    const [subjectType = 'place', subjectId = placeId] = f.subject.split('/') as [Season['subjectType'], string];
    void write.run(() => (item === null ? api.createSeason(placeId, { ...values, subjectType, subjectId }) : api.updateSeason(item.id, { ...values, version: item.version }))).then((ok) => {
      if (ok) onSaved();
    });
  };
  const errors: Record<string, string> = { ...Object.fromEntries(Object.entries(write.failure?.fields ?? {}).map(([k, v]) => [keyOf(k), v])), ...issueTexts(issues) };
  return (
    <ItemForm onSubmit={submit} busy={write.busy} failure={write.failure} known={(p) => KEYS.includes(keyOf(p))} draft={draft} labels={{ recurring: s.recurring, day: t.source.day }}>
      <SelectField label={c.field.subject ?? ''} required empty={null} value={f.subject} disabled={item !== null} onChange={(subject) => set({ subject })} options={subjects.map((x) => ({ id: `${x.type}/${x.id}`, label: x.name }))} error={errors.subjectId ?? errors.subjectType} hint={item === null ? undefined : s.subjectFixed} />
      <SelectField label={c.field.state ?? ''} required empty={null} value={f.state} onChange={(v) => set({ state: v as Season['state'] })} options={codeOptions(c.seasonState)} error={errors.state} />
      <div className="grid grid-cols-2 gap-3">
        <TextField label={c.field.from ?? ''} required type="date" value={f.from} onChange={(from) => set({ from })} error={errors.from} />
        <TextField label={c.field.to ?? ''} required type="date" value={f.to} onChange={(to) => set({ to })} error={errors.to} />
      </div>
      <label className="flex items-center gap-2 text-sm text-fu-body">
        <input type="checkbox" checked={f.recurring} onChange={(e) => set({ recurring: e.target.checked })} />
        {s.recurring}
      </label>
      <div className="grid grid-cols-2 gap-3">
        <SelectField label={t.source.kind} required value={f.source} onChange={(source) => set({ source, day: f.day === '' ? today : f.day })} options={codeOptions(c.source, SOURCES)} error={errors.source} />
        <TextField label={t.source.day} required type="date" max={today} value={f.day} onChange={(day) => set({ day })} error={errors.observedAt} />
      </div>
    </ItemForm>
  );
}

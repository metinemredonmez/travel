'use client';
// A-03 Aktiviteler (yalnız aktivite türü): tesisin sunduğu turlar ve etkinlikler. Yayın için en az biri gerekir.
import { useCallback, useState } from 'react';
import { type Column, FieldRow } from '@/components/ingot/shell/kit';
import { api, type Experience } from '@/lib/api';
import { type FormGroup, isIssue, type Issues, keepSource, sourceDraft, wholeNumber } from '@/lib/catalog';
import { codeText } from '@/lib/catalog-codes';
import { type PlaceTabProps, useCatalog, useDraft, useOptions, useWrite } from './hooks';
import { ItemForm, type ItemFormProps, ItemsTab } from './items-tab';
import { Field, SourceInputsRow, SourceText, TagPicker, TextField } from './ui';

export function ExperiencesTab(props: PlaceTabProps) {
  const { t, c, number, allowed } = useCatalog();
  const e = t.experiences;
  const id = props.place.id;
  const load = useCallback(() => api.experiences(id), [id]);
  const duration = (x: Experience) => (x.durationMin === null || x.durationMin === undefined ? t.form.unknown : e.minutes(number(x.durationMin)));
  const age = (x: Experience) => (x.minAge === null || x.minAge === undefined ? t.form.unknown : number(x.minAge));
  const columns: Column<Experience>[] = [
    { key: 'name', label: c.field.name ?? '', sort: (x) => x.name, render: (x) => <span className="ig-cell-main">{x.name}</span> },
    { key: 'duration', label: e.duration, sort: (x) => x.durationMin ?? 0, render: duration },
    { key: 'age', label: c.field.minAge ?? '', sort: (x) => x.minAge ?? 0, render: age },
    { key: 'source', label: t.source.label, render: (x) => <SourceText source={x.source} /> },
  ];
  return (
    <ItemsTab<Experience>
      {...props} text={e} load={load} columns={columns} name={(x) => x.name} editable={allowed('adminUpdateExperience')} remove={(x) => api.deleteExperience(x.id, x.version)}
      csv={{ file: 'aktiviteler.csv', header: [c.field.name ?? '', c.field.durationMin ?? '', c.field.minAge ?? '', t.source.label], row: (x) => [x.name, x.durationMin ?? null, x.minAge ?? null, codeText(c.source, x.source?.source)] }}
      form={(p) => <ExperienceForm key={p.item?.id ?? 'yeni'} {...p} placeId={id} />}
      view={(x) => (
        <div>
          <FieldRow label={e.duration} value={duration(x)} />
          <FieldRow label={c.field.minAge ?? ''} value={age(x)} />
          <FieldRow label={c.field.tags ?? ''} value={x.tags.map((v) => codeText(c.tag, v)).join(', ') || t.form.unknown} />
          <FieldRow label={t.source.label} value={<SourceText source={x.source} />} />
        </div>
      )}
    />
  );
}

const KEYS = ['name', 'durationMin', 'minAge', 'source', 'tags'];
const keyOf = (pointer: string) => pointer.split('/')[1] ?? '';

const experienceForm = (x: Experience | null) => ({
  name: x?.name ?? '', durationMin: String(x?.durationMin ?? ''), minAge: String(x?.minAge ?? ''), source: sourceDraft(x?.source), tags: [...(x?.tags ?? [])] as string[],
});
/** Kaynak aktivitenin tamamını anlatır. */
const GROUPS: readonly FormGroup<ReturnType<typeof experienceForm>>[] = [{ id: 'source', keys: ['source'], about: ['name', 'durationMin', 'minAge', 'source', 'tags'] }];

function ExperienceForm({ item, placeId, onSaved, onConflict }: ItemFormProps<Experience> & { placeId: string }) {
  const { t, c, issueTexts } = useCatalog();
  const { options } = useOptions();
  const write = useWrite(onConflict);
  const [issues, setIssues] = useState<Issues>({});
  const draft = useDraft(experienceForm(item), GROUPS);
  const { form: f, set } = draft;

  const submit = () => {
    const found: Issues = {};
    const optional = (key: 'durationMin' | 'minAge', min: number, max: number): number | null => {
      const v = wholeNumber(f[key], min, max);
      if (!isIssue(v)) return v;
      found[key] = v;
      return null;
    };
    const name = f.name.trim();
    if (name.length < 2) found.name = name === '' ? { code: 'required' } : { code: 'short', min: 2 };
    const source = keepSource(f.source, item?.source, 'experience', new Date());
    if (isIssue(source)) found.source = source;
    const durationMin = optional('durationMin', 15, 1440);
    const minAge = optional('minAge', 0, 99);
    setIssues(found);
    if (isIssue(source) || Object.keys(found).length > 0) return;
    const body = { name, source, tags: f.tags as Experience['tags'] };
    void write
      .run(() =>
        item === null
          ? api.createExperience(placeId, { ...body, ...(durationMin === null ? {} : { durationMin }), ...(minAge === null ? {} : { minAge }) })
          : api.updateExperience(item.id, { ...body, durationMin, minAge, version: item.version }),
      )
      .then((ok) => {
        if (ok) onSaved();
      });
  };
  const errors: Record<string, string> = { ...Object.fromEntries(Object.entries(write.failure?.fields ?? {}).map(([k, v]) => [keyOf(k), v])), ...issueTexts(issues) };
  return (
    <ItemForm onSubmit={submit} busy={write.busy} failure={write.failure} known={(p) => KEYS.includes(keyOf(p))} draft={draft}>
      <TextField label={c.field.name ?? ''} required maxLength={120} value={f.name} onChange={(name) => set({ name })} error={errors.name} />
      <div className="grid grid-cols-2 gap-3">
        <TextField label={c.field.durationMin ?? ''} inputMode="numeric" maxLength={4} value={f.durationMin} onChange={(durationMin) => set({ durationMin })} error={errors.durationMin} hint={t.form.blankUnknown} />
        <TextField label={c.field.minAge ?? ''} inputMode="numeric" maxLength={2} value={f.minAge} onChange={(minAge) => set({ minAge })} error={errors.minAge} hint={t.form.blankUnknown} />
      </div>
      <SourceInputsRow compact value={f.source} field="experience" onChange={(source) => set({ source })} error={errors.source} />
      <Field label={c.field.tags ?? ''} error={errors.tags}>{(p) => <div id={p.id}><TagPicker value={f.tags} onChange={(tags) => set({ tags })} options={options} /></div>}</Field>
    </ItemForm>
  );
}

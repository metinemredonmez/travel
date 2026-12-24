'use client';
// A-03 Birimler (yalnız konaklama): oda, bungalov, çadır ya da karavan yeri. Yayın için en az biri gerekir.
import { useCallback, useState } from 'react';
import { type Column, FieldRow } from '@/components/ingot/shell/kit';
import { api, type Unit } from '@/lib/api';
import { type FormGroup, isIssue, type Issues, keepSource, sourceDraft, wholeNumber } from '@/lib/catalog';
import { codeOptions, codeText } from '@/lib/catalog-codes';
import { type PlaceTabProps, useCatalog, useDraft, useOptions, useWrite } from './hooks';
import { ItemForm, type ItemFormProps, ItemsTab } from './items-tab';
import { Field, SelectField, SourceInputsRow, SourceText, TagPicker, TextField } from './ui';

export function UnitsTab(props: PlaceTabProps) {
  const { t, c, number, allowed } = useCatalog();
  const u = t.units;
  const id = props.place.id;
  const load = useCallback(() => api.units(id), [id]);
  const people = (x: Unit) => u.people(number(x.capacityAdults), number(x.capacityChildren));
  const columns: Column<Unit>[] = [
    { key: 'name', label: c.field.name ?? '', sort: (x) => x.name, render: (x) => <span className="ig-cell-main">{x.name}</span> },
    { key: 'type', label: c.field.unitType ?? '', sort: (x) => x.unitType, render: (x) => codeText(c.unitType, x.unitType) },
    { key: 'people', label: u.capacity, sort: (x) => x.capacityAdults + x.capacityChildren, render: people },
    { key: 'count', label: c.field.count ?? '', sort: (x) => x.count, render: (x) => number(x.count) },
    { key: 'source', label: t.source.label, render: (x) => <SourceText source={x.source} /> },
  ];
  return (
    <ItemsTab<Unit>
      {...props} text={u} load={load} columns={columns} name={(x) => x.name} editable={allowed('adminUpdateUnit')} remove={(x) => api.deleteUnit(x.id, x.version)}
      csv={{ file: 'birimler.csv', header: [c.field.name ?? '', c.field.unitType ?? '', c.field.capacityAdults ?? '', c.field.capacityChildren ?? '', c.field.count ?? '', t.source.label], row: (x) => [x.name, codeText(c.unitType, x.unitType), x.capacityAdults, x.capacityChildren, x.count, codeText(c.source, x.source?.source)] }}
      form={(p) => <UnitForm key={p.item?.id ?? 'yeni'} {...p} placeId={id} />}
      view={(x) => (
        <div>
          <FieldRow label={c.field.unitType ?? ''} value={codeText(c.unitType, x.unitType)} />
          <FieldRow label={u.capacity} value={people(x)} />
          <FieldRow label={c.field.count ?? ''} value={number(x.count)} />
          <FieldRow label={c.field.tags ?? ''} value={x.tags.map((v) => codeText(c.tag, v)).join(', ') || t.form.unknown} />
          <FieldRow label={t.source.label} value={<SourceText source={x.source} />} />
        </div>
      )}
    />
  );
}

const KEYS = ['name', 'unitType', 'capacityAdults', 'capacityChildren', 'count', 'source', 'tags'];
/** `/source/observedAt` → `source`; kapasite kuralı (yetişkin + çocuk) yetişkin alanında yazılır. */
const keyOf = (pointer: string) => pointer.split('/')[1] ?? '';

const unitForm = (x: Unit | null) => ({
  name: x?.name ?? '', unitType: (x?.unitType ?? '') as string, capacityAdults: String(x?.capacityAdults ?? ''), capacityChildren: String(x?.capacityChildren ?? '0'),
  count: String(x?.count ?? '1'), source: sourceDraft(x?.source), tags: [...(x?.tags ?? [])] as string[],
});
/** Kapasite iki alanda tek bilgidir; kaynak birimin tamamını anlatır. */
const GROUPS: readonly FormGroup<ReturnType<typeof unitForm>>[] = [
  { id: 'capacityAdults', keys: ['capacityAdults', 'capacityChildren'] },
  { id: 'source', keys: ['source'], about: ['name', 'unitType', 'capacityAdults', 'capacityChildren', 'count', 'source', 'tags'] },
];

function UnitForm({ item, placeId, onSaved, onConflict }: ItemFormProps<Unit> & { placeId: string }) {
  const { t, c, issueTexts } = useCatalog();
  const { options } = useOptions();
  const write = useWrite(onConflict);
  const [issues, setIssues] = useState<Issues>({});
  const draft = useDraft(unitForm(item), GROUPS);
  const { form: f, set } = draft;

  const submit = () => {
    const found: Issues = {};
    const whole = (key: 'capacityAdults' | 'capacityChildren' | 'count', min: number, max: number): number => {
      const v = wholeNumber(f[key], min, max);
      if (v === null || isIssue(v)) found[key] = v ?? { code: 'required' };
      return typeof v === 'number' ? v : 0;
    };
    const name = f.name.trim();
    if (name === '') found.name = { code: 'required' };
    if (f.unitType === '') found.unitType = { code: 'required' };
    const source = keepSource(f.source, item?.source, 'unit', new Date());
    if (isIssue(source)) found.source = source;
    const values = { name, unitType: f.unitType as Unit['unitType'], capacityAdults: whole('capacityAdults', 1, 20), capacityChildren: whole('capacityChildren', 0, 10), count: whole('count', 1, 500), tags: f.tags as Unit['tags'] };
    setIssues(found);
    if (isIssue(source) || Object.keys(found).length > 0) return;
    const body = { ...values, source };
    void write.run(() => (item === null ? api.createUnit(placeId, body) : api.updateUnit(item.id, { ...body, version: item.version }))).then((ok) => {
      if (ok) onSaved();
    });
  };
  const errors: Record<string, string> = { ...Object.fromEntries(Object.entries(write.failure?.fields ?? {}).map(([k, v]) => [keyOf(k), v])), ...issueTexts(issues) };
  return (
    <ItemForm onSubmit={submit} busy={write.busy} failure={write.failure} known={(p) => KEYS.includes(keyOf(p))} draft={draft}>
      <TextField label={c.field.name ?? ''} required maxLength={80} value={f.name} onChange={(name) => set({ name })} error={errors.name} hint={t.units.nameHint} />
      <SelectField label={c.field.unitType ?? ''} required value={f.unitType} onChange={(unitType) => set({ unitType })} options={codeOptions(c.unitType)} error={errors.unitType} />
      <div className="grid grid-cols-3 gap-3">
        <TextField label={c.field.capacityAdults ?? ''} required inputMode="numeric" maxLength={2} value={f.capacityAdults} onChange={(capacityAdults) => set({ capacityAdults })} error={errors.capacityAdults} />
        <TextField label={c.field.capacityChildren ?? ''} required inputMode="numeric" maxLength={2} value={f.capacityChildren} onChange={(capacityChildren) => set({ capacityChildren })} error={errors.capacityChildren} />
        <TextField label={c.field.count ?? ''} required inputMode="numeric" maxLength={3} value={f.count} onChange={(count) => set({ count })} error={errors.count} />
      </div>
      <SourceInputsRow compact value={f.source} field="unit" onChange={(source) => set({ source })} error={errors.source} />
      <Field label={c.field.tags ?? ''} error={errors.tags}>{(p) => <div id={p.id}><TagPicker value={f.tags} onChange={(tags) => set({ tags })} options={options} /></div>}</Field>
    </ItemForm>
  );
}

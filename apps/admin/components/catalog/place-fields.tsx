'use client';
// Tesis formunun alanları: "Yeni tesis" ve Genel sekmesi aynı parçayı kullanır. Her bilgi alanının kaynağı ve gözlem
// tarihi vardır (ADM-01 AC2): üstte bir kez yazılan kaynak bütün alanlara gider, istenirse alana ayrı kaynak yazılır.
import { type ReactNode, useState } from 'react';
import { Card, Icons } from '@/components/ingot/shell/kit';
import type { AdminPlace, CatalogOptions } from '@/lib/api';
import { EMPTY_PLACE, filled, formKey, type PlaceForm, type SourceDraft, type SourcedField, type SourceInputs } from '@/lib/catalog';
import { codeOptions, codeText } from '@/lib/catalog-codes';
import { parseTl } from '@/lib/money';
import { optionText, useCatalog } from './hooks';
import { Field, SelectField, SourceInputsRow, SourceText, TagPicker, TextArea, TextField } from './ui';

const KEYS = new Set([...Object.keys(EMPTY_PLACE), 'regionId', 'category']);
/** Sunucunun alan hatası bu formda bir alanın altında yazılıyor mu; yazılmıyorsa hata özetinde görünür. */
export function isKnownPointer(pointer: string): boolean {
  const key = formKey(pointer);
  return KEYS.has(key) || key === 'source' || key.startsWith('source:');
}

export interface PlaceFieldsProps {
  form: PlaceForm;
  onForm: (patch: Partial<PlaceForm>) => void;
  sources: SourceInputs;
  onSources: (s: SourceInputs) => void;
  errors: Record<string, string>;
  options: CatalogOptions | null;
  category: string;
  /** Var olan tesiste kayıtlı kaynaklar; yeni tesiste boş. */
  saved: AdminPlace['sources'];
  /** Değeri değişen alanlar (var olan tesiste): kayıtlı kaynağı artık geçerli değildir. */
  changed: readonly SourcedField[];
  /** Formun başındaki tür ve bölge alanları (yalnız yeni tesiste). */
  head?: ReactNode;
}

export function PlaceFields({ form, onForm, sources, onSources, errors, options, category, saved, changed, head }: PlaceFieldsProps) {
  const { t, c, money } = useCatalog();
  const f = t.form;
  const setBase = (base: SourceDraft) => onSources({ ...sources, base });
  const subtypes = options?.subtypes.filter((s) => s.category === category).map((s) => ({ id: s.code, label: optionText(c.subtype, options.subtypes, s.code) })) ?? [];
  const districts = [...(options?.districts ?? [])].sort((a, b) => `${a.province} ${a.name}`.localeCompare(`${b.province} ${b.name}`, 'tr'));
  const fee = form.petFee.trim() === '' ? null : parseTl(form.petFee);

  const source = (field: SourcedField) => (
    <SourceLine
      field={field} own={sources.own[field]} saved={saved[`/${field}`]} changed={changed.includes(field)} existing={head === undefined} has={filled(form, field)} error={errors[`source:${field}`]}
      onOwn={(d) => {
        const own = { ...sources.own };
        if (d === null) delete own[field];
        else own[field] = d;
        onSources({ ...sources, own });
      }}
    />
  );
  const text = (key: keyof PlaceForm, label: string, extra: Partial<Parameters<typeof TextField>[0]> = {}) => (
    <TextField label={label} value={form[key] as string} onChange={(v) => onForm({ [key]: v })} error={errors[key]} {...extra} />
  );

  return (
    <div className="flex flex-col gap-4">
      <Card title={f.sourceTitle} sub={f.sourceSub}>
        <SourceInputsRow value={sources.base} onChange={setBase} field={null} error={errors.source} />
        <p className="mt-3 flex items-start gap-2 text-sm text-fu-body">
          <Icons.Shield size={16} className="mt-0.5 shrink-0" />
          <span>{f.noCopy}</span>
        </p>
      </Card>

      <Card title={f.identity}>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {head}
          <SelectField label={c.field.subtype ?? ''} required value={form.subtype} onChange={(subtype) => onForm({ subtype })} options={subtypes} error={errors.subtype} disabled={category === ''} hint={category === '' ? f.subtypeFirst : undefined} />
          <div className="flex flex-col gap-2">
            {text('name', c.field.name ?? '', { required: true, maxLength: 120, anchor: 'name' })}
            {source('name')}
          </div>
        </div>
      </Card>

      <Card title={f.where}>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <SelectField label={c.field.district ?? ''} required anchor="district" value={form.districtId} onChange={(districtId) => onForm({ districtId })} options={districts.map((d) => ({ id: d.id, label: `${d.name}, ${d.province}` }))} error={errors.districtId} />
            {source('district')}
          </div>
          <div className="flex flex-col gap-2">
            {text('addressText', c.field.addressText ?? '', { maxLength: 200, anchor: 'addressText' })}
            {source('addressText')}
          </div>
          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-2 gap-3">
              {text('lat', f.lat, { required: true, inputMode: 'decimal', maxLength: 20, placeholder: '40.690000', anchor: 'location' })}
              {text('lon', f.lon, { required: true, inputMode: 'decimal', maxLength: 20, placeholder: '30.270000' })}
            </div>
            <span className="ig-muted text-xs">{f.locationHint}</span>
            {source('location')}
          </div>
          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-2 gap-3">
              <SelectField label={f.waterBody} anchor="water" value={form.waterBody} onChange={(waterBody) => onForm({ waterBody })} options={codeOptions(c.water)} empty={f.unknown} error={errors.waterBody} />
              {text('waterDistance', f.waterDistance, { inputMode: 'numeric', maxLength: 6 })}
            </div>
            {source('water')}
          </div>
        </div>
      </Card>

      <Card title={f.about}>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-2 md:col-span-2">
            <TextArea label={c.field.description ?? ''} anchor="description" value={form.description} onChange={(description) => onForm({ description })} maxLength={4000} hint={f.descriptionHint} error={errors.description} />
            {source('description')}
          </div>
          <div className="flex flex-col gap-2 md:col-span-2">
            <Field label={c.field.tags ?? ''} anchor="tags" error={errors.tags} hint={f.tagsHint}>
              {(p) => <div id={p.id} tabIndex={-1} aria-describedby={p['aria-describedby']}><TagPicker value={form.tags} onChange={(tags) => onForm({ tags })} options={options} /></div>}
            </Field>
            {source('tags')}
          </div>
          <div className="flex flex-col gap-2">
            {text('capacityTotal', c.field.capacityTotal ?? '', { inputMode: 'numeric', maxLength: 4, anchor: 'capacityTotal', hint: f.capacityHint })}
            {source('capacityTotal')}
          </div>
        </div>
      </Card>

      <Card title={c.field.petPolicy} sub={f.unknownRule}>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <SelectField label={c.field.allowed ?? ''} anchor="petPolicy" value={form.petAllowed} onChange={(v) => onForm({ petAllowed: v as PlaceForm['petAllowed'] })} options={[{ id: 'yes', label: t.yes }, { id: 'no', label: t.no }]} empty={f.unknown} error={errors.petAllowed} />
          {text('petMaxCount', c.field.maxCount ?? '', { inputMode: 'numeric', maxLength: 2 })}
          {text('petMaxWeightKg', c.field.maxWeightKg ?? '', { inputMode: 'numeric', maxLength: 3 })}
          {text('petFee', f.petFee, { inputMode: 'decimal', maxLength: 14, hint: fee === null ? undefined : money(fee) })}
          <SelectField label={c.field.feeBasis ?? ''} value={form.petFeeBasis} onChange={(petFeeBasis) => onForm({ petFeeBasis })} options={codeOptions(c.petFeeBasis)} empty={f.noFee} error={errors.petFeeBasis} />
          {text('petNotes', c.field.notes ?? '', { maxLength: 280 })}
        </div>
        <div className="mt-3">{source('petPolicy')}</div>
      </Card>

      <Card title={c.field.bookingPolicy} sub={f.unknownRule}>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {text('depositPercent', c.field.depositPercent ?? '', { inputMode: 'numeric', maxLength: 3, anchor: 'bookingPolicy' })}
          {text('depositDueDays', c.field.depositDueDays ?? '', { inputMode: 'numeric', maxLength: 3, hint: f.depositDueHint })}
          {text('freeCancellationDays', c.field.freeCancellationDays ?? '', { inputMode: 'numeric', maxLength: 3, hint: f.freeCancelHint })}
        </div>
        <div className="mt-3">{source('bookingPolicy')}</div>
      </Card>
    </div>
  );
}

/** Alanın kaynak satırı: kayıtlı kaynak, ortak kaynağın yazılacağı bilgisi ya da alana özel kaynak girişi. */
function SourceLine({ field, own, saved, changed, existing, has, error, onOwn }: {
  field: SourcedField; own: SourceDraft | undefined; saved: AdminPlace['sources'][string] | undefined; changed: boolean; existing: boolean; has: boolean; error: string | undefined; onOwn: (d: SourceDraft | null) => void;
}) {
  const { t, c } = useCatalog();
  // Kayıtlı ama kaynaksız alan (eski veri): değer değişmese de kaynağı istenir.
  const missing = existing && saved === undefined && !changed;
  const [last, setLast] = useState<SourceDraft>({ source: '', day: '', note: '' });
  if (!has && own === undefined) return null;
  if (own !== undefined) {
    return (
      <div className="flex flex-col gap-2 rounded-fu-md border border-fu-line p-3">
        <SourceInputsRow value={own} field={field} error={error} onChange={(d) => { setLast(d); onOwn(d); }} />
        <button type="button" className="self-start text-xs text-fu-accent-text hover:underline" onClick={() => onOwn(null)}>{t.source.useCommon}</button>
      </div>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-x-2 text-xs text-fu-muted">
      <span>
        {t.source.label}: {saved !== undefined && !changed ? <SourceText source={saved} /> : <span className={error === undefined ? undefined : 'text-fu-negative-text'}>{error ?? (missing ? t.source.missing : t.source.common)}</span>}
      </span>
      <button type="button" className="text-fu-accent-text hover:underline" onClick={() => onOwn(last)} aria-label={`${t.source.own}: ${codeText(c.field, field)}`}>{t.source.own}</button>
    </span>
  );
}

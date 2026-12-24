'use client';
// A-03 İletişim: tesisin yayında görünecek kanalları. Yayın için en az biri doğrulanmış olmalı (ADM-01 AC1).
import { useCallback, useState } from 'react';
import { type Column, FieldRow, Pill } from '@/components/ingot/shell/kit';
import { api, type ContactChannel } from '@/lib/api';
import { type FormGroup, isIssue, istanbulDay, type Issues, observedAt, phoneValue } from '@/lib/catalog';
import { codeOptions, codeText } from '@/lib/catalog-codes';
import { type PlaceTabProps, useCatalog, useDraft, useWrite } from './hooks';
import { ItemForm, type ItemFormProps, ItemsTab } from './items-tab';
import { SelectField, TextField } from './ui';

export function ContactsTab(props: PlaceTabProps) {
  const { t, c, day, allowed } = useCatalog();
  const k = t.contacts;
  const id = props.place.id;
  const load = useCallback(() => api.contactChannels(id), [id]);
  const verified = (x: ContactChannel) => (x.verifiedAt ? <Pill tone="pos">{k.verifiedAt(day(x.verifiedAt))}</Pill> : <Pill tone="warn">{k.notVerified}</Pill>);
  const columns: Column<ContactChannel>[] = [
    { key: 'type', label: k.type, sort: (x) => x.type, render: (x) => codeText(c.channel, x.type) },
    { key: 'value', label: k.value, sort: (x) => x.value, render: (x) => <span className="ig-cell-main">{x.value}</span> },
    { key: 'verified', label: k.verification, sort: (x) => x.verifiedAt ?? '', render: verified },
  ];
  return (
    <ItemsTab<ContactChannel>
      {...props} text={k} load={load} columns={columns} name={(x) => `${codeText(c.channel, x.type)} ${x.value}`} editable={allowed('adminUpdateContactChannel')} remove={(x) => api.deleteContactChannel(x.id, x.version)}
      csv={{ file: 'iletisim.csv', header: [k.type, k.value, k.verification], row: (x) => [codeText(c.channel, x.type), x.value, x.verifiedAt ?? ''] }}
      form={(p) => <ContactForm key={p.item?.id ?? 'yeni'} {...p} placeId={id} />}
      view={(x) => (
        <div>
          <FieldRow label={k.type} value={codeText(c.channel, x.type)} />
          <FieldRow label={k.value} value={x.value} />
          <FieldRow label={k.verification} value={verified(x)} />
        </div>
      )}
    />
  );
}

const MODE: Record<string, 'tel' | 'email' | 'url' | undefined> = { phone: 'tel', whatsapp: 'tel', email: 'email', website: 'url' };
const KEYS = ['type', 'value', 'verifiedAt'];
const keyOf = (pointer: string) => pointer.slice(1);

const contactForm = (x: ContactChannel | null) => ({
  type: (x?.type ?? '') as string, value: x?.value ?? '', verified: Boolean(x?.verifiedAt), day: x?.verifiedAt ? istanbulDay(x.verifiedAt) : '',
});
/** Doğrulama değere aittir: birinin yazdığı numara, başkasının eski numara için yaptığı doğrulamayı almaz. */
const GROUPS: readonly FormGroup<ReturnType<typeof contactForm>>[] = [{ id: 'value', keys: ['value', 'verified', 'day'] }];

function ContactForm({ item, placeId, onSaved, onConflict }: ItemFormProps<ContactChannel> & { placeId: string }) {
  const { t, c, issueTexts } = useCatalog();
  const k = t.contacts;
  const write = useWrite(onConflict);
  const [issues, setIssues] = useState<Issues>({});
  const today = istanbulDay(new Date());
  const saved = item?.verifiedAt ?? null;
  const draft = useDraft(contactForm(item), GROUPS);
  const { form: f, set } = draft;
  // Değer değişince eski doğrulama yeni değeri kapsamaz.
  const setValue = (value: string) => set(item !== null && value !== item.value && f.value === item.value ? { value, verified: false, day: '' } : { value });

  const submit = () => {
    const found: Issues = {};
    if (f.type === '') found.type = { code: 'required' };
    const value = f.type === 'phone' || f.type === 'whatsapp' ? phoneValue(f.value) : f.value.trim();
    if (value === '') found.value = { code: 'required' };
    const at = !f.verified ? null : saved !== null && f.day === istanbulDay(saved) ? saved : observedAt(f.day, new Date());
    if (isIssue(at)) found.verifiedAt = at;
    setIssues(found);
    if (isIssue(at) || Object.keys(found).length > 0) return;
    void write
      .run(() =>
        item === null
          ? api.createContactChannel(placeId, { type: f.type as ContactChannel['type'], value, ...(at === null ? {} : { verifiedAt: at }) })
          : api.updateContactChannel(item.id, { value, verifiedAt: at, version: item.version }),
      )
      .then((ok) => {
        if (ok) onSaved();
      });
  };
  const errors: Record<string, string> = { ...Object.fromEntries(Object.entries(write.failure?.fields ?? {}).map(([p, v]) => [keyOf(p), v])), ...issueTexts(issues) };
  const hint = Object.hasOwn(k.valueHints, f.type) ? k.valueHints[f.type as ContactChannel['type']] : undefined;
  return (
    <ItemForm onSubmit={submit} busy={write.busy} failure={write.failure} known={(p) => KEYS.includes(keyOf(p))} draft={draft} labels={{ value: k.value, verified: k.verification, day: c.field.verifiedAt ?? '' }}>
      <SelectField label={k.type} required value={f.type} disabled={item !== null} onChange={(type) => set({ type })} options={codeOptions(c.channel)} error={errors.type} hint={item === null ? undefined : k.typeFixed} />
      <TextField label={k.value} required maxLength={300} value={f.value} inputMode={MODE[f.type]} onChange={setValue} error={errors.value} hint={hint} />
      <label className="flex items-start gap-2 text-sm text-fu-body">
        <input type="checkbox" className="mt-1" checked={f.verified} onChange={(e) => set({ verified: e.target.checked, day: e.target.checked && f.day === '' ? today : f.day })} />
        <span>{k.verifiedCheck}</span>
      </label>
      {f.verified && <TextField label={c.field.verifiedAt ?? ''} required type="date" max={today} value={f.day} onChange={(day) => set({ day })} error={errors.verifiedAt} />}
    </ItemForm>
  );
}

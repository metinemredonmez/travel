'use client';
// A-03 Genel: tesisin bilgileri. Yazabilen rolde form, ötekinde okunur satırlar. Yalnız değişen alanlar gönderilir ve
// okunan sürüm eklenir; kayıt başkasınca değiştiyse kişinin yazdığı korunur, dokunmadığı alan yeni değeri alır.
import { useEffect, useRef, useState } from 'react';
import { Card, FieldRow, Icons, useToast } from '@/components/ingot/shell/kit';
import { type AdminPlace, api, type CatalogOptions } from '@/lib/api';
import { changedFields, formKey, type Issues, NO_SOURCES, patchBody, type PlaceForm, placeForm, rebase, SOURCED_FIELDS, type SourceInputs, valueLines } from '@/lib/catalog';
import { codeText } from '@/lib/catalog-codes';
import { optionText, type PlaceTabProps, useCatalog, useFocusField, useWrite } from './hooks';
import { isKnownPointer, PlaceFields } from './place-fields';
import { FailureText, Form, SourceText } from './ui';

type Props = PlaceTabProps & { options: CatalogOptions | null; onSaved: (p: AdminPlace) => void };

export function GeneralTab(props: Props) {
  const { allowed } = useCatalog();
  return allowed('adminUpdatePlace') && props.place.status !== 'archived' ? <GeneralForm {...props} /> : <GeneralView place={props.place} options={props.options} />;
}

function GeneralForm({ place, item, options, onSaved, onChanged }: Props) {
  const { t, c, issueTexts } = useCatalog();
  const f = t.form;
  const toast = useToast();
  const [form, setForm] = useState<PlaceForm>(() => placeForm(place));
  const [sources, setSources] = useState<SourceInputs>(NO_SOURCES);
  const [issues, setIssues] = useState<Issues>({});
  const write = useWrite(onChanged);
  // Formun dayandığı sürüm: tesis yeniden okununca kişinin değişiklikleri yeni değerlerin üstüne taşınır.
  const base = useRef(place);
  useEffect(() => {
    if (base.current.version === place.version) return;
    const from = placeForm(base.current);
    base.current = place;
    setForm((cur) => rebase(cur, from, placeForm(place)));
  }, [place]);
  useFocusField(item);

  const changed = changedFields(form, placeForm(place));
  const dirty = changed.length > 0 || form.subtype !== place.subtype || Object.keys(sources.own).length > 0;
  const missingSource = SOURCED_FIELDS.some((x) => place.blockers.some((b) => b.pointer === `/${x}` && b.code === 'source_required'));

  const reset = (p: AdminPlace) => {
    base.current = p;
    setForm(placeForm(p));
    setSources(NO_SOURCES);
    setIssues({});
    write.clear();
  };
  const save = async () => {
    const { body, issues: found } = patchBody(place, form, sources, new Date());
    setIssues(found);
    write.clear();
    if (Object.keys(found).length > 0) return;
    if (body === null) {
      toast(f.nothingChanged);
      return;
    }
    await write.run(async () => {
      const saved = await api.updatePlace(place.id, body);
      reset(saved);
      onSaved(saved);
      toast(f.saved);
    });
  };

  const server = Object.fromEntries(Object.entries(write.failure?.fields ?? {}).map(([k, v]) => [formKey(k), v]));
  const count = Object.keys(issues).length;
  return (
    <Form onSubmit={() => void save()} failure={write.failure}>
      {place.pendingRevisionId && <p className="mb-3 text-sm text-fu-body" role="note">{f.pendingWarning}</p>}
      <PlaceFields
        form={form} onForm={(patch) => setForm((cur) => ({ ...cur, ...patch }))} sources={sources} onSources={setSources} errors={{ ...server, ...issueTexts(issues) }}
        options={options} category={place.category} saved={place.sources} changed={changed}
      />
      <div className="mt-4 flex flex-col gap-3">
        {count > 0 && <p role="alert" className="text-sm text-fu-negative-text">{t.issues.summary(count)}</p>}
        <FailureText failure={write.failure} known={isKnownPointer} />
        <p className="ig-muted text-xs" role="status">
          {dirty ? f.changedList(changed.map((x) => codeText(c.field, x)).join(', ') || codeText(c.field, 'subtype')) : missingSource ? f.fillSources : f.noChange}
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="ig-primary" disabled={write.busy || (!dirty && sources.base.source === '')}>
            <Icons.Check size={16} />
            {f.save}
          </button>
          <button type="button" className="ig-btn" disabled={write.busy || !dirty} onClick={() => reset(place)}>{f.undo}</button>
        </div>
      </div>
    </Form>
  );
}

function GeneralView({ place, options }: { place: AdminPlace; options: CatalogOptions | null }) {
  const { t, c, values } = useCatalog();
  const raw: Record<string, unknown> = { ...place, district: `${place.district}, ${place.province}` };
  return (
    <Card title={t.detail.tabs.genel}>
      <FieldRow label={c.field.category ?? ''} value={codeText(c.category, place.category)} />
      <FieldRow label={c.field.subtype ?? ''} value={optionText(c.subtype, options?.subtypes, place.subtype)} />
      <FieldRow label={c.field.region ?? ''} value={place.regionName} />
      <FieldRow label={c.field.slug ?? ''} value={place.slug} />
      {SOURCED_FIELDS.map((field) => {
        const lines = valueLines(values, field, raw[field]);
        return (
          <FieldRow
            key={field} label={codeText(c.field, field)}
            value={
              <span className="flex max-w-prose flex-col items-end text-right">
                {lines.length === 0 ? <span className="ig-muted">{t.form.unknown}</span> : lines.map((l) => <span key={l} className="whitespace-pre-line">{l}</span>)}
                {lines.length > 0 && <span className="ig-muted text-xs">{place.sources[`/${field}`] !== undefined && `${t.source.label}: `}<SourceText source={place.sources[`/${field}`]} /></span>}
              </span>
            }
          />
        );
      })}
    </Card>
  );
}

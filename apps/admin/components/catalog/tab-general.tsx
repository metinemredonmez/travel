'use client';
// A-03 Genel: tesisin bilgileri. Yazabilen rolde form, ötekinde okunur satırlar. Yalnız değişen alanlar gönderilir ve
// okunan sürüm eklenir; kayıt başkasınca değiştiyse kişinin yazdığı korunur, dokunmadığı alan yeni değeri alır, ikisinin
// de değiştirdiği alanı kişi seçer. Form başka sekmedeyken de yaşar; kaydedilmemiş bilgi üstteki ekrana bildirilir.
import { useState } from 'react';
import { Card, FieldRow, Icons, useToast } from '@/components/ingot/shell/kit';
import { type AdminPlace, api, type CatalogOptions } from '@/lib/api';
import { changedFields, fieldText, type FormGroup, formKey, type Issues, NO_SOURCES, patchBody, PLACE_GROUPS, type PlaceForm, placeForm, SOURCED_FIELDS, type SourcedField, type SourceInputs, valueLines } from '@/lib/catalog';
import { codeText } from '@/lib/catalog-codes';
import { optionText, type PlaceTabProps, useCatalog, useDraft, useFocusField, useReport, useWrite } from './hooks';
import { isKnownPointer, PlaceFields } from './place-fields';
import { Conflicts, FailureText, Form, SourceText } from './ui';

type Props = PlaceTabProps & { options: CatalogOptions | null; onSaved: (p: AdminPlace) => void; onUnsaved: (v: boolean) => void };

export function GeneralTab(props: Props) {
  const { allowed } = useCatalog();
  return allowed('adminUpdatePlace') && props.place.status !== 'archived' ? <GeneralForm {...props} /> : <GeneralView place={props.place} options={props.options} />;
}

function GeneralForm({ place, item, options, onSaved, onChanged, onUnsaved }: Props) {
  const { t, c, values, issueTexts } = useCatalog();
  const f = t.form;
  const toast = useToast();
  const [sources, setSources] = useState<SourceInputs>(NO_SOURCES);
  // Alana yazılan ayrı kaynak, o alanın kişinin gördüğü değerini anlatır: alan da dokunulmuş sayılır.
  const draft = useDraft(placeForm(place), PLACE_GROUPS, Object.keys(sources.own));
  const { form } = draft;
  const [issues, setIssues] = useState<Issues>({});
  const write = useWrite(onChanged);
  useFocusField(item);

  const changed = changedFields(form, draft.current);
  const dirty = changed.length > 0 || form.subtype !== draft.current.subtype || Object.keys(sources.own).length > 0;
  const missingSource = SOURCED_FIELDS.some((x) => place.blockers.some((b) => b.pointer === `/${x}` && b.code === 'source_required'));
  useReport(write.busy || dirty || (missingSource && sources.base.source !== ''), onUnsaved);

  const reset = (p: AdminPlace) => {
    draft.reset(placeForm(p));
    setSources(NO_SOURCES);
    setIssues({});
    write.clear();
  };
  const save = async () => {
    const { body, issues: found } = patchBody(place, form, sources, new Date());
    setIssues(found);
    write.clear();
    if (Object.keys(found).length > 0 || draft.conflicts.length > 0) return;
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
  const shown = (g: FormGroup<PlaceForm>, x: PlaceForm): string => {
    if (g.id === 'subtype') return x.subtype === '' ? '' : optionText(c.subtype, options?.subtypes, x.subtype);
    if (g.id === 'district') return options?.districts.find((y) => y.id === x.districtId)?.name ?? '';
    return fieldText(values, x, g.id as Exclude<SourcedField, 'district'>);
  };
  return (
    <Form onSubmit={() => void save()} busy={write.busy} failure={write.failure}>
      {place.pendingRevisionId && <p className="mb-3 text-sm text-fu-body" role="note">{f.pendingWarning}</p>}
      <PlaceFields
        form={form} onForm={draft.set} sources={sources} onSources={setSources} errors={{ ...server, ...issueTexts(issues) }}
        options={options} category={place.category} saved={place.sources} changed={changed}
      />
      <div className="mt-4 flex flex-col gap-3">
        {count > 0 && <p role="alert" className="text-sm text-fu-negative-text">{t.issues.summary(count)}</p>}
        <FailureText failure={write.failure} known={isKnownPointer} />
        <Conflicts draft={draft} show={shown} onTake={(id) => { const own = { ...sources.own }; delete own[id as SourcedField]; setSources({ ...sources, own }); }} />
        <p className="ig-muted text-xs" role="status">
          {dirty ? f.changedList(changed.map((x) => codeText(c.field, x)).join(', ') || codeText(c.field, 'subtype')) : missingSource ? f.fillSources : f.noChange}
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="ig-primary" disabled={write.busy || draft.conflicts.length > 0 || (!dirty && sources.base.source === '')}>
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

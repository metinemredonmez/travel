'use client';
// A-02 "Yeni tesis" (ADM-01): kayıt taslak olarak açılır, yayın dört göz onayı ister. Zorunlular: tür, alt tür, bölge,
// ad, ilçe, konum ve bunların kaynağı.
import { useRef, useState } from 'react';
import { Icons, PageHeader, useToast } from '@/components/ingot/shell/kit';
import { api } from '@/lib/api';
import { createBody, EMPTY_PLACE, formKey, type Issues, NO_SOURCES, type PlaceForm, type SourceInputs } from '@/lib/catalog';
import { codeOptions } from '@/lib/catalog-codes';
import { allowLeave } from '@/lib/leave';
import { useAttemptKey, useCatalog, useOptions, useWrite } from './hooks';
import { LeaveGuard } from './leave-guard';
import { isKnownPointer, PlaceFields } from './place-fields';
import { FailureText, Form, Loading, LoadError, RoleNote, SelectField } from './ui';

export function PlaceCreate({ onDone }: { onDone: (id?: string) => void }) {
  const { t, c, allowed, issueTexts } = useCatalog();
  const toast = useToast();
  const { options, failed, retry } = useOptions();
  const [head, setHead] = useState({ regionId: '', category: '' });
  const [form, setForm] = useState<PlaceForm>(EMPTY_PLACE);
  const [sources, setSources] = useState<SourceInputs>(NO_SOURCES);
  const [issues, setIssues] = useState<Issues>({});
  const write = useWrite();
  const keyFor = useAttemptKey();
  // Gözlem anı son düzenlemede donar: aynı formun yeniden gönderimi aynı gövdeyi ve aynı anahtarı taşır (BUS-02).
  const stamp = useRef(new Date());
  const [unsaved, setUnsaved] = useState(false);
  const touch = () => {
    stamp.current = new Date();
    setUnsaved(true);
  };
  const p = t.places;

  const submit = async () => {
    const { body, issues: found } = createBody(head, form, sources, stamp.current);
    setIssues(found);
    write.clear();
    if (body === null) return;
    let id: string | undefined;
    if (await write.run(async () => { id = (await api.createPlace(body, keyFor(body))).id; })) {
      toast(p.created);
      allowLeave();
      onDone(id);
    }
  };

  const back = <button type="button" className="ig-btn" onClick={() => onDone()}>{t.backToPlaces}</button>;
  if (!allowed('adminCreatePlace')) {
    return (
      <>
        <PageHeader title={p.create} actions={back} />
        <RoleNote>{t.roleNotes.edit}</RoleNote>
      </>
    );
  }
  const server = Object.fromEntries(Object.entries(write.failure?.fields ?? {}).map(([k, v]) => [formKey(k), v]));
  const errors = { ...server, ...issueTexts(issues) };
  const count = Object.keys(issues).length;
  return (
    <>
      <PageHeader title={p.create} sub={p.createSub} actions={back} />
      <LeaveGuard unsaved={unsaved} />
      {failed ? <LoadError error={null} onRetry={retry} /> : options === null ? <Loading /> : (
        <Form onSubmit={() => void submit()} busy={write.busy} failure={write.failure}>
          <PlaceFields
            form={form} errors={errors} options={options} category={head.category} saved={{}} changed={[]} sources={sources}
            onForm={(patch) => { touch(); setForm((f) => ({ ...f, ...patch })); }}
            onSources={(s) => { touch(); setSources(s); }}
            head={
              <>
                <SelectField label={c.field.category ?? ''} required value={head.category} options={codeOptions(c.category)} error={errors.category} hint={p.categoryFixed} onChange={(category) => { touch(); setHead({ ...head, category }); setForm((f) => ({ ...f, subtype: '' })); }} />
                <SelectField label={c.field.region ?? ''} required value={head.regionId} options={options.regions.map((r) => ({ id: r.id, label: r.active ? r.name : `${r.name} (${t.inactive})` }))} error={errors.regionId} hint={p.regionFixed} onChange={(regionId) => { touch(); setHead({ ...head, regionId }); }} />
              </>
            }
          />
          <div className="mt-4 flex flex-col gap-3">
            {count > 0 && <p role="alert" className="text-sm text-fu-negative-text">{t.issues.summary(count)}</p>}
            <FailureText failure={write.failure} known={isKnownPointer} />
            <div className="flex flex-wrap gap-2">
              <button type="submit" className="ig-primary" disabled={write.busy}>
                <Icons.Check size={16} />
                {p.save}
              </button>
              <button type="button" className="ig-btn" disabled={write.busy} onClick={() => onDone()}>{t.cancel}</button>
            </div>
          </div>
        </Form>
      )}
    </>
  );
}

'use client';
// A-02 "Yeni tesis" (ADM-01): kayıt taslak olarak açılır, yayın dört göz onayı ister. Zorunlular: tür, alt tür, bölge,
// ad, ilçe, konum ve bunların kaynağı. Aday tesisten gelinirse (ADM-17, `#yeni/<aday>`) ad, konum ve adres dolu başlar;
// kaynak bilgisi boş kalır, çünkü aday yalnız ipucudur (İL-11).
import { useCallback, useRef, useState } from 'react';
import { OuterLink } from '@/components/candidates/shared';
import { Card, Icons, PageHeader, useToast } from '@/components/ingot/shell/kit';
import { api, type PlaceCandidate } from '@/lib/api';
import { candidateHead, candidatePlaceForm, convertible } from '@/lib/candidates';
import { createBody, EMPTY_PLACE, formKey, type Issues, NO_SOURCES, type PlaceForm, type SourceInputs } from '@/lib/catalog';
import { codeOptions } from '@/lib/catalog-codes';
import { allowLeave } from '@/lib/leave';
import { useAttemptKey, useCatalog, useLoad, useOptions, useWrite } from './hooks';
import { GuardedLink, LeaveGuard } from './leave-guard';
import { isKnownPointer, PlaceFields } from './place-fields';
import { FailureText, Form, Loading, LoadError, RoleNote, SelectField } from './ui';

export function PlaceCreate({ candidateId, onDone }: { candidateId?: string | undefined; onDone: (id?: string) => void }) {
  const { t, allowed } = useCatalog();
  const may = allowed('adminCreatePlace');
  const load = useCallback(() => api.placeCandidate(candidateId ?? ''), [candidateId]);
  const { data, error, reload } = useLoad(candidateId === undefined || !may ? null : load);
  if (may && candidateId === undefined) return <CreateForm candidate={null} onDone={onDone} />;
  if (may && data !== null && convertible(data)) return <CreateForm candidate={data} onDone={onDone} />;
  const q = t.candidates.create;
  return (
    <>
      <PageHeader title={candidateId === undefined ? t.places.create : q.title} actions={<button type="button" className="ig-btn" onClick={() => onDone()}>{t.backToPlaces}</button>} />
      {!may ? <RoleNote>{t.roleNotes.edit}</RoleNote>
      : data !== null ? (
        <Card title={data.name}>
          <p className="mb-3 text-sm text-fu-body">{data.status === 'converted' ? q.done : q.rejected}</p>
          {data.placeId === null ? <GuardedLink className="ig-btn" href={`/aday-tesisler#adaylar/${data.id}`}>{q.openCandidate}</GuardedLink> : <GuardedLink className="ig-btn" href={`/tesisler#${data.placeId}`}>{q.openDraft}</GuardedLink>}
        </Card>
      )
      : error === null ? <Loading /> : <LoadError error={error} onRetry={() => void reload()} />}
    </>
  );
}

function CandidateNote({ candidate: x }: { candidate: PlaceCandidate }) {
  const { t } = useCatalog();
  const p = t.candidates;
  return (
    <div className="mb-4">
      <Card title={p.create.title}>
        <p className="max-w-prose text-sm text-fu-body">{p.create.note(`${x.sourceName}, ${x.release}`)}</p>
        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-fu-ink">
          <span>{p.list.phone}: {x.phone ?? p.list.none}</span>
          <span>{p.list.website}: {x.website === null ? p.list.none : <OuterLink url={x.website} />}</span>
          <GuardedLink className="text-fu-accent-text hover:underline" href={`/aday-tesisler#adaylar/${x.id}`}>{p.create.openCandidate}</GuardedLink>
        </p>
      </Card>
    </div>
  );
}

function CreateForm({ candidate, onDone }: { candidate: PlaceCandidate | null; onDone: (id?: string) => void }) {
  const { t, c, issueTexts } = useCatalog();
  const toast = useToast();
  const { options, failed, retry } = useOptions();
  const [head, setHead] = useState<{ regionId: string; category: string }>(candidate === null ? { regionId: '', category: '' } : candidateHead(candidate));
  const [form, setForm] = useState<PlaceForm>(candidate === null ? EMPTY_PLACE : candidatePlaceForm(candidate));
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
    const { body: place, issues: found } = createBody(head, form, sources, stamp.current);
    setIssues(found);
    write.clear();
    if (place === null) return;
    const body = candidate === null ? place : { ...place, candidate: { id: candidate.id, version: candidate.version } };
    let id: string | undefined;
    if (await write.run(async () => { id = (await api.createPlace(body, keyFor(body))).id; })) {
      toast(p.created);
      allowLeave();
      onDone(id);
    }
  };

  const back = <button type="button" className="ig-btn" onClick={() => onDone()}>{t.backToPlaces}</button>;
  const server = Object.fromEntries(Object.entries(write.failure?.fields ?? {}).map(([k, v]) => [formKey(k), v]));
  const errors = { ...server, ...issueTexts(issues) };
  const count = Object.keys(issues).length;
  return (
    <>
      <PageHeader title={p.create} sub={p.createSub} actions={back} />
      <LeaveGuard unsaved={unsaved} />
      {candidate !== null && <CandidateNote candidate={candidate} />}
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

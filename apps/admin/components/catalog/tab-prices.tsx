'use client';
// A-03 Fiyat gözlemleri: tarihli kayıt, sonradan değiştirilmez. Yanlış girilen gözlem geri çekilir, yenisi eklenir.
import { useCallback, useState } from 'react';
import { type Column, DataTable, Drawer, FieldRow, Icons, Pill, useToast } from '@/components/ingot/shell/kit';
import { PagedList } from '@/components/ops-ui';
import { type AdminPlace, api, type PriceObservation } from '@/lib/api';
import { isIssue, istanbulDay, type Issues, observedAt, wholeNumber } from '@/lib/catalog';
import { codeOptions, codeText } from '@/lib/catalog-codes';
import { downloadCsv } from '@/lib/csv';
import { parseTl } from '@/lib/money';
import { usePages } from '@/lib/use-pages';
import { type PlaceTabProps, useCatalog, useWrite } from './hooks';
import { ItemForm } from './items-tab';
import { type Subject, useSubjects } from './tab-seasons';
import { ConfirmDialog, CsvButton, EmptyState, RoleNote, SelectField, TextField } from './ui';

export function PricesTab({ place, item, onItem, onChanged }: PlaceTabProps) {
  const { m, t, c, day, time, money, number, handle, allowed } = useCatalog();
  const p = t.prices;
  const toast = useToast();
  const { subjects, nameOf } = useSubjects(place);
  const fetcher = useCallback((cursor?: string) => api.priceObservations(place.id, cursor), [place.id]);
  const pages = usePages(fetcher, handle);
  const [removing, setRemoving] = useState<PriceObservation | null>(null);
  const write = useWrite();
  const writable = allowed('adminCreatePriceObservation') && place.status !== 'archived';
  const open = pages.rows?.find((x) => x.id === item) ?? null;
  const subject = (x: PriceObservation) => x.subjectName ?? nameOf(x.subjectType, x.subjectId);
  const validity = (x: PriceObservation) => (x.validFrom && x.validTo ? `${day(x.validFrom)} – ${day(x.validTo)}` : m.ops.none);
  const refresh = () => {
    void pages.reload(true);
    onChanged();
  };
  const columns: Column<PriceObservation>[] = [
    { key: 'subject', label: p.subject, sort: subject, render: (x) => <span className="ig-cell-main">{subject(x)}</span> },
    { key: 'amount', label: p.amount, sort: (x) => x.amountKurus, render: (x) => <span className="flex flex-col"><span>{money(x.amountKurus)}</span><span className="ig-muted text-xs">{codeText(c.basis, x.basis)}</span></span> },
    { key: 'day', label: p.dayType, sort: (x) => x.dayType, render: (x) => codeText(c.dayType, x.dayType) },
    { key: 'validity', label: p.validity, sort: (x) => x.validFrom ?? '', render: validity },
    { key: 'observed', label: c.field.observedAt ?? '', sort: (x) => x.observedAt, render: (x) => <span className="flex flex-col"><span>{day(x.observedAt)}</span><span className="ig-muted text-xs">{codeText(c.source, x.source)}</span></span> },
    { key: 'state', label: m.ops.status, render: (x) => (x.retractedAt ? <Pill>{p.retracted}</Pill> : <Pill tone="pos">{p.valid}</Pill>) },
  ];
  const add = writable && (
    <button type="button" className="ig-primary" onClick={() => onItem('yeni')}>
      <Icons.Plus size={16} />
      {p.add}
    </button>
  );
  const exportCsv = (rows: PriceObservation[]) =>
    downloadCsv('fiyat-gozlemleri.csv', [p.subject, p.amountCsv, p.basis, p.dayType, c.field.from ?? '', c.field.to ?? '', p.minNights, c.field.observedAt ?? '', t.source.label, p.observedBy, p.retractedAt], rows.map((x) => [
      subject(x), `${Math.trunc(x.amountKurus / 100)},${String(x.amountKurus % 100).padStart(2, '0')}`, codeText(c.basis, x.basis), codeText(c.dayType, x.dayType), x.validFrom ?? '', x.validTo ?? '', x.minNights ?? '', x.observedAt, codeText(c.source, x.source), x.observedByName ?? '', x.retractedAt ?? '',
    ]));

  return (
    <>
      <p className="mb-3 max-w-prose text-sm text-fu-body">{p.lead}</p>
      {!writable && place.status !== 'archived' && <div className="mb-3"><RoleNote>{t.roleNotes.price}</RoleNote></div>}
      <PagedList pages={pages}>
        {(rows) =>
          rows.length === 0 ? <EmptyState title={p.emptyTitle} text={p.emptyText} action={add} /> : (
            <DataTable<PriceObservation>
              title={p.title} rows={rows} columns={columns} pageSize={20} searchText={subject} onRowClick={(x) => onItem(x.id)}
              toolbar={<><CsvButton disabled={false} onClick={() => exportCsv(rows)} />{add}</>}
            />
          )
        }
      </PagedList>
      {item === 'yeni' && writable && (
        <Drawer title={p.add} sub={place.name} onClose={() => onItem()}>
          <PriceForm place={place} subjects={subjects} onSaved={() => { onItem(); refresh(); toast(t.saved); }} />
        </Drawer>
      )}
      {open !== null && (
        <Drawer
          title={subject(open)} sub={money(open.amountKurus)} onClose={() => onItem()} covered={removing !== null}
          footer={writable && !open.retractedAt && <button type="button" className="ig-btn ig-danger" onClick={() => { write.clear(); setRemoving(open); }}><Icons.X size={15} />{p.retract}</button>}
        >
          <div>
            <FieldRow label={p.basis} value={codeText(c.basis, open.basis)} />
            <FieldRow label={p.dayType} value={codeText(c.dayType, open.dayType)} />
            <FieldRow label={p.validity} value={validity(open)} />
            <FieldRow label={p.minNights} value={open.minNights ? number(open.minNights) : m.ops.none} />
            <FieldRow label={t.source.label} value={`${codeText(c.source, open.source)} · ${day(open.observedAt)}`} />
            <FieldRow label={p.observedBy} value={open.observedByName ?? m.ops.none} />
            <FieldRow label={p.enteredAt} value={time(open.createdAt)} />
            {open.retractedAt && <FieldRow label={p.retractedAt} value={time(open.retractedAt)} />}
          </div>
        </Drawer>
      )}
      {removing !== null && (
        <ConfirmDialog
          title={p.retract} body={<p>{p.retractBody(subject(removing), money(removing.amountKurus))}</p>} confirm={p.retract} danger busy={write.busy} failure={write.failure} onClose={() => setRemoving(null)}
          onConfirm={() => {
            void write.run(() => api.retractPriceObservation(removing.id)).then((ok) => {
              if (!ok) return;
              setRemoving(null);
              onItem();
              refresh();
              toast(p.retractDone);
            });
          }}
        />
      )}
    </>
  );
}

const SOURCES = ['phone', 'website', 'onsite', 'partner'] as const;
const KEYS = ['subjectType', 'subjectId', 'amountKurus', 'basis', 'dayType', 'validFrom', 'validTo', 'minNights', 'source', 'observedAt'];
const keyOf = (pointer: string) => pointer.slice(1);

function PriceForm({ place, subjects, onSaved }: { place: AdminPlace; subjects: Subject[]; onSaved: () => void }) {
  const { t, c, money, issueTexts } = useCatalog();
  const p = t.prices;
  const write = useWrite();
  const [issues, setIssues] = useState<Issues>({});
  const today = istanbulDay(new Date());
  const [f, setF] = useState({ subject: '', amount: '', basis: '', dayType: 'any', validFrom: today, validTo: '', minNights: '', source: '', day: today });
  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch });
  const kurus = parseTl(f.amount);

  const submit = () => {
    const found: Issues = {};
    if (f.subject === '') found.subjectId = { code: 'required' };
    if (kurus === null) found.amountKurus = f.amount.trim() === '' ? { code: 'required' } : { code: 'money' };
    else if (kurus < 1 || kurus > 100_000_000) found.amountKurus = { code: 'range', min: 1, max: 1_000_000 };
    if (f.basis === '') found.basis = { code: 'required' };
    if (f.validFrom === '') found.validFrom = { code: 'date' };
    if (f.validTo === '') found.validTo = { code: 'date' };
    if (f.validFrom !== '' && f.validTo !== '' && f.validTo < f.validFrom) found.validTo = { code: 'order' };
    const minNights = wholeNumber(f.minNights, 1, 14);
    if (isIssue(minNights)) found.minNights = minNights;
    if (f.source === '') found.source = { code: 'source' };
    const at = observedAt(f.day, new Date());
    if (isIssue(at)) found.observedAt = at;
    setIssues(found);
    if (kurus === null || isIssue(at) || isIssue(minNights) || Object.keys(found).length > 0) return;
    const [subjectType = 'place', subjectId = place.id] = f.subject.split('/') as [PriceObservation['subjectType'], string];
    void write
      .run(() =>
        api.createPriceObservation(place.id, {
          subjectType, subjectId, amountKurus: kurus, basis: f.basis as PriceObservation['basis'], dayType: f.dayType as PriceObservation['dayType'],
          validFrom: f.validFrom, validTo: f.validTo, minNights, observedAt: at, source: f.source as PriceObservation['source'],
        }),
      )
      .then((ok) => {
        if (ok) onSaved();
      });
  };
  const errors: Record<string, string> = { ...Object.fromEntries(Object.entries(write.failure?.fields ?? {}).map(([k, v]) => [keyOf(k), v])), ...issueTexts(issues) };
  return (
    <ItemForm onSubmit={submit} busy={write.busy} failure={write.failure} known={(x) => KEYS.includes(keyOf(x))}>
      <SelectField label={p.subject} required value={f.subject} onChange={(subject) => set({ subject })} options={subjects.map((x) => ({ id: `${x.type}/${x.id}`, label: x.name }))} error={errors.subjectId ?? errors.subjectType} />
      <TextField label={p.amountInput} required inputMode="decimal" maxLength={14} value={f.amount} onChange={(amount) => set({ amount })} error={errors.amountKurus} hint={kurus === null ? p.amountHint : money(kurus)} />
      <div className="grid grid-cols-2 gap-3">
        <SelectField label={p.basis} required value={f.basis} onChange={(basis) => set({ basis })} options={codeOptions(c.basis)} error={errors.basis} />
        <SelectField label={p.dayType} required empty={null} value={f.dayType} onChange={(dayType) => set({ dayType })} options={codeOptions(c.dayType)} error={errors.dayType} />
        <TextField label={p.validFrom} required type="date" value={f.validFrom} onChange={(validFrom) => set({ validFrom })} error={errors.validFrom} />
        <TextField label={p.validTo} required type="date" value={f.validTo} onChange={(validTo) => set({ validTo })} error={errors.validTo} />
        <SelectField label={t.source.kind} required value={f.source} onChange={(source) => set({ source })} options={codeOptions(c.source, SOURCES)} error={errors.source} />
        <TextField label={t.source.day} required type="date" max={today} value={f.day} onChange={(day) => set({ day })} error={errors.observedAt} />
      </div>
      <TextField label={p.minNights} inputMode="numeric" maxLength={2} value={f.minNights} onChange={(minNights) => set({ minNights })} error={errors.minNights} hint={p.minNightsHint} />
    </ItemForm>
  );
}

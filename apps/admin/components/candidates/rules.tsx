'use client';
// A-22 Kurallar (ADM-17): hangi bölgede hangi tür yer aranacağı ve ne sıklıkla. Editör ve yönetici yazar; "Şimdi çalıştır"
// sonucu hemen söyler. Kural dış ağa çıkmaz, yüklü açık veriden seçer.
import { useCallback, useState } from 'react';
import { useCatalog, useDraft, useLoad, useOptions, useReport, useWrite } from '@/components/catalog/hooks';
import { ItemForm, RecordGone } from '@/components/catalog/items-tab';
import { ConfirmDialog, CsvButton, EmptyState, FailureText, Field, Loading, RoleNote, SelectField, TextField } from '@/components/catalog/ui';
import { type Column, DataTable, Drawer, FieldRow, Icons, Pill, useToast } from '@/components/ingot/shell/kit';
import { PagedList } from '@/components/ops-ui';
import { api, type ImportRule, type ImportRun, type ImportSource } from '@/lib/api';
import { codeValue, EVERY_HOURS, LIMITS, ruleBody, ruleForm, rulePatch, RUN_TONE } from '@/lib/candidates';
import { codeOptions, codeText } from '@/lib/catalog-codes';
import { downloadCsv } from '@/lib/csv';
import { foldText } from '@/lib/fold';
import { leave } from '@/lib/leave';
import { type Pages, useOpenRecord } from '@/lib/use-pages';
import { useCodeName } from './shared';

export function Rules({ pages, sources, item, onItem, onCandidates }: { pages: Pages<ImportRule>; sources: readonly ImportSource[]; item: string | undefined; onItem: (item?: string) => void; onCandidates: (ruleId: string) => void }) {
  const { t, c, number, time, allowed } = useCatalog();
  const p = t.candidates.rules;
  const runs = t.candidates.runs;
  const toast = useToast();
  const codeName = useCodeName();
  const [removing, setRemoving] = useState<ImportRule | null>(null);
  const [dirty, setDirty] = useState(false);
  const write = useWrite(() => pages.reload(true));
  const writable = allowed('adminCreateImportRule');
  const { record: open, gone } = useOpenRecord(pages.rows, item);
  const add = writable && <button type="button" className="ig-primary" onClick={() => onItem('yeni')}><Icons.Plus size={16} />{p.add}</button>;
  const close = () => {
    write.clear();
    onItem();
  };
  const saved = (rule: ImportRule) => {
    void pages.reload(true);
    toast(t.saved);
    onItem(rule.id);
  };
  const said = (r: ImportRun): string => (r.status === 'ok' ? p.ran(number(r.added), number(r.duplicates)) : r.status === 'nochange' ? p.ranNothing : r.status === 'no_source' ? p.ranNoSource : p.ranFailed);
  const runNow = (rule: ImportRule) =>
    void write.run(async () => toast(said(await api.runImportRule(rule.id)))).then((ok) => {
      if (ok) void pages.reload(true);
    });
  const schedule = (x: ImportRule): string => p.everyText(x.everyHours);

  const columns: Column<ImportRule>[] = [
    { key: 'name', label: p.name, sort: (x) => x.name, render: (x) => <span className="flex flex-col"><span className="ig-cell-main">{x.name}</span><span className="ig-muted text-xs">{x.codes.map(codeName).join(', ')}</span></span> },
    { key: 'where', label: p.region, sort: (x) => x.regionName, render: (x) => <span className="flex flex-col"><span>{x.regionName}</span><span className="ig-muted text-xs">{codeText(c.category, x.category)}</span></span> },
    { key: 'state', label: p.state, sort: (x) => (x.active ? 0 : 1), render: (x) => <Pill tone={x.active ? 'pos' : 'neutral'}>{x.active ? p.on : p.off}</Pill> },
    { key: 'every', label: p.every, sort: (x) => x.everyHours, render: schedule },
    { key: 'waiting', label: p.waiting, sort: (x) => x.newCount, render: (x) => number(x.newCount) },
    { key: 'last', label: p.last, sort: (x) => x.lastRun?.startedAt ?? '', render: (x) => (x.lastRun === null ? <span className="ig-muted">{p.never}</span> : <span className="flex flex-col items-start gap-1"><Pill tone={RUN_TONE[x.lastRun.status]}>{runs.statuses[x.lastRun.status]}</Pill><span className="ig-muted text-xs">{time(x.lastRun.startedAt)}</span></span>) },
  ];
  const exportCsv = (rows: ImportRule[]) =>
    downloadCsv('aday-kurallari.csv', [p.name, p.region, p.category, p.codes, p.radius, p.confidence, p.contact, p.required, p.banned, p.max, p.every, p.state, p.waiting, p.total, p.last], rows.map((x) => [
      x.name, x.regionName, codeText(c.category, x.category), x.codes.join(', '), x.radiusKm ?? '', Math.round(x.minConfidence * 100), x.requireContact ? t.yes : t.no, x.requiredWords.join(', '), x.bannedWords.join(', '), x.maxPerRun, schedule(x),
      x.active ? p.on : p.off, x.newCount, x.candidateCount, x.lastRun?.startedAt ?? '',
    ]));

  return (
    <>
      <p className="mb-3 max-w-prose text-sm text-fu-body">{p.lead}</p>
      {!writable && <div className="mb-3"><RoleNote>{t.candidates.roleNotes.rules}</RoleNote></div>}
      <PagedList pages={pages}>
        {(rows) =>
          rows.length > 0 ? <DataTable<ImportRule> title={p.title} rows={rows} columns={columns} pageSize={20} searchText={(x) => `${x.name} ${x.regionName} ${x.codes.join(' ')}`} onRowClick={(x) => onItem(x.id)} toolbar={<><CsvButton disabled={false} onClick={() => exportCsv(rows)} />{add}</>} />
          : <EmptyState title={p.emptyTitle} text={writable ? p.emptyText : p.emptyReader} action={add} />
        }
      </PagedList>
      {item === 'yeni' && writable && (
        <Drawer title={p.add} onClose={() => leave(close)}>
          <RuleForm item={null} sources={sources} onSaved={saved} onConflict={() => pages.reload(true)} />
        </Drawer>
      )}
      {open !== null && (
        <Drawer
          title={writable ? p.edit : open.name} sub={writable ? open.name : open.regionName} onClose={() => leave(close)} covered={removing !== null}
          footer={
            <div className="flex flex-wrap gap-2">
              {writable && <button type="button" className="ig-btn" disabled={write.busy || dirty || gone} title={dirty ? p.runUnsaved : undefined} onClick={() => runNow(open)}><Icons.Play size={15} />{p.run}</button>}
              <button type="button" className="ig-btn" onClick={() => onCandidates(open.id)}>{p.showCandidates}<Icons.ChevronRight size={15} /></button>
              {writable && <button type="button" className="ig-btn ig-danger" disabled={write.busy || gone} onClick={() => { write.clear(); setRemoving(open); }}><Icons.Trash size={15} />{t.remove}</button>}
            </div>
          }
        >
          <RuleFacts rule={open} full={!writable} />
          {dirty && <p role="status" className="text-sm text-fu-body">{p.runUnsaved}</p>}
          <FailureText failure={write.failure} />
          {writable && <RecordGone.Provider value={gone}><RuleForm key={open.id} item={open} sources={sources} onSaved={saved} onConflict={() => pages.reload(true)} onDirty={setDirty} /></RecordGone.Provider>}
        </Drawer>
      )}
      {removing !== null && (
        <ConfirmDialog
          title={p.removeTitle} body={<p>{p.removeBody(removing.name)}</p>} confirm={t.remove} danger busy={write.busy} failure={write.failure} onClose={() => setRemoving(null)}
          onConfirm={() => {
            const current = pages.rows?.find((x) => x.id === removing.id) ?? removing;
            void write.run(() => api.deleteImportRule(current.id, current.version)).then((ok) => {
              if (!ok) return;
              setRemoving(null);
              onItem();
              void pages.reload(true);
              toast(t.removed);
            });
          }}
        />
      )}
    </>
  );
}

/** Kuralın durumu; yalnız okuyabilen kişi (`full`) bütün ayarı görür. */
function RuleFacts({ rule: x, full }: { rule: ImportRule; full: boolean }) {
  const { t, c, number, time, day } = useCatalog();
  const p = t.candidates.rules;
  const codeName = useCodeName();
  return (
    <div>
      <FieldRow label={p.waiting} value={number(x.newCount)} />
      <FieldRow label={p.total} value={number(x.candidateCount)} />
      <FieldRow label={p.last} value={x.lastRun === null ? p.never : `${t.candidates.runs.statuses[x.lastRun.status]} · ${time(x.lastRun.startedAt)}`} />
      <FieldRow label={p.next} value={x.nextRunAt === null ? p.nextOff : time(x.nextRunAt)} />
      {full && (
        <>
          <FieldRow label={p.region} value={`${x.regionName} · ${x.radiusKm === null ? p.wholeRegion : p.km(number(x.radiusKm))}`} />
          <FieldRow label={p.category} value={codeText(c.category, x.category)} />
          <FieldRow label={p.codes} value={x.codes.map(codeName).join(', ')} />
          <FieldRow label={p.confidence} value={number(Math.round(x.minConfidence * 100))} />
          <FieldRow label={p.contact} value={x.requireContact ? t.yes : t.no} />
          {x.requiredWords.length > 0 && <FieldRow label={p.required} value={x.requiredWords.join(', ')} />}
          {x.bannedWords.length > 0 && <FieldRow label={p.banned} value={x.bannedWords.join(', ')} />}
          <FieldRow label={p.max} value={number(x.maxPerRun)} />
          <FieldRow label={p.every} value={p.everyText(x.everyHours)} />
        </>
      )}
      <FieldRow label={p.updated} value={`${x.updatedByName}, ${day(x.updatedAt)}`} />
    </div>
  );
}

const KEYS = ['name', 'source', 'regionId', 'category', 'codes', 'radiusKm', 'minConfidence', 'requireContact', 'requiredWords', 'bannedWords', 'maxPerRun', 'everyHours', 'active'];
const keyOf = (pointer: string) => pointer.split('/')[1] ?? '';
const NO_GROUPS: readonly never[] = [];

function RuleForm({ item, sources, onSaved, onConflict, onDirty }: { item: ImportRule | null; sources: readonly ImportSource[]; onSaved: (rule: ImportRule) => void; onConflict: () => unknown; onDirty?: (v: boolean) => void }) {
  const { t, c } = useCatalog();
  const p = t.candidates.rules;
  const { options } = useOptions();
  const write = useWrite(onConflict);
  const draft = useDraft(ruleForm(item, sources[0]?.code ?? ''), NO_GROUPS);
  const { form: f, set } = draft;
  // Form kapanınca bildirim kalkar: başka kuralda "Şimdi çalıştır" kapalı kalmaz.
  useReport(JSON.stringify(f) !== JSON.stringify(draft.current), onDirty);
  const [checked, setChecked] = useState(false);
  const { body, issues } = ruleBody(f);
  const errors: Record<string, string> = {
    ...Object.fromEntries(Object.entries(write.failure?.fields ?? {}).map(([k, v]) => [keyOf(k), v])),
    ...(checked ? Object.fromEntries(Object.entries(issues).map(([k, v]) => [k, p.issues[v]])) : {}),
  };
  const patch = item === null || body === null ? null : rulePatch(item, body);
  const submit = () => {
    setChecked(true);
    if (body === null) return;
    if (item !== null && patch === null) {
      draft.reset(ruleForm(item, sources[0]?.code ?? ''));
      return;
    }
    let rule: ImportRule | null = null;
    void write.run(async () => { rule = item === null || patch === null ? await api.createImportRule(body) : await api.updateImportRule(item.id, patch); }).then((ok) => {
      if (!ok || rule === null) return;
      draft.reset(ruleForm(rule, sources[0]?.code ?? ''));
      onSaved(rule);
    });
  };
  const hours = [...new Set([...EVERY_HOURS, Number(f.everyHours)])].sort((a, b) => a - b);
  return (
    <ItemForm onSubmit={submit} busy={write.busy} failure={write.failure} known={(x) => KEYS.includes(keyOf(x))} draft={draft} labels={{ name: p.name, source: p.source, regionId: p.region, category: p.category, codes: p.codes, radiusKm: p.radius, minConfidence: p.confidence, requireContact: p.contact, requiredWords: p.required, bannedWords: p.banned, maxPerRun: p.max, everyHours: p.every, active: p.active }}>
      <TextField label={p.name} required maxLength={80} value={f.name} onChange={(name) => set({ name })} error={errors.name} hint={p.nameHint} />
      {sources.length > 1 && <SelectField label={p.source} required empty={null} value={f.source} onChange={(source) => set({ source, codes: [] })} options={sources.map((s) => ({ id: s.code, label: s.name }))} error={errors.source} />}
      <SelectField label={p.region} required value={f.regionId} onChange={(regionId) => set({ regionId })} options={(options?.regions ?? []).map((r) => ({ id: r.id, label: r.active ? r.name : `${r.name} (${t.inactive})` }))} error={errors.regionId} />
      <SelectField label={p.category} required value={f.category} onChange={(category) => set({ category })} options={codeOptions(c.category)} error={errors.category} hint={p.categoryHint} />
      <CodePicker source={f.source} regionId={f.regionId} value={f.codes} onChange={(codes) => set({ codes })} error={errors.codes} />
      <TextField label={p.radius} maxLength={3} inputMode="numeric" value={f.radiusKm} onChange={(radiusKm) => set({ radiusKm })} error={errors.radiusKm} hint={p.radiusHint} />
      <TextField label={p.confidence} required maxLength={3} inputMode="numeric" value={f.minConfidence} onChange={(minConfidence) => set({ minConfidence })} error={errors.minConfidence} hint={p.confidenceHint} />
      <label className="flex items-center gap-2 text-sm text-fu-body">
        <input type="checkbox" checked={f.requireContact} onChange={(e) => set({ requireContact: e.target.checked })} />
        <span>{p.contact}</span>
      </label>
      <TextField label={p.required} maxLength={420} value={f.requiredWords} onChange={(requiredWords) => set({ requiredWords })} error={errors.requiredWords} hint={p.requiredHint} />
      <TextField label={p.banned} maxLength={420} value={f.bannedWords} onChange={(bannedWords) => set({ bannedWords })} error={errors.bannedWords} hint={p.bannedHint} />
      <TextField label={p.max} required maxLength={3} inputMode="numeric" value={f.maxPerRun} onChange={(maxPerRun) => set({ maxPerRun })} error={errors.maxPerRun} hint={p.maxHint} />
      <SelectField label={p.every} required empty={null} value={f.everyHours} onChange={(everyHours) => set({ everyHours })} options={hours.map((h) => ({ id: String(h), label: p.everyText(h) }))} error={errors.everyHours} />
      <label className="flex items-center gap-2 text-sm text-fu-body">
        <input type="checkbox" checked={f.active} onChange={(e) => set({ active: e.target.checked })} />
        <span>{p.active}</span>
      </label>
    </ItemForm>
  );
}

const SHOWN = 24;

/** Bölgede gerçekten bulunan türler sayılarıyla; kaynak yüklü değilse kod elle yazılır. */
function CodePicker({ source, regionId, value, onChange, error }: { source: string; regionId: string; value: readonly string[]; onChange: (codes: string[]) => void; error?: string | undefined }) {
  const { t, number } = useCatalog();
  const p = t.candidates.rules;
  const codeName = useCodeName();
  const [text, setText] = useState('');
  const load = useCallback(() => api.importSourceCodes(source, regionId), [source, regionId]);
  const { data } = useLoad(source === '' || regionId === '' ? null : load);
  const counts = new Map((data ?? []).map((x) => [x.code, x.places]));
  const wanted = foldText(text.trim());
  const found = [...counts.keys()].filter((code) => !value.includes(code) && (wanted === '' || foldText(`${code} ${code.replace(/_/g, ' ')} ${codeName(code)}`).includes(wanted)));
  const typed = codeValue(text);
  const full = value.length >= LIMITS.codes;
  const chip = (code: string, on: boolean) => (
    <button
      key={code} type="button" aria-pressed={on} disabled={!on && full}
      className={`rounded-full border px-2.5 py-1 text-xs ${on ? 'border-fu-accent bg-fu-accent-soft text-fu-accent-text' : 'border-fu-line text-fu-body hover:bg-fu-hover'}`}
      onClick={() => onChange(on ? value.filter((x) => x !== code) : [...value, code])}
    >
      {counts.has(code) ? p.codeCount(codeName(code), number(counts.get(code) ?? 0)) : codeName(code)}
    </button>
  );
  const addTyped = () => {
    if (typed === null || value.includes(typed) || full) return;
    onChange([...value, typed]);
    setText('');
  };
  return (
    <div className="flex flex-col gap-2">
      <Field label={p.codes} required error={error} hint={regionId === '' ? p.codesPickRegion : data !== null && data.length === 0 ? p.codesNone : p.codesHint}>
        {(props) => (
          <input
            {...props} type="text" maxLength={60} placeholder={p.codesSearch} value={text} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              if (typed !== null) addTyped();
            }}
          />
        )}
      </Field>
      {(value.length > 0 || found.length > 0) && <div className="flex flex-wrap gap-1.5">{value.map((code) => chip(code, true))}{found.slice(0, SHOWN).map((code) => chip(code, false))}</div>}
      {regionId !== '' && source !== '' && data === null && <Loading />}
      {found.length > SHOWN && <p className="ig-muted text-xs">{p.codesMore(number(found.length - SHOWN))}</p>}
      {text.trim() !== '' && found.length === 0 && (typed === null ? <p className="text-xs text-fu-negative-text">{p.codesBad}</p> : !value.includes(typed) && <button type="button" className="ig-btn self-start" disabled={full} onClick={addTyped}><Icons.Plus size={15} />{p.codesAdd}: {typed}</button>)}
    </div>
  );
}

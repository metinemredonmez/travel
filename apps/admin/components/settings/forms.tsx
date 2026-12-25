'use client';
// A-10 Ayarlar (ADM-09): veri sorumlusu (G-60), arama sonucu sayısı, istek sınırları ve en eski mobil sürüm. Değer gönderilmeden okunur; sınırı
// sunucu da denetler (INP-01). Kaydederken önceki ve yeni değer yan yana görünür, gerekçe ve yeniden doğrulama istenir.
import { type ReactNode, useState } from 'react';
import { useCatalog, useDraft } from '@/components/catalog/hooks';
import { LeaveGuard } from '@/components/catalog/leave-guard';
import { Conflicts, Form, TextField } from '@/components/catalog/ui';
import { Card, FieldRow, Icons, useToast } from '@/components/ingot/shell/kit';
import { SecureDialog } from '@/components/secure-dialog';
import { api, type Setting } from '@/lib/api';
import { whole } from '@/lib/providers';
import { CONTROLLER_FIELDS, controllerForm, controllerMissing, raisesMinimum, rateForm, readController, readRates, RESULT_LIMITS, resultForm, sameValue, versionValue } from '@/lib/settings';
import { useSettingsText } from './shared';

export interface SettingProps {
  setting: Setting;
  onChanged: () => void;
  onConflict: () => void;
  onHistory: (key: string) => void;
}
const NO_GROUPS: readonly never[] = [];

/** Ortak kabuk: form, "değişiklik yok" uyarısı, onay penceresi. `value` null ise form hatalıdır ve gönderilmez. */
function SettingCard({ setting, lead, value, dirty, blocked, warning, onSaved, onChanged, onConflict, onHistory, extra, conflicts, children }: SettingProps & {
  lead: string; value: Record<string, unknown> | null; dirty: boolean; blocked: boolean; warning?: string | undefined;
  onSaved: (s: Setting) => void; extra?: ReactNode; conflicts: ReactNode; children: (checked: boolean) => ReactNode;
}) {
  const { t } = useCatalog();
  const { p, name, value: text, lastChange, reason } = useSettingsText();
  const toast = useToast();
  const [checked, setChecked] = useState(false);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(false);
  const title = p.names[setting.key];
  const ref = { kind: 'setting' as const, key: setting.key };
  const submit = () => {
    setChecked(true);
    if (value === null || blocked) return;
    if (sameValue(value, setting.value)) {
      setNote(true);
      return;
    }
    setNote(false);
    setOpen(true);
  };
  return (
    <Card title={title} sub={lastChange(setting)} action={<button type="button" className="ig-btn" aria-label={`${title}: ${p.history}`} onClick={() => onHistory(setting.key)}>{p.history}</button>}>
      <LeaveGuard unsaved={dirty} />
      <p className="mb-4 max-w-prose text-sm text-fu-body">{lead}</p>
      <Form onSubmit={submit} busy={false} failure={null} className="flex flex-col gap-4">
        {children(checked)}
        {conflicts}
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className="ig-primary" disabled={blocked}><Icons.Check size={16} />{p.review}</button>
          {extra}
          {note && !dirty && <span role="status" className="ig-muted text-sm">{p.noChange}</span>}
        </div>
      </Form>
      {open && value !== null && (
        <SecureDialog<Setting>
          title={p.saveTitle(name(setting.key))} confirm={t.save} danger={warning !== undefined} reason={reason}
          body={
            <div className="flex flex-col gap-3">
              <div>
                <FieldRow label={p.changes.from} value={<span className="block text-right">{text(ref, setting.value)}</span>} />
                <FieldRow label={p.changes.to} value={<span className="block text-right">{text(ref, value)}</span>} />
              </div>
              {warning !== undefined && <p className="text-fu-negative-text">{warning}</p>}
            </div>
          }
          work={(why) => api.updateSetting(setting.key, { value, reason: why, version: setting.version })}
          onDone={(s) => {
            setOpen(false);
            setChecked(false);
            onSaved(s);
            toast(p.saved);
            onChanged();
          }}
          onConflict={() => {
            setOpen(false);
            onConflict();
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </Card>
  );
}

const changed = (a: object, b: object) => JSON.stringify(a) !== JSON.stringify(b);

export function ResultLimits(props: SettingProps) {
  const { number } = useCatalog();
  const { p } = useSettingsText();
  const r = p.results;
  const draft = useDraft(resultForm(props.setting.value), NO_GROUPS);
  const { form: f, set } = draft;
  const anonymousMax = whole(f.anonymousMax, RESULT_LIMITS.anonymousMax.min, RESULT_LIMITS.anonymousMax.max);
  const defaultLimit = whole(f.defaultLimit, RESULT_LIMITS.defaultLimit.min, RESULT_LIMITS.defaultLimit.max);
  const field = (key: keyof typeof RESULT_LIMITS, value: number | null, checked: boolean) => {
    const { min, max } = RESULT_LIMITS[key];
    return <TextField label={r[key]} required inputMode="numeric" maxLength={2} value={f[key]} onChange={(v) => set({ [key]: v })} hint={p.rangeHint(number(min), number(max))} error={checked && value === null ? p.range(number(min), number(max)) : undefined} />;
  };
  return (
    <SettingCard
      {...props} lead={r.lead} value={anonymousMax === null || defaultLimit === null ? null : { anonymousMax, defaultLimit }} dirty={changed(f, draft.current)} blocked={draft.conflicts.length > 0}
      conflicts={<Conflicts draft={draft} labels={{ anonymousMax: r.anonymousMax, defaultLimit: r.defaultLimit }} />} onSaved={(s) => draft.reset(resultForm(s.value))}
    >
      {(checked) => (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {field('anonymousMax', anonymousMax, checked)}
          {field('defaultLimit', defaultLimit, checked)}
        </div>
      )}
    </SettingCard>
  );
}

export function Controller(props: SettingProps) {
  const { p } = useSettingsText();
  const c = p.controller;
  const draft = useDraft(controllerForm(props.setting.value), NO_GROUPS);
  const { form: f, set } = draft;
  const { value, bad } = readController(f);
  const missing = controllerMissing(props.setting.value);
  return (
    <SettingCard
      {...props} lead={c.lead} value={bad.length > 0 ? null : value} dirty={changed(f, draft.current)} blocked={draft.conflicts.length > 0} warning={c.publicWarning}
      conflicts={<Conflicts draft={draft} labels={c.fields} />} onSaved={(s) => draft.reset(controllerForm(s.value))}
    >
      {(checked) => (
        <>
          {missing.length > 0 && <p role="status" className="max-w-prose text-sm text-fu-negative-text">{c.missing(missing.map((k) => c.fields[k]).join(', '))}</p>}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {CONTROLLER_FIELDS.map((k) => (
              <TextField key={k} label={c.fields[k]} maxLength={k === 'address' ? 300 : 254} value={f[k]} onChange={(x) => set({ [k]: x })} hint={c.hints[k]} error={checked && bad.includes(k) ? c.bad[k] : undefined} />
            ))}
          </div>
        </>
      )}
    </SettingCard>
  );
}

const versionForm = (v: Setting['value']) => ({ ios: typeof v.ios === 'string' ? v.ios : '', android: typeof v.android === 'string' ? v.android : '' });

export function MinVersions(props: SettingProps) {
  const { p } = useSettingsText();
  const v = p.versions;
  const draft = useDraft(versionForm(props.setting.value), NO_GROUPS);
  const { form: f, set } = draft;
  const ios = versionValue(f.ios);
  const android = versionValue(f.android);
  const was = versionForm(props.setting.value);
  const raise = raisesMinimum(was.ios || null, ios ?? null) || raisesMinimum(was.android || null, android ?? null);
  return (
    <SettingCard
      {...props} lead={v.lead} value={ios === undefined || android === undefined ? null : { ios, android }} dirty={changed(f, draft.current)} blocked={draft.conflicts.length > 0} warning={raise ? v.raise : undefined}
      conflicts={<Conflicts draft={draft} labels={{ ios: v.ios, android: v.android }} />} onSaved={(s) => draft.reset(versionForm(s.value))}
    >
      {(checked) => (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField label={v.ios} maxLength={14} value={f.ios} onChange={(x) => set({ ios: x })} hint={v.hint} error={checked && ios === undefined ? v.bad : undefined} />
          <TextField label={v.android} maxLength={14} value={f.android} onChange={(x) => set({ android: x })} hint={v.hint} error={checked && android === undefined ? v.bad : undefined} />
        </div>
      )}
    </SettingCard>
  );
}

export function RateLimits(props: SettingProps) {
  const { number } = useCatalog();
  const { p, window } = useSettingsText();
  const r = p.rates;
  const classes = props.setting.rateLimitClasses ?? [];
  const draft = useDraft(rateForm(props.setting.value, classes), NO_GROUPS);
  const { form: f, set } = draft;
  const { value, issues } = readRates(f, classes);
  const labels = Object.fromEntries(classes.flatMap((c) => c.windows.map((w, i) => [`${c.name}.${i}`, r.inputLabel(r.classes[c.name] ?? c.name, window(w.windowSeconds))])));
  return (
    <SettingCard
      {...props} lead={r.lead} value={Object.keys(issues).length > 0 ? null : value} dirty={changed(f, draft.current)} blocked={draft.conflicts.length > 0}
      conflicts={<Conflicts draft={draft} labels={labels} />} onSaved={(s) => draft.reset(rateForm(s.value, classes))}
      extra={<button type="button" className="ig-btn" onClick={() => set(rateForm({}, classes))}>{r.reset}</button>}
    >
      {(checked) => (
        <div className="ig-table-wrap">
          <div className="ig-table-scroll">
            <table className="ig-table">
              <thead><tr><th>{r.group}</th><th>{r.window}</th><th>{r.limit}</th><th>{r.usual}</th><th>{r.allowed}</th></tr></thead>
              <tbody>
                {classes.flatMap((c) => c.windows.map((w, i) => {
                  const key = `${c.name}.${i}`;
                  const issue = checked ? issues[key] : undefined;
                  return (
                    <tr key={key}>
                      <td>{i === 0 && <span className="ig-cell-main">{r.classes[c.name] ?? c.name}</span>}</td>
                      <td>{window(w.windowSeconds)}</td>
                      <td>
                        <input
                          className="ig-field max-w-28" inputMode="numeric" maxLength={6} autoComplete="off" value={f[key] ?? ''} aria-label={labels[key]}
                          {...(issue === undefined ? {} : { 'aria-invalid': true, 'aria-describedby': `sinir-${key}` })} onChange={(e) => set({ [key]: e.target.value })}
                        />
                        {issue !== undefined && <span id={`sinir-${key}`} className="mt-1 block max-w-64 whitespace-normal text-xs text-fu-negative-text">{issue.code === 'order' ? r.order : p.range(number(issue.min), number(issue.max))}</span>}
                      </td>
                      <td>{number(w.defaultLimit)}</td>
                      <td className="ig-muted">{p.rangeHint(number(w.minLimit), number(w.maxLimit))}</td>
                    </tr>
                  );
                }))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </SettingCard>
  );
}

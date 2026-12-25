'use client';
// A-15 Bütçe (ADM-11; AI-03, RES-01): bugünün ve ayın harcaması sınırın yanında, altında sınırlar. Değer gönderilmeden okunur;
// sunucu da denetler. Kaydederken yalnız değişen sınırlar yazılır, gerekçe ve yeniden doğrulama istenir (BUS-02).
import { useCallback, useState } from 'react';
import { useCatalog, useDraft, useLoad } from '@/components/catalog/hooks';
import { LeaveGuard } from '@/components/catalog/leave-guard';
import { Conflicts, Form, LoadError, Loading, TextField } from '@/components/catalog/ui';
import { Card, FieldRow, Icons, Pill, useToast } from '@/components/ingot/shell/kit';
import { SecureDialog } from '@/components/secure-dialog';
import { BUDGET_FIELDS, BUDGET_MAX, budgetChanges, type BudgetField, budgetForm, type BudgetIssue, isMoney, limitOf, meter, meterText, raisesSpend, readBudget } from '@/lib/ai';
import { type AiBudget, api } from '@/lib/api';
import Link from 'next/link';
import { useAiText } from './shared';

const NO_GROUPS: readonly never[] = [];
const CALLS = ['parse', 'narrate', 'summary', 'costMicros'] as const;

export function Budget() {
  const { t } = useCatalog();
  const load = useCallback(() => api.aiBudget(), []);
  const { data, error, reload, set } = useLoad(load);
  const [conflict, setConflict] = useState(false);
  if (data === null) return error !== null ? <LoadError error={error} onRetry={() => void reload()} /> : <Loading />;
  return (
    <div className="flex flex-col gap-4">
      <Meters budget={data} />
      {conflict && <p role="alert" className="max-w-prose text-sm text-fu-negative-text">{t.settings.conflict}</p>}
      <Limits
        budget={data}
        onSaved={(b) => {
          setConflict(false);
          set(b);
        }}
        onConflict={() => {
          setConflict(true);
          void reload(true);
        }}
      />
    </div>
  );
}

function Meters({ budget: b }: { budget: AiBudget }) {
  const { number } = useCatalog();
  const { p, usd } = useAiText();
  const t = p.budget;
  const all = [
    { key: 'today', title: t.todayTitle, limit: b.limits.globalDayMicros, spent: b.today.costMicros, reserved: b.today.reservedMicros },
    { key: 'anonymous', title: t.anonymousTitle, limit: b.limits.anonymousPoolMicros, spent: b.today.anonymousCostMicros, reserved: b.today.anonymousReservedMicros },
    { key: 'month', title: t.monthTitle, limit: b.limits.globalMonthMicros, spent: b.month.costMicros, reserved: b.month.reservedMicros },
  ];
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
      {all.map((x) => {
        const s = meter(x.limit, x.spent, x.reserved);
        const state = s.tone === 'off' ? t.off : s.tone === 'neg' ? t.full : s.tone === 'warn' ? t.near : null;
        return (
          <Card key={x.key} title={x.title} action={<Pill tone={s.tone === 'off' ? 'neutral' : s.tone}>{t.percent(number(s.percent))}</Pill>}>
            <p className="mb-3 text-xl tracking-tight text-fu-ink">{t.of(usd(x.spent), usd(x.limit))}</p>
            <div className="tr-meter" data-tone={s.tone} role="meter" aria-label={x.title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, s.percent)} aria-valuetext={meterText(t, usd, x.limit, x.spent, x.reserved)}>
              {s.percent > 0 && <span style={{ width: `${Math.min(100, s.percent)}%` }} />}
            </div>
            {x.reserved > 0 && <p className="ig-muted mt-2 text-xs">{t.reserved(usd(x.reserved))}</p>}
            {state !== null && <p className={`mt-2 text-sm ${s.tone === 'neg' ? 'text-fu-negative-text' : 'text-fu-body'}`}>{state}</p>}
          </Card>
        );
      })}
    </div>
  );
}

function Limits({ budget, onSaved, onConflict }: { budget: AiBudget; onSaved: (b: AiBudget) => void; onConflict: () => void }) {
  const { t: c, lang, number, time } = useCatalog();
  const { p, usd, reason } = useAiText();
  const t = p.budget;
  const s = c.settings;
  const toast = useToast();
  const draft = useDraft(budgetForm(budget.limits, lang), NO_GROUPS);
  const { form: f, set } = draft;
  const [checked, setChecked] = useState(false);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(false);
  const { limits, issues } = readBudget(f);
  const changes = budgetChanges(budget.limits, limits);
  // Okunamayan kayıt sıfır görünür; aynı sıfırlar da kaydedilebilmeli ki kayıt düzelsin.
  const nothing = changes.length === 0 && budget.readable;
  const dirty = JSON.stringify(f) !== JSON.stringify(draft.current);
  const shown = (field: BudgetField, n: number) => (isMoney(field) ? usd(n, true) : `${number(n)} ${t.times}`);
  const name = (field: BudgetField): string => {
    const [head, tail] = field.split('.') as [string, string | undefined];
    const fields = t.fields as Record<string, string>;
    return tail === undefined ? (fields[head] ?? field) : `${t.groups[head as 'user' | 'guest']}, ${fields[tail] ?? tail}`;
  };
  const issue = (x: BudgetIssue): string => (x.code === 'calls' ? t.issues.calls(number(x.max)) : x.code === 'money' ? t.issues.money(usd(x.max)) : t.issues[x.code]);
  const field = (id: BudgetField) => {
    const [head, tail] = id.split('.') as [string, string | undefined];
    const problem = issues[id];
    return (
      <TextField
        key={id} label={(t.fields as Record<string, string>)[tail ?? head] ?? id} required inputMode={isMoney(id) ? 'decimal' : 'numeric'} maxLength={14} value={f[id]} onChange={(v) => set({ [id]: v })}
        hint={isMoney(id) ? t.moneyHint(usd(tail !== undefined ? BUDGET_MAX.actor : id === 'globalMonthMicros' ? BUDGET_MAX.month : BUDGET_MAX.day)) : t.callsHint(number(BUDGET_MAX.calls))}
        error={checked && problem !== undefined ? issue(problem) : undefined}
      />
    );
  };
  const group = (id: 'total' | 'user' | 'guest', fields: readonly BudgetField[]) => (
    <fieldset className="border-t border-fu-line pt-4">
      <legend className="sr-only">{t.groups[id]}</legend>
      <p aria-hidden className="text-sm text-fu-ink">{t.groups[id]}</p>
      <p className="ig-muted mb-3 text-xs">{t.groupHelp[id]}</p>
      <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${fields.length > 3 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>{fields.map(field)}</div>
    </fieldset>
  );
  const submit = () => {
    setChecked(true);
    setNote(false);
    if (Object.keys(issues).length > 0 || draft.conflicts.length > 0) return;
    if (nothing) setNote(true);
    else setOpen(true);
  };
  return (
    <Card
      title={t.title} sub={budget.updatedBy === null ? s.initial : s.lastChange(budget.updatedByName ?? '—', time(budget.updatedAt))}
      action={<Link href="/ayarlar#gecmis/ai.budget" className="ig-btn" aria-label={`${t.title}: ${s.history}`}>{s.history}</Link>}
    >
      <LeaveGuard unsaved={dirty} />
      <p className="mb-4 max-w-prose text-sm text-fu-body">{t.lead}</p>
      {!budget.readable && <p role="alert" className="mb-4 max-w-prose text-sm text-fu-negative-text">{t.unreadable}</p>}
      <Form onSubmit={submit} busy={false} failure={null} className="flex flex-col gap-5">
        {group('total', ['globalDayMicros', 'globalMonthMicros', 'anonymousPoolMicros'])}
        {group('user', CALLS.map((k) => `user.${k}` as BudgetField))}
        {group('guest', CALLS.map((k) => `guest.${k}` as BudgetField))}
        <Conflicts draft={draft} labels={Object.fromEntries(BUDGET_FIELDS.map((id) => [id, name(id)]))} />
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className="ig-primary" disabled={draft.conflicts.length > 0}><Icons.Check size={16} />{t.review}</button>
          <button type="button" className="ig-btn" onClick={() => set(budgetForm(budget.defaults, lang))}>{t.useDefaults}</button>
          {note && !dirty && <span role="status" className="ig-muted text-sm">{s.noChange}</span>}
        </div>
      </Form>
      {open && (
        <SecureDialog<AiBudget>
          title={t.saveTitle} confirm={c.save} danger={raisesSpend(budget.limits, limits)} reason={reason}
          body={
            <div className="flex flex-col gap-3">
              <div>{changes.map((x) => <FieldRow key={x.field} label={name(x.field)} value={<span className="block text-right">{shown(x.field, x.from)} → {shown(x.field, x.to)}</span>} />)}</div>
              {raisesSpend(budget.limits, limits) && <p className="text-fu-negative-text">{t.raise}</p>}
            </div>
          }
          work={(why) => api.updateAiBudget({ limits, reason: why, version: budget.version })}
          onDone={(b) => {
            setOpen(false);
            setChecked(false);
            draft.reset(budgetForm(b.limits, lang));
            toast(t.saved);
            onSaved(b);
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

/** A-10 geçmişinde bütçenin tek satırlık hâli. */
export function useBudgetSummary(): (raw: unknown) => string | null {
  const { number } = useCatalog();
  const { p, usd } = useAiText();
  const t = p.budget;
  return (raw) => {
    const x = raw as AiBudget['limits'];
    try {
      const actor = (a: 'user' | 'guest') => t.actorSummary(number(limitOf(x, `${a}.parse`)), number(limitOf(x, `${a}.narrate`)), number(limitOf(x, `${a}.summary`)), usd(limitOf(x, `${a}.costMicros`)));
      if (!BUDGET_FIELDS.every((f) => Number.isInteger(limitOf(x, f)))) return null;
      return t.summary(usd(x.globalDayMicros), usd(x.globalMonthMicros), usd(x.anonymousPoolMicros), actor('user'), actor('guest'));
    } catch {
      return null;
    }
  };
}

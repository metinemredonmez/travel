'use client';
// Katalog ekranlarının ortak parçaları: alan, kaynak girişi, etiket seçimi, onay penceresi, boş durum ve rozetler.
import { type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Card, Icons, Modal, Pill, type Tone } from '@/components/ingot/shell/kit';
import { ApiError, type AdminPlace, type CatalogOptions, type FieldSource } from '@/lib/api';
import { type FormGroup, istanbulDay, type SourceDraft, type SourcedField, sourceKinds, valueLines } from '@/lib/catalog';
import { codeText } from '@/lib/catalog-codes';
import { type Draft, optionText, useCatalog, type WriteFailure } from './hooks';

/** Alanın girişine verilecek erişilebilirlik özellikleri. */
export interface ControlProps {
  id: string;
  className: string;
  'aria-invalid'?: true;
  'aria-describedby'?: string;
}

/** Yazma sürerken bütün girişler kapalı: yanıt formu yenilediğinde arada yazılan kaybolmasın (D7-03). */
export function Locked({ busy, className, children }: { busy: boolean; className?: string; children: ReactNode }) {
  return <fieldset disabled={busy} className={`m-0 min-w-0 border-0 p-0 ${className ?? ''}`}>{children}</fieldset>;
}

/** Tarayıcı doğrulaması yerine kendi hatalarımız; hatalı gönderimde imleç ilk hatalı alana gider (uzun formda görünmüyordu). */
export function Form({ id, onSubmit, busy, failure, className, children }: { /** Gönder düğmesi formun dışındaysa (pencerenin altı) `form` özelliğiyle bağlanır. */ id?: string; onSubmit: () => void; busy: boolean; failure: WriteFailure | null; className?: string; children: ReactNode }) {
  const form = useRef<HTMLFormElement>(null);
  const last = useRef<HTMLElement | null>(null);
  const toInvalid = useCallback(() => {
    requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
  }, []);
  // Kapanan giriş imleci bırakır; yazma bitince imleç yerine döner.
  useLayoutEffect(() => {
    if (busy) return;
    const back = last.current;
    last.current = null;
    if (back?.isConnected && (document.activeElement === null || document.activeElement === document.body)) back.focus({ preventScroll: true });
  }, [busy]);
  useEffect(() => {
    if (failure !== null) toInvalid();
  }, [failure, toInvalid]);
  return (
    <form
      id={id} ref={form} noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const active = document.activeElement;
        last.current = active instanceof HTMLElement && e.currentTarget.contains(active) ? active : null;
        onSubmit();
        toInvalid();
      }}
    >
      <Locked busy={busy} {...(className === undefined ? {} : { className })}>{children}</Locked>
    </form>
  );
}

/** Etiket, giriş, açıklama ve hata. `anchor`: yayın eksiği bağlantısının odaklayacağı alan. */
export function Field({ label, error, hint, required = false, anchor, children }: { label: string; error?: string | undefined; hint?: ReactNode; required?: boolean; anchor?: string; children: (p: ControlProps) => ReactNode }) {
  const { t } = useCatalog();
  const own = useId();
  const id = anchor === undefined ? own : `alan-${anchor}`;
  const describedBy = [hint === undefined ? '' : `${id}-ipucu`, error === undefined ? '' : `${id}-hata`].filter(Boolean).join(' ');
  return (
    <div className="flex flex-col gap-1.5">
      <label className="ig-label" htmlFor={id}>
        <span>
          {label}
          {required && <span className="ig-muted"> ({t.required})</span>}
        </span>
      </label>
      {children({ id, className: 'ig-field', ...(error === undefined ? {} : { 'aria-invalid': true as const }), ...(describedBy === '' ? {} : { 'aria-describedby': describedBy }) })}
      {hint !== undefined && <span id={`${id}-ipucu`} className="ig-muted text-xs">{hint}</span>}
      {error !== undefined && <span id={`${id}-hata`} className="text-xs text-fu-negative-text">{error}</span>}
    </div>
  );
}

export function TextField({ label, value, onChange, error, hint, required, anchor, maxLength, inputMode, placeholder, type = 'text', max, min }: {
  label: string; value: string; onChange: (v: string) => void; error?: string | undefined; hint?: ReactNode; required?: boolean; anchor?: string;
  maxLength?: number; inputMode?: 'decimal' | 'numeric' | 'tel' | 'email' | 'url'; placeholder?: string; type?: 'text' | 'date' | 'datetime-local'; max?: string; min?: string;
}) {
  return (
    <Field label={label} error={error} hint={hint} required={required ?? false} {...(anchor === undefined ? {} : { anchor })}>
      {(p) => <input {...p} type={type} value={value} maxLength={maxLength} inputMode={inputMode} placeholder={placeholder} max={max} min={min} autoComplete="off" onChange={(e) => onChange(e.target.value)} />}
    </Field>
  );
}

export function TextArea({ label, value, onChange, error, hint, required, anchor, maxLength }: { label: string; value: string; onChange: (v: string) => void; error?: string | undefined; hint?: ReactNode; required?: boolean; anchor?: string; maxLength: number }) {
  return (
    <Field label={label} error={error} hint={hint} required={required ?? false} {...(anchor === undefined ? {} : { anchor })}>
      {(p) => <textarea {...p} className="ig-field py-2" value={value} maxLength={maxLength} onChange={(e) => onChange(e.target.value)} />}
    </Field>
  );
}

export function SelectField({ label, value, onChange, options, error, hint, required, anchor, empty, disabled }: {
  label: string; value: string; onChange: (v: string) => void; options: readonly { id: string; label: string }[]; error?: string | undefined; hint?: ReactNode; required?: boolean; anchor?: string;
  /** Boş seçeneğin metni; `null` ise boş seçenek yok. */
  empty?: string | null; disabled?: boolean;
}) {
  const { t } = useCatalog();
  return (
    <Field label={label} error={error} hint={hint} required={required ?? false} {...(anchor === undefined ? {} : { anchor })}>
      {(p) => (
        <select {...p} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
          {empty !== null && <option value="">{empty ?? t.choose}</option>}
          {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      )}
    </Field>
  );
}

/** Kaynak, gözlem günü ve not (ADM-01 AC2). `compact`: çekmecede alt alta. */
export function SourceInputsRow({ value, onChange, field, error, compact = false }: { value: SourceDraft; onChange: (v: SourceDraft) => void; field: SourcedField | 'unit' | 'experience' | null; error?: string | undefined; compact?: boolean }) {
  const { t, c } = useCatalog();
  const today = istanbulDay(new Date());
  return (
    <div className={compact ? 'grid grid-cols-1 gap-3' : 'grid grid-cols-1 gap-3 sm:grid-cols-3'}>
      <SelectField label={t.source.kind} value={value.source} onChange={(source) => onChange({ ...value, source, day: value.day === '' ? today : value.day })} options={sourceKinds(field).map((id) => ({ id, label: codeText(c.source, id) }))} error={error} />
      <TextField label={t.source.day} type="date" max={today} value={value.day} onChange={(day) => onChange({ ...value, day })} />
      <TextField label={t.source.note} value={value.note} maxLength={280} onChange={(note) => onChange({ ...value, note })} />
    </div>
  );
}

export function SourceText({ source }: { source: FieldSource | null | undefined }) {
  const { t, c, day } = useCatalog();
  if (!source) return <>{t.source.none}</>;
  return <>{codeText(c.source, source.source)} · {day(source.observedAt)}{source.note ? ` · ${source.note}` : ''}</>;
}

/** Etiketler sabit sözlükten seçilir; serbest etiket yok. */
export function TagPicker({ value, onChange, options, disabled }: { value: readonly string[]; onChange: (v: string[]) => void; options: CatalogOptions | null; disabled?: boolean }) {
  const { c } = useCatalog();
  const codes = options === null ? Object.keys(c.tag) : options.tags.map((x) => x.code);
  return (
    <div className="flex flex-wrap gap-1.5">
      {codes.map((code) => {
        const on = value.includes(code);
        return (
          <button
            key={code} type="button" disabled={disabled} aria-pressed={on}
            className={`rounded-full border px-2.5 py-1 text-xs ${on ? 'border-fu-accent bg-fu-accent-soft text-fu-accent-text' : 'border-fu-line text-fu-body hover:bg-fu-hover'}`}
            onClick={() => onChange(on ? value.filter((x) => x !== code) : [...value, code])}
          >
            {optionText(c.tag, options?.tags, code)}
          </button>
        );
      })}
    </div>
  );
}

/** Hata özeti: genel metin ve formda karşılığı olmayan alan hataları (hiçbir hata kaybolmaz). */
export function FailureText({ failure, known = () => false }: { failure: WriteFailure | null; known?: (pointer: string) => boolean }) {
  const box = useRef<HTMLDivElement>(null);
  // Uzun pencerede ve formda hata görünür alanın dışında kalmasın.
  useEffect(() => {
    if (failure !== null) box.current?.scrollIntoView({ block: 'nearest' });
  }, [failure]);
  if (failure === null) return null;
  const loose = Object.entries(failure.fields).filter(([p]) => !known(p));
  return (
    <div ref={box} role="alert" className="text-sm text-fu-negative-text">
      <p>{failure.text}</p>
      {loose.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs">{loose.map(([p, text]) => <li key={p}>{text}</li>)}</ul>}
    </div>
  );
}

/**
 * Başkasının da değiştirdiği alanlar: iki değer yan yana yazılır, hangisinin kalacağını kişi seçer (D7-01).
 * `show`: grubun değerini yazan özel metin; `undefined` dönerse ortak biçim kullanılır.
 */
export function Conflicts<T extends object>({ draft, labels = {}, show, onTake }: { draft: Draft<T>; labels?: Record<string, string>; show?: (g: FormGroup<T>, form: T) => string | undefined; onTake?: (id: string) => void }) {
  const { t, c, values } = useCatalog();
  if (draft.conflicts.length === 0) return null;
  const label = (key: string) => labels[key] ?? codeText(c.field, key);
  const one = (key: string, v: unknown): string => {
    if (key === 'day' && typeof v === 'string' && v !== '') return values.day(v);
    if (typeof v === 'object' && v !== null && 'day' in v) {
      const s = v as SourceDraft;
      return s.source === '' ? '' : valueLines(values, 'source', { source: s.source, note: s.note, ...(s.day === '' ? {} : { observedAt: s.day }) }).join(' · ');
    }
    return valueLines(values, key, v).join(', ');
  };
  const text = (g: FormGroup<T>, form: T): string =>
    show?.(g, form) ?? (g.keys.length === 1 ? g.keys.map((k) => one(k, form[k])) : g.keys.map((k) => `${label(k)}: ${one(k, form[k]) || t.conflict.empty}`)).filter((x) => x !== '').join(' · ');
  return (
    <section role="alert" aria-label={t.conflict.title} className="flex flex-col gap-3 rounded-fu-md border border-fu-line-strong p-3 text-sm text-fu-body">
      <p>{t.conflict.lead}</p>
      {draft.conflicts.map((g) => (
        <div key={g.id} className="flex flex-col gap-2 border-t border-fu-line pt-3">
          <span className="text-fu-ink">{label(g.id)}</span>
          <span className="break-words">{t.conflict.mine}: {text(g, draft.form) || t.conflict.empty}</span>
          <span className="break-words">{t.conflict.theirs}: {text(g, draft.current) || t.conflict.empty}</span>
          <span className="flex flex-wrap gap-2">
            <button type="button" className="ig-btn" aria-label={`${label(g.id)}: ${t.conflict.keepMine}`} onClick={() => draft.choose(g.id, 'mine')}>{t.conflict.keepMine}</button>
            <button type="button" className="ig-btn" aria-label={`${label(g.id)}: ${t.conflict.takeTheirs}`} onClick={() => { draft.choose(g.id, 'theirs'); onTake?.(g.id); }}>{t.conflict.takeTheirs}</button>
          </span>
        </div>
      ))}
    </section>
  );
}

export interface ReasonInput {
  label: string;
  hint?: string;
  required: boolean;
  /** Sunucunun istediği en az uzunluk; yazılmadan düğme açılmaz. */
  min?: number;
  max: number;
}

/** Onay penceresi: ne olacağı açık bir cümleyle yazılır; gerekçe isteniyorsa yazılmadan düğme açılmaz. */
export function ConfirmDialog({ title, body, confirm, danger = false, reason, busy, failure, disabled = false, onConfirm, onClose, children }: {
  title: string; body: ReactNode; confirm: string; danger?: boolean; reason?: ReasonInput; busy: boolean; failure: WriteFailure | null; disabled?: boolean;
  onConfirm: (reason: string) => void; onClose: () => void; children?: ReactNode;
}) {
  const { t } = useCatalog();
  const [text, setText] = useState('');
  const length = text.trim().length;
  const missing = reason?.required === true && length < (reason.min ?? 1);
  const close = () => {
    if (!busy) onClose();
  };
  return (
    <Modal
      title={title} onClose={close}
      footer={
        <>
          <button type="button" className="ig-btn" disabled={busy} onClick={close}>{t.cancel}</button>
          <button type="button" className={danger ? 'ig-btn ig-danger' : 'ig-primary'} disabled={busy || missing || disabled} onClick={() => onConfirm(text.trim())}>{confirm}</button>
        </>
      }
    >
      <div className="text-sm text-fu-body">{body}</div>
      {(children !== undefined || reason !== undefined) && (
        <Locked busy={busy} className="flex flex-col gap-3.5">
          {children}
          {reason && <TextArea label={reason.label} required={reason.required} hint={`${reason.hint === undefined ? '' : `${reason.hint} `}(${length}/${reason.max})`} maxLength={reason.max} value={text} onChange={setText} />}
        </Locked>
      )}
      <FailureText failure={failure} />
    </Modal>
  );
}

/** Boş durum: ne eksik ve ilk adım ne. */
export function EmptyState({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return (
    <Card title={title}>
      <p className="max-w-prose text-sm text-fu-body">{text}</p>
      {action && <div className="mt-4 flex flex-wrap gap-2">{action}</div>}
    </Card>
  );
}

/** Kayıt okunamadı: 404 ve 403 ayrı yazılır, ötekinde yeniden deneme. */
export function LoadError({ error, onRetry, action }: { error: unknown; onRetry: () => void; action?: ReactNode }) {
  const { m, t } = useCatalog();
  const status = error instanceof ApiError ? error.status : 0;
  return (
    <Card>
      <p role="alert" className="mb-3 text-sm text-fu-negative-text">{status === 404 || status === 422 || status === 400 ? t.errors.notFound : status === 403 ? t.errors.forbidden : status === 429 ? t.errors.tooMany : m.common.error}</p>
      <div className="flex flex-wrap gap-2">
        {status !== 404 && status !== 403 && <button type="button" className="ig-btn" onClick={onRetry}>{m.common.retry}</button>}
        {action}
      </div>
    </Card>
  );
}

export function Loading() {
  const { m } = useCatalog();
  return <p className="ig-muted text-sm" role="status">{m.common.loading}</p>;
}

/** Rolü yazmaya yetmeyen kişiye tek satır; ölü düğme gösterilmez. */
export function RoleNote({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-center gap-2 text-sm text-fu-muted">
      <Icons.Lock size={15} />
      <span>{children}</span>
    </p>
  );
}

export function CsvButton({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  const { m } = useCatalog();
  return (
    <button type="button" className="ig-btn" disabled={disabled} onClick={onClick}>
      <Icons.Download size={16} />
      {m.ops.exportCsv}
    </button>
  );
}

const STATUS_TONE: Record<AdminPlace['status'], Tone> = { draft: 'neutral', in_review: 'warn', published: 'pos', suspended: 'neg', archived: 'neutral' };
export function StatusPill({ status }: { status: AdminPlace['status'] }) {
  const { c } = useCatalog();
  return <Pill tone={STATUS_TONE[status]}>{codeText(c.placeStatus, status)}</Pill>;
}

const LICENSE_TONE: Record<string, Tone> = { missing: 'neg', unverified: 'warn', verified: 'pos', due_soon: 'warn', expired: 'neg', invalid: 'neg' };
export function LicensePill({ status }: { status: string }) {
  const { c } = useCatalog();
  return <Pill tone={LICENSE_TONE[status] ?? 'neutral'}>{codeText(c.license, status)}</Pill>;
}

const FRESH_TONE: Record<string, Tone> = { fresh: 'pos', due_soon: 'warn', overdue: 'neg' };
/** Güncelliği hesaplanmamış kayıtta (alan boş) rozet çizilmez. */
export function FreshnessPill({ freshness }: { freshness: string | undefined }) {
  const { c } = useCatalog();
  if (freshness === undefined) return null;
  return <Pill tone={FRESH_TONE[freshness] ?? 'neutral'}>{codeText(c.freshness, freshness)}</Pill>;
}

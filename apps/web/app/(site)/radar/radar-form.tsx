'use client';
// Weekend Radar formu (U-02): cümle (AI-01) isteğe bağlı kısayoldur; form her zaman elle doldurulabilir. AI yalnız
// formu doldurur, planı motor çıkarır (docs/42). Kurallar lib/radar.ts'te, son söz sunucuda.
import type { Schemas, Tag } from '@travel/contract';
import { useRouter } from 'next/navigation';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../../lib/api';
import { loginHref } from '../../../lib/next-path';
import { problemText } from '../../../lib/problems';
import {
  addDays, applyDraft, buildQuery, DRIVE, EMPTY_FORM, type FormError, hours, localDay, longWeekendLabel, type LongWeekend, MAX_CHILDREN,
  MAX_DAYS_AHEAD, MAX_NIGHTS, MAX_PEOPLE, MAX_PETS, MAX_TAGS, PET_SIZE_LABELS, type RadarForm as Form, SENTENCE_KEY, STAY_TYPE_LABELS,
  type StayType, type TagCode,
} from '../../../lib/radar';
import { useSession } from '../../site/me';
import { OriginField } from './origin-field';
import { runSearch, sentQuery } from './run-search';

const GROUPS: Record<Tag['group'], string> = {
  nature: 'Doğa', atmosphere: 'Ortam', accommodation: 'Konaklamada', camping: 'Kamp', activity: 'Aktivite', access: 'Erişim',
};
const UNPARSED: Record<Schemas['ParseResult']['unparsed'][number]['reason'], string> = {
  not_filterable: 'filtreye çevrilemedi',
  unsupported_filter: 'böyle bir filtremiz yok',
  non_pilot_destination: 'bu bölgede henüz tesis yok',
  out_of_scope: 'hafta sonu planının dışında',
  sensitive_omitted: 'gizlilik nedeniyle işlenmedi',
};

interface Props {
  regions: { id: string; name: string }[];
  tags: { code: TagCode; label: string; group: Tag['group'] }[];
  weekends: LongWeekend[];
  config: Schemas['ClientConfig'];
  start: { when: string; tag: string; region: string; edit: string };
}

function firstForm({ regions, tags, weekends, start }: Props): Form {
  const form: Form = { ...EMPTY_FORM };
  if (start.when === 'gelecek') form.when = { kind: 'next_weekend' };
  const long = weekends.find((w) => w.startsOn === start.when);
  if (long) form.when = longWindow(long);
  const tag = tags.find((t) => t.code === start.tag);
  if (tag) form.tags = [{ tag: tag.code, required: false }];
  if (regions.some((r) => r.id === start.region)) form.regionIds = [start.region];
  return form;
}
const longWindow = (w: LongWeekend): Form['when'] => ({ kind: 'window', start: w.searchWindow.start, end: w.searchWindow.end, label: longWeekendLabel(w) });

function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <div className="st-field" role="group" aria-label={label}>
      <span className="st-label">{label}</span>
      <span className="st-step">
        <button type="button" aria-label={`${label}: azalt`} disabled={value <= min} onClick={() => onChange(value - 1)}>−</button>
        <output>{value}</output>
        <button type="button" aria-label={`${label}: artır`} disabled={value >= max} onClick={() => onChange(value + 1)}>+</button>
      </span>
    </div>
  );
}

function Choice<T extends string>({ name, value, options, onChange }: { name: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  return (
    <div className="st-chips">
      {options.map(([v, label]) => (
        <label key={v} className="st-chip"><input type="radio" name={name} checked={value === v} onChange={() => onChange(v)} />{label}</label>
      ))}
    </div>
  );
}

export function RadarForm(props: Props) {
  const { regions, tags, weekends, config, start } = props;
  const router = useRouter();
  const { me } = useSession();
  const [form, setForm] = useState<Form>(() => firstForm(props));
  const [error, setError] = useState<FormError | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentence, setSentence] = useState('');
  const [reading, setReading] = useState(false);
  const [parsed, setParsed] = useState<Schemas['ParseResult'] | null>(null);
  const [sentenceNote, setSentenceNote] = useState<string | null>(null);
  const [freeText, setFreeText] = useState(config.search.freeText);
  const alert = useRef<HTMLParagraphElement>(null);
  const set = (part: Partial<Form>) => setForm((f) => ({ ...f, ...part }));

  const interpret = useCallback(async (text: string) => {
    if (text.trim() === '') return;
    setReading(true);
    setSentenceNote(null);
    const r = await api.parse(text.trim());
    setReading(false);
    if (r.ok) {
      setParsed(r.data);
      setForm((f) => applyDraft(f, r.data.query, r.data.chips.find((c) => c.pointer.startsWith('/origin'))?.label ?? null));
      return;
    }
    // AI kapalı ya da bütçesi bitti: form aynen çalışır (AI-03).
    if (r.problem.code === 'ai-unavailable' && r.problem.reason === 'disabled') setFreeText(false);
    setSentenceNote(r.problem.code === 'ai-unavailable' ? 'Cümleyi şu an yorumlayamıyoruz. Aşağıdaki formu doldurabilirsin.' : problemText(r.problem, r.retryAfter));
  }, []);

  // Ana sayfadan gelen cümle bir kez okunur; "aramayı düzenle" gönderilen sorguyu geri doldurur.
  useEffect(() => {
    let text: string | null = null;
    try {
      text = sessionStorage.getItem(SENTENCE_KEY);
      sessionStorage.removeItem(SENTENCE_KEY);
    } catch {
      // Depolama kapalı.
    }
    if (text) {
      setSentence(text);
      if (config.search.freeText) void interpret(text);
    }
    if (start.edit === '') return;
    const sent = sentQuery(start.edit);
    if (sent) return setForm((f) => applyDraft(f, sent.query, sent.originLabel));
    void api.getSearch(start.edit).then((r) => { if (r.ok) setForm((f) => applyDraft(f, r.data.query, null)); });
  }, [start.edit, interpret, config.search.freeText]);

  const fail = (e: FormError) => {
    setError(e);
    const field = document.getElementById(`alan-${e.field}`);
    if (field) {
      field.scrollIntoView({ block: 'center' });
      (field.querySelector('input') ?? field).focus();
    } else requestAnimationFrame(() => alert.current?.focus());
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const built = buildQuery(form, Date.now());
    if (!built.ok) return fail(built.error);
    setBusy(true);
    const r = await runSearch(built.query, form.origin?.label ?? '');
    if (r.ok) return router.push(r.data);
    setBusy(false);
    fail({ field: 'form', message: problemText(r.problem, r.retryAfter) });
  }

  if (!config.search.guests && me.status === 'guest') {
    return (
      <section className="st-card st-narrow">
        <h2>Aramak için giriş yap</h2>
        <p>Şu an yalnız üyeler plan arayabiliyor.{config.signIn.inviteRequired ? ' Yeni hesap davetle açılıyor.' : ''}</p>
        <p className="st-row">
          <a className="st-btn" href={loginHref('/radar')}>Giriş yap</a>
          {config.signIn.inviteRequired ? <a className="st-btn st-quiet" href="/bekleme-listesi">Bekleme listesine katıl</a> : null}
        </p>
      </section>
    );
  }

  const today = localDay(Date.now());
  const message = (field: FormError['field']) => (error?.field === field ? <p role="alert" className="st-error st-small">{error.message}</p> : null);
  const chosen = new Map(form.tags.map((t) => [t.tag, t.required]));
  const toggleTag = (tag: TagCode) => set({ tags: chosen.has(tag) ? form.tags.filter((t) => t.tag !== tag) : [...form.tags, { tag, required: false }] });
  const label = (code: TagCode): string => tags.find((t) => t.code === code)?.label ?? code;

  return (
    <div className="st-stack">
      {freeText ? (
        <section className="st-card st-flat" aria-labelledby="cumle">
          <h2 id="cumle">Bir cümleyle anlat</h2>
          <form className="st-tight" onSubmit={(e) => { e.preventDefault(); void interpret(sentence); }}>
            <textarea aria-labelledby="cumle" maxLength={500} value={sentence} onChange={(e) => setSentence(e.target.value)} placeholder="Kadıköy’den 2 saat, 6 kişi, kişi başı 3.000 TL, göl kenarı, köpek de geliyor" />
            <div className="st-row">
              <button type="submit" className="st-btn st-quiet" disabled={reading || sentence.trim() === ''}>{reading ? 'Yorumlanıyor…' : 'Yorumla ve formu doldur'}</button>
              <span className="st-small st-muted">Cümleyi yapay zekâ yorumlar; ad, telefon ve e-posta gönderilmeden önce gizlenir.</span>
            </div>
          </form>
          <div aria-live="polite" className="st-tight">
            {sentenceNote ? <p className="st-note st-warning">{sentenceNote}</p> : null}
            {parsed ? (
              <>
                <p className="st-small st-muted">Yapay zekâ böyle anladı; aşağıda düzeltebilirsin:</p>
                <ul className="st-chips">
                  {parsed.chips.map((c) => (
                    <li key={c.pointer} className={c.severity === 'info' ? 'st-tag' : 'st-tag st-error'}>
                      {c.label}{c.source === 'default' ? ' (varsayılan)' : ''}
                    </li>
                  ))}
                </ul>
                {parsed.unparsed.length > 0 ? (
                  <ul className="st-small st-muted">
                    {parsed.unparsed.map((u, i) => <li key={i}>{u.text === null ? 'Bir kısmı' : `“${u.text}”`}: {UNPARSED[u.reason]}</li>)}
                  </ul>
                ) : null}
              </>
            ) : null}
          </div>
        </section>
      ) : sentenceNote ? <p className="st-note st-warning">{sentenceNote}</p> : null}

      <form className="st-card st-form" onSubmit={(e) => void submit(e)} noValidate>
        <OriginField value={form.origin} onChange={(origin) => { set({ origin }); setError(null); }} error={error?.field === 'origin' ? error.message : null} />

        <fieldset className="st-field" id="alan-when" tabIndex={-1}>
          <legend className="st-label">Ne zaman?</legend>
          <div className="st-chips">
            <label className="st-chip"><input type="radio" name="when" checked={form.when.kind === 'this_weekend'} onChange={() => set({ when: { kind: 'this_weekend' } })} />Bu hafta sonu</label>
            <label className="st-chip"><input type="radio" name="when" checked={form.when.kind === 'next_weekend'} onChange={() => set({ when: { kind: 'next_weekend' } })} />Gelecek hafta sonu</label>
            {weekends.map((w) => (
              <label key={w.startsOn} className="st-chip">
                <input type="radio" name="when" checked={form.when.kind === 'window' && form.when.start === w.searchWindow.start} onChange={() => set({ when: longWindow(w) })} />
                {longWeekendLabel(w)}
              </label>
            ))}
            {form.when.kind === 'window' && !weekends.some((w) => form.when.kind === 'window' && w.searchWindow.start === form.when.start) ? (
              <label className="st-chip"><input type="radio" name="when" checked readOnly />{form.when.label}</label>
            ) : null}
            <label className="st-chip"><input type="radio" name="when" checked={form.when.kind === 'dates'} onChange={() => set({ when: { kind: 'dates', from: addDays(today, 1), to: addDays(today, 2) } })} />Tarih seç</label>
          </div>
          {form.when.kind === 'dates' ? (
            <div className="st-cols">
              <label className="st-field"><span className="st-label">Gidiş</span>
                <input type="date" min={today} max={addDays(today, MAX_DAYS_AHEAD)} value={form.when.from} onChange={(e) => { if (form.when.kind === 'dates') set({ when: { ...form.when, from: e.target.value, to: form.when.to < e.target.value ? e.target.value : form.when.to } }); }} />
              </label>
              <label className="st-field"><span className="st-label">Dönüş (en çok {MAX_NIGHTS} gece)</span>
                <input type="date" min={form.when.from || today} value={form.when.to} onChange={(e) => { if (form.when.kind === 'dates') set({ when: { ...form.when, to: e.target.value } }); }} />
              </label>
            </div>
          ) : null}
          {message('when')}
        </fieldset>

        <div className="st-cols" id="alan-party" tabIndex={-1}>
          <Stepper label="Yetişkin" value={form.adults} min={1} max={MAX_PEOPLE - form.children} onChange={(adults) => set({ adults })} />
          <Stepper label="Çocuk" value={form.children} min={0} max={Math.min(MAX_CHILDREN, MAX_PEOPLE - form.adults)} onChange={(children) => set({ children })} />
          <Stepper label="Evcil hayvan" value={form.pets} min={0} max={MAX_PETS} onChange={(pets) => set({ pets })} />
          {form.pets > 0 ? (
            <fieldset className="st-field"><legend className="st-label">Boyu</legend>
              <Choice name="petSize" value={form.petSize} options={[['small', PET_SIZE_LABELS.small], ['medium', PET_SIZE_LABELS.medium], ['large', PET_SIZE_LABELS.large]]} onChange={(petSize) => set({ petSize })} />
            </fieldset>
          ) : null}
        </div>
        {message('party')}

        <div className="st-cols">
          <div className="st-field">
            <label htmlFor="drive">En çok ne kadar yol? <strong>{hours(form.maxDriveMinutes)}</strong></label>
            <input id="drive" type="range" min={DRIVE.min} max={DRIVE.max} step={DRIVE.step} value={form.maxDriveMinutes} aria-valuetext={hours(form.maxDriveMinutes)} onChange={(e) => set({ maxDriveMinutes: Number(e.target.value) })} />
          </div>
          <div className="st-field" id="alan-budget">
            <label htmlFor="budget">Kişi başı bütçe, TL (isteğe bağlı)</label>
            <input id="budget" inputMode="numeric" autoComplete="off" maxLength={10} placeholder="3.000" value={form.budget} aria-invalid={error?.field === 'budget' ? true : undefined} onChange={(e) => set({ budget: e.target.value })} />
            {form.budget.trim() !== '' ? (
              <label className="st-check"><input type="checkbox" checked={form.strictBudget} onChange={(e) => set({ strictBudget: e.target.checked })} /> Üstüne çıkan planı gösterme</label>
            ) : null}
            {message('budget')}
          </div>
        </div>

        <fieldset className="st-field">
          <legend className="st-label">Kalacak mısın?</legend>
          <Choice name="stay" value={form.stay} options={[['any', 'Fark etmez'], ['day_trip', 'Günübirlik'], ['overnight', 'Konaklamalı']]} onChange={(stay) => set({ stay })} />
          {form.stay === 'overnight' ? (
            <div className="st-tight">
              <Choice name="nights" value={String(form.nights)} options={[['1', '1 gece'], ['2', '2 gece'], ['3', '3 gece']]} onChange={(n) => set({ nights: Number(n) })} />
              <div className="st-chips" role="group" aria-label="Konaklama türü">
                {(Object.keys(STAY_TYPE_LABELS) as StayType[]).map((t) => (
                  <label key={t} className="st-chip">
                    <input type="checkbox" checked={form.stayTypes.includes(t)} onChange={() => set({ stayTypes: form.stayTypes.includes(t) ? form.stayTypes.filter((x) => x !== t) : [...form.stayTypes, t] })} />
                    {STAY_TYPE_LABELS[t]}
                  </label>
                ))}
              </div>
            </div>
          ) : null}
        </fieldset>

        <fieldset className="st-field" id="alan-tags" tabIndex={-1}>
          <legend className="st-label">Canın ne istiyor? ({form.tags.length}/{MAX_TAGS})</legend>
          {form.tags.length > 0 ? (
            <ul className="st-list">
              {form.tags.map((t) => (
                <li key={t.tag} className="st-row">
                  <button type="button" className="st-chip st-on" aria-label={`${label(t.tag)}: kaldır`} onClick={() => toggleTag(t.tag)}>{label(t.tag)} <span aria-hidden>×</span></button>
                  <label className="st-check"><input type="checkbox" checked={t.required} onChange={(e) => set({ tags: form.tags.map((x) => (x.tag === t.tag ? { ...x, required: e.target.checked } : x)) })} /> Şart</label>
                </li>
              ))}
            </ul>
          ) : null}
          {(Object.keys(GROUPS) as Tag['group'][]).map((g) => (
            <details key={g} className="st-details" open={g === 'nature'}>
              <summary>{GROUPS[g]}</summary>
              <div className="st-chips">
                {tags.filter((t) => t.group === g).map((t) => (
                  <label key={t.code} className="st-chip">
                    <input type="checkbox" checked={chosen.has(t.code)} disabled={!chosen.has(t.code) && form.tags.length >= MAX_TAGS} onChange={() => toggleTag(t.code)} />{t.label}
                  </label>
                ))}
              </div>
            </details>
          ))}
          {message('tags')}
        </fieldset>

        {regions.length > 0 ? (
          <fieldset className="st-field">
            <legend className="st-label">Bölge (boş bırakırsan hepsi)</legend>
            <div className="st-chips">
              {regions.map((r) => (
                <label key={r.id} className="st-chip">
                  <input type="checkbox" checked={form.regionIds.includes(r.id)} onChange={() => set({ regionIds: form.regionIds.includes(r.id) ? form.regionIds.filter((x) => x !== r.id) : [...form.regionIds, r.id] })} />{r.name}
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}

        <p ref={alert} tabIndex={-1} role="alert" className={error?.field === 'form' ? 'st-error' : 'st-hidden'}>{error?.field === 'form' ? error.message : ''}</p>
        <button type="submit" className="st-btn st-wide" disabled={busy}>{busy ? 'Planlar hazırlanıyor…' : 'Planları göster'}</button>
      </form>
    </div>
  );
}

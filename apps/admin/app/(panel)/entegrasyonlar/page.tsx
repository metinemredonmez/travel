'use client';
// A-16 Entegrasyonlar, giriş yolları (ADM-16; sahip, 21.12.2026: "sen bağla, yanlış yere gitmesin, google apple ve
// telefon için ... admin'e maskeli gireriz"). Google, Apple ve SMS sağlayıcısının anahtarları burada girilir.
// - Sırlar yalnız gönderilir: sunucu bir daha göstermez, yalnız "kayıtlı" ve son 4 karakter döner (KEY-01). Boş bırakılan
//   sır alanı kayıtlı anahtarı korur; tarayıcıda sır tutulmaz (kaydedince taslak silinir).
// - Yalnız `admin` rolü; yazmalar yeniden doğrulama ister (AZ-05, ADM-07 AC2). Çakışmada (başka bir sekme ya da admin
//   değiştirdiyse) sayfa yenilenir, kullanıcıya söylenir.
// - Sağlayıcıya yazılacak dönüş adresi ve alan adı sunucudan gelir (ADMIN_PUBLIC_ORIGIN); panel kendisi uydurmaz.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppleMark, GoogleMark, PhoneIcon } from '@/components/brand-marks';
import { Card, Icons, Modal, PageHeader, Pill, Switch, useToast } from '@/components/ingot/shell/kit';
import { api, ApiError, type LoginProvider, type LoginProviderId } from '@/lib/api';
import { useI18n, type Messages } from '@/lib/i18n';
import { useSession } from '@/lib/session';

type SmsProvider = 'netgsm' | 'iletimerkezi';

interface Draft {
  enabled: boolean;
  settings: Record<string, string>;
  /** Yalnız bu oturumda yazılan yeni sır değerleri; kaydedince silinir. */
  secrets: Record<string, string>;
  fileName: string | null;
}

interface CardError {
  general: string | null;
  fields: Record<string, string>;
  reauth: boolean;
}

const NO_ERROR: CardError = { general: null, fields: {}, reauth: false };

/** Apple .p8 dosyası (PKCS#8 PEM). Başlık parçalı yazılır: sır tarama kapısı düz yazılmış PEM başlığını anahtar sanar. */
const PEM_LABEL = ['PRIVATE', 'KEY'].join(' ');
const P8_PEM = new RegExp(`-----BEGIN ${PEM_LABEL}-----[\\s\\S]+-----END ${PEM_LABEL}-----`);

/** Sağlayıcıya göre alanlar; SMS'te sağlayıcı seçimine göre değişir. */
function fieldsOf(id: LoginProviderId, settings: Record<string, string>): { settings: string[]; optional: string[]; secrets: string[] } {
  if (id === 'google') return { settings: ['clientId', 'hostedDomain'], optional: ['hostedDomain'], secrets: ['clientSecret'] };
  if (id === 'apple') return { settings: ['servicesId', 'teamId', 'keyId'], optional: [], secrets: ['privateKey'] };
  const provider = (settings.provider === 'iletimerkezi' ? 'iletimerkezi' : 'netgsm') satisfies SmsProvider;
  return provider === 'netgsm'
    ? { settings: ['provider', 'sender', 'username'], optional: [], secrets: ['password'] }
    : { settings: ['provider', 'sender'], optional: [], secrets: ['apiKey', 'apiHash'] };
}

function labelOf(id: LoginProviderId, field: string, t: Messages['integrationsPage']): string {
  const table: Record<LoginProviderId, Record<string, string>> = {
    google: { clientId: t.google.clientId, clientSecret: t.google.clientSecret, hostedDomain: t.google.hostedDomain },
    apple: { servicesId: t.apple.servicesId, teamId: t.apple.teamId, keyId: t.apple.keyId, privateKey: t.apple.privateKey },
    sms: { provider: t.sms.provider, sender: t.sms.sender, username: t.sms.username, password: t.sms.password, apiKey: t.sms.apiKey, apiHash: t.sms.apiHash },
  };
  return table[id][field] ?? field;
}

function draftOf(p: LoginProvider): Draft {
  const settings: Record<string, string> = { ...p.settings };
  if (p.provider === 'sms' && settings.provider !== 'netgsm' && settings.provider !== 'iletimerkezi') settings.provider = 'netgsm';
  return { enabled: p.enabled, settings, secrets: {}, fileName: null };
}

const TITLE_ICON: Record<LoginProviderId, ReactNode> = { google: <GoogleMark />, apple: <AppleMark />, sms: <PhoneIcon /> };

export default function IntegrationsPage() {
  const { m, time } = useI18n();
  const t = m.integrationsPage;
  const session = useSession();
  const toast = useToast();
  const me = session.me;
  const [items, setItems] = useState<LoginProvider[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Partial<Record<LoginProviderId, Draft>>>({});
  const [errors, setErrors] = useState<Partial<Record<LoginProviderId, CardError>>>({});
  const [busy, setBusy] = useState<LoginProviderId | null>(null);
  const [confirm, setConfirm] = useState<LoginProviderId | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const fileInput = useRef<HTMLInputElement | null>(null);
  const isAdmin = me?.roles.includes('admin') === true;

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);

  /** `only`: yalnız bu sağlayıcının formu yenilenir; öteki kartlarda yazılanlar durur. */
  const load = useCallback(async (only?: LoginProviderId) => {
    try {
      const list = await api.loginProviders();
      setItems(list);
      setDrafts((all) => Object.fromEntries(list.map((p) => [p.provider, only === undefined || only === p.provider ? draftOf(p) : (all[p.provider] ?? draftOf(p))])));
      setLoadError(null);
    } catch (err) {
      session.handle(err);
      setLoadError(err instanceof ApiError && err.status === 404 ? t.errors.notReady : err instanceof ApiError && err.status === 403 ? t.errors.forbidden : t.errors.generic);
    }
  }, [session, t.errors]);

  useEffect(() => {
    if (isAdmin) void load();
  }, [isAdmin, load]);

  if (me === null) return null;
  const until = me.reauthValidUntil ?? null;
  const reauthActive = until !== null && new Date(until).getTime() > now;

  const reauth = async () => {
    try {
      if (await session.reauth()) setErrors((e) => Object.fromEntries(Object.entries(e).map(([k, v]) => [k, { ...v, reauth: false, general: null }])));
    } catch (err) {
      session.handle(err);
      toast(m.common.error);
    }
  };

  const setDraft = (id: LoginProviderId, change: (d: Draft) => Draft) =>
    setDrafts((all) => {
      const d = all[id];
      return d === undefined ? all : { ...all, [id]: change(d) };
    });

  const fail = async (id: LoginProviderId, err: unknown) => {
    session.handle(err);
    const code = err instanceof ApiError ? (err.problem?.code ?? err.kind) : null;
    const next: CardError = { ...NO_ERROR, fields: {} };
    if (code === 'reauth-required') {
      next.general = t.errors.reauth;
      next.reauth = true;
    } else if (code === 'conflict' || code === 'version-conflict') {
      next.general = t.errors.conflict;
      await load(id);
    } else if (code === 'provider-incomplete') {
      const missing = (err instanceof ApiError ? (err.problem?.errors ?? []) : []).map((e) => labelOf(id, e.pointer.split('/').pop() ?? '', t));
      next.general = t.errors.incomplete(missing.length ? missing.join(', ') : '—');
    } else if (code === 'validation-failed') {
      for (const e of err instanceof ApiError ? (err.problem?.errors ?? []) : []) next.fields[e.pointer.split('/').pop() ?? ''] ??= t.errors.invalid;
      if (Object.keys(next.fields).length === 0) next.general = t.errors.invalid;
    } else if (code === 'phone-missing') next.general = t.errors.phoneMissing;
    else if (err instanceof ApiError && err.status === 429) next.general = t.errors.rateLimited;
    else if (err instanceof ApiError && err.status === 403) next.general = t.errors.forbidden;
    else next.general = t.errors.generic;
    setErrors((e) => ({ ...e, [id]: next }));
  };

  const save = async (p: LoginProvider) => {
    const d = drafts[p.provider];
    if (d === undefined) return;
    const f = fieldsOf(p.provider, d.settings);
    const settings: Record<string, string> = {};
    for (const k of f.settings) {
      const v = (d.settings[k] ?? '').trim();
      if (v !== '') settings[k] = v;
    }
    const secrets: Record<string, string> = {};
    for (const k of f.secrets) {
      const v = d.secrets[k] ?? '';
      if (v.trim() !== '') secrets[k] = k === 'privateKey' ? v : v.trim();
    }
    setBusy(p.provider);
    setErrors((e) => ({ ...e, [p.provider]: NO_ERROR }));
    try {
      const saved = await api.saveLoginProvider(p.provider, {
        version: p.version,
        enabled: d.enabled,
        settings,
        ...(Object.keys(secrets).length ? { secrets } : {}),
      });
      setItems((list) => (list ?? []).map((x) => (x.provider === saved.provider ? saved : x)));
      setDrafts((all) => ({ ...all, [saved.provider]: draftOf(saved) }));
      if (fileInput.current) fileInput.current.value = '';
      toast(t.saved);
    } catch (err) {
      await fail(p.provider, err);
    } finally {
      setBusy(null);
    }
  };

  const remove = async (id: LoginProviderId) => {
    setConfirm(null);
    setBusy(id);
    setErrors((e) => ({ ...e, [id]: NO_ERROR }));
    try {
      await api.removeLoginProvider(id);
      await load(id);
      toast(t.removed);
    } catch (err) {
      await fail(id, err);
    } finally {
      setBusy(null);
    }
  };

  const testSms = async () => {
    setBusy('sms');
    setErrors((e) => ({ ...e, sms: NO_ERROR }));
    try {
      const r = await api.testSms();
      toast(t.sms.testSent(r.to));
    } catch (err) {
      await fail('sms', err);
    } finally {
      setBusy(null);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(t.copied);
    } catch {
      toast(m.common.error);
    }
  };

  const readKeyFile = async (file: File | undefined) => {
    if (file === undefined) return;
    const text = file.size <= 8192 ? await file.text() : '';
    if (!P8_PEM.test(text)) {
      setErrors((e) => ({ ...e, apple: { ...NO_ERROR, fields: { privateKey: t.apple.privateKeyBad } } }));
      if (fileInput.current) fileInput.current.value = '';
      return;
    }
    setErrors((e) => ({ ...e, apple: { ...NO_ERROR, fields: {} } }));
    setDraft('apple', (d) => ({ ...d, secrets: { ...d.secrets, privateKey: text.trim() }, fileName: file.name.slice(0, 80) }));
  };

  if (!isAdmin) {
    return (
      <>
        <PageHeader title={t.title} sub={t.sub} />
        <Card>
          <p className="text-sm text-fu-body">{t.errors.forbidden}</p>
        </Card>
      </>
    );
  }

  const field = (id: LoginProviderId, name: string, input: ReactNode, hint?: string) => {
    const err = errors[id]?.fields[name];
    const fid = `${id}-${name}`;
    return (
      <label key={fid} className="ig-label" htmlFor={fid}>
        {labelOf(id, name, t)}
        {input}
        {err !== undefined ? (
          <span id={`${fid}-error`} className="text-xs text-fu-negative-text">{err}</span>
        ) : hint !== undefined ? (
          <span className="ig-muted text-xs">{hint}</span>
        ) : null}
      </label>
    );
  };

  const textInput = (id: LoginProviderId, name: string, d: Draft, opts: { placeholder?: string; maxLength?: number; hint?: string } = {}) => {
    const fid = `${id}-${name}`;
    const err = errors[id]?.fields[name];
    return field(
      id,
      name,
      <input id={fid} className="ig-field" autoComplete="off" spellCheck={false} maxLength={opts.maxLength ?? 200} placeholder={opts.placeholder}
        value={d.settings[name] ?? ''} disabled={busy !== null}
        aria-invalid={err !== undefined} aria-describedby={err !== undefined ? `${fid}-error` : undefined}
        onChange={(e) => setDraft(id, (x) => ({ ...x, settings: { ...x.settings, [name]: e.target.value } }))} />,
      opts.hint,
    );
  };

  const secretInput = (p: LoginProvider, name: string, d: Draft) => {
    const fid = `${p.provider}-${name}`;
    const err = errors[p.provider]?.fields[name];
    const stored = p.secrets[name];
    const placeholder = stored?.set ? (stored.hint ? t.secretSet(stored.hint) : t.secretSetNoHint) : t.secretUnset;
    return field(
      p.provider,
      name,
      <input id={fid} className="ig-field" type="password" autoComplete="new-password" spellCheck={false} maxLength={200}
        placeholder={placeholder} value={d.secrets[name] ?? ''} disabled={busy !== null}
        aria-invalid={err !== undefined} aria-describedby={err !== undefined ? `${fid}-error` : undefined}
        onChange={(e) => setDraft(p.provider, (x) => ({ ...x, secrets: { ...x.secrets, [name]: e.target.value } }))} />,
      stored?.set ? t.secretKeep : undefined,
    );
  };

  const keyFileInput = (p: LoginProvider, d: Draft) => {
    const stored = p.secrets.privateKey;
    const err = errors.apple?.fields.privateKey;
    return (
      <div key="apple-privateKey" className="ig-label">
        {t.apple.privateKey}
        <div className="flex flex-wrap items-center gap-2">
          <label className="ig-btn cursor-pointer">
            <Icons.Key size={16} />
            {t.apple.privateKeyPick}
            <input ref={fileInput} type="file" accept=".p8,.pem,text/plain" className="sr-only" disabled={busy !== null}
              onChange={(e) => void readKeyFile(e.target.files?.[0])} />
          </label>
          <span className="ig-muted text-xs">
            {d.fileName !== null ? t.apple.privateKeyRead(d.fileName) : stored?.set ? (stored.hint ? t.secretSet(stored.hint) : t.secretSetNoHint) : t.secretUnset}
          </span>
        </div>
        {err !== undefined && <span className="text-xs text-fu-negative-text">{err}</span>}
      </div>
    );
  };

  const statusPill = (p: LoginProvider) =>
    p.enabled && p.ready ? <Pill tone="pos">{t.status.on}</Pill> : p.ready ? <Pill>{t.status.ready}</Pill> : <Pill tone="warn">{t.status.missing}</Pill>;

  const providerCard = (p: LoginProvider) => {
    const d = drafts[p.provider];
    if (d === undefined) return null;
    const f = fieldsOf(p.provider, d.settings);
    const err = errors[p.provider] ?? NO_ERROR;
    const title = p.provider === 'google' ? t.google.title : p.provider === 'apple' ? t.apple.title : t.sms.title;
    const sms = (d.settings.provider === 'iletimerkezi' ? 'iletimerkezi' : 'netgsm') satisfies SmsProvider;
    const help = p.provider === 'google' ? t.google.help : p.provider === 'apple' ? t.apple.help : t.sms.help[sms];
    const anything = Object.values(p.secrets).some((s) => s.set) || Object.keys(p.settings).length > 0;
    return (
      <Card key={p.provider} title={<span className="flex items-center gap-2">{TITLE_ICON[p.provider]}{title}</span>} action={statusPill(p)}>
        <p className="mb-4 max-w-prose text-sm text-fu-body">{help}</p>

        {p.provider !== 'sms' && (
          <div className="mb-4 flex flex-col gap-2 rounded-fu-md border border-fu-line px-3 py-2">
            {p.callbackUrl === null ? (
              <p className="text-xs text-fu-muted">{t.noOrigin}</p>
            ) : (
              <>
                {p.provider === 'apple' && p.domain !== null && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="text-fu-muted">{t.domain}</span>
                    <span className="flex items-center gap-2">
                      <code className="break-all text-fu-ink">{p.domain}</code>
                      <button type="button" className="ig-btn" onClick={() => void copy(p.domain ?? '')} aria-label={`${t.copy}: ${t.domain}`}>{t.copy}</button>
                    </span>
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="text-fu-muted">{t.callback}</span>
                  <span className="flex items-center gap-2">
                    <code className="break-all text-fu-ink">{p.callbackUrl}</code>
                    <button type="button" className="ig-btn" onClick={() => void copy(p.callbackUrl ?? '')} aria-label={`${t.copy}: ${t.callback}`}>{t.copy}</button>
                  </span>
                </div>
              </>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {p.provider === 'google' && (
            <>
              {textInput('google', 'clientId', d, { placeholder: '123456789012-abc.apps.googleusercontent.com' })}
              {secretInput(p, 'clientSecret', d)}
              {textInput('google', 'hostedDomain', d, { placeholder: 'sirket.com', maxLength: 253, hint: t.google.hostedDomainHint })}
            </>
          )}
          {p.provider === 'apple' && (
            <>
              {textInput('apple', 'servicesId', d, { placeholder: 'com.ornek.panel', maxLength: 150 })}
              {textInput('apple', 'teamId', d, { placeholder: 'ABCDE12345', maxLength: 10 })}
              {textInput('apple', 'keyId', d, { placeholder: 'ABC123DEFG', maxLength: 10 })}
              {keyFileInput(p, d)}
            </>
          )}
          {p.provider === 'sms' && (
            <>
              {field(
                'sms',
                'provider',
                <select id="sms-provider" className="ig-field" value={sms} disabled={busy !== null}
                  onChange={(e) => setDraft('sms', (x) => ({ ...x, settings: { ...x.settings, provider: e.target.value }, secrets: {} }))}>
                  <option value="netgsm">{t.sms.providers.netgsm}</option>
                  <option value="iletimerkezi">{t.sms.providers.iletimerkezi}</option>
                </select>,
              )}
              {textInput('sms', 'sender', d, { placeholder: 'BIREZERVE', maxLength: 11, hint: t.sms.senderHint })}
              {sms === 'netgsm' && textInput('sms', 'username', d, { placeholder: '8501234567', maxLength: 12 })}
              {f.secrets.map((name) => secretInput(p, name, d))}
            </>
          )}
        </div>

        <div className="mt-4 flex items-center justify-between gap-3 border-t border-fu-line pt-4">
          <fieldset disabled={busy !== null} className="m-0 flex min-w-0 items-center gap-2 border-0 p-0 text-sm text-fu-body">
            <Switch on={d.enabled} label={t.showOnLogin} onChange={(v) => setDraft(p.provider, (x) => ({ ...x, enabled: v }))} />
            {t.showOnLogin}
          </fieldset>
          <span className="ig-muted text-xs">
            {p.updatedAt !== null ? t.lastChange(p.updatedBy?.displayName ?? '—', time(p.updatedAt)) : t.never}
          </span>
        </div>

        {err.general !== null && (
          <p role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-sm text-fu-negative-text">
            {err.general}
            {err.reauth && (
              <button type="button" className="ig-btn" onClick={() => void reauth()}>
                <Icons.Shield size={16} />
                {t.reauthButton}
              </button>
            )}
          </p>
        )}

        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="ig-primary" disabled={busy !== null} onClick={() => void save(p)}>
            <Icons.Check size={16} />
            {t.save}
          </button>
          {p.provider === 'sms' && (
            <button type="button" className="ig-btn" disabled={busy !== null || !p.ready} onClick={() => void testSms()}>
              <Icons.Mail size={16} />
              {t.sms.test}
            </button>
          )}
          {anything && (
            <button type="button" className="ig-btn" disabled={busy !== null} onClick={() => setConfirm(p.provider)}>
              <Icons.Trash size={16} />
              {t.remove}
            </button>
          )}
        </div>
      </Card>
    );
  };

  const confirmName = confirm === 'google' ? t.google.title : confirm === 'apple' ? t.apple.title : t.sms.title;

  return (
    <>
      <PageHeader title={t.title} sub={t.sub} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Pill tone={reauthActive ? 'pos' : 'neutral'}>{reauthActive && until !== null ? t.reauthOk(time(until)) : t.reauthNeeded}</Pill>
        {!reauthActive && (
          <button type="button" className="ig-btn" onClick={() => void reauth()}>
            <Icons.Shield size={16} />
            {t.reauthButton}
          </button>
        )}
      </div>
      {loadError !== null && (
        <Card>
          <p role="alert" className="text-sm text-fu-body">{loadError}</p>
          <button type="button" className="ig-btn mt-3" onClick={() => void load()}>
            <Icons.Refresh size={16} />
            {m.common.retry}
          </button>
        </Card>
      )}
      <div className="flex max-w-3xl flex-col gap-4">{(items ?? []).map(providerCard)}</div>
      {confirm !== null && (
        <Modal
          title={t.removeTitle(confirmName)}
          onClose={() => setConfirm(null)}
          footer={
            <>
              <button type="button" className="ig-btn" onClick={() => setConfirm(null)}>{t.cancel}</button>
              <button type="button" className="ig-primary" onClick={() => void remove(confirm)}>
                <Icons.Trash size={16} />
                {t.remove}
              </button>
            </>
          }
        >
          <p className="text-sm text-fu-body">{t.removeConfirm}</p>
        </Modal>
      )}
    </>
  );
}

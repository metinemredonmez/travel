'use client';
// A-21 Hesabım (ADM-S): oturum, MFA, yeniden doğrulama (SES-03, ADM-07 AC2) ve çıkış (SES-04).
// ADM-16: bağlı Google ve Apple kimlikleri; bağı kaldırmak yeniden doğrulama ister (AZ-05, LOG-01).
import { useEffect, useState } from 'react';
import { AppleMark, GoogleMark } from '@/components/brand-marks';
import { Card, FieldRow, Icons, Modal, PageHeader, Pill, useToast } from '@/components/ingot/shell/kit';
import { api, ApiError, type SocialProvider } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { useTheme } from '@/lib/theme';

export default function AccountPage() {
  const { m, time, lang, setLang } = useI18n();
  const { theme, toggle } = useTheme();
  const session = useSession();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [unlinking, setUnlinking] = useState<SocialProvider | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (sessionStorage.getItem('travel-admin.reauthed') !== null) {
      sessionStorage.removeItem('travel-admin.reauthed');
      toast(m.accountPage.reauthDone);
    }
  }, [toast, m.accountPage.reauthDone]);

  const me = session.me;
  if (me === null) return null;
  const a = m.accountPage;
  const until = me.reauthValidUntil ?? null;
  const reauthActive = until !== null && new Date(until).getTime() > now;

  const reauth = async () => {
    setBusy(true);
    try {
      if (await session.reauth()) toast(m.accountPage.reauthDone);
      setBusy(false);
    } catch (err) {
      session.handle(err);
      setBusy(false);
      toast(err instanceof ApiError && err.kind === 'sso-disabled' ? m.login.ssoDisabled : m.common.error);
    }
  };

  const providerName = (p: SocialProvider) => (p === 'google' ? 'Google' : 'Apple');
  const identities = me.identities ?? [];

  const unlink = async (provider: SocialProvider) => {
    setBusy(true);
    try {
      try {
        await api.unlinkIdentity(provider);
      } catch (err) {
        if (!(err instanceof ApiError && err.kind === 'reauth-required')) throw err;
        if (!(await session.reauth())) {
          setBusy(false);
          return;
        }
        await api.unlinkIdentity(provider);
      }
      setUnlinking(null);
      await session.reload();
      toast(a.unlinked);
    } catch (err) {
      session.handle(err);
      setUnlinking(null);
      toast(err instanceof ApiError && err.status === 404 ? a.unlinked : m.common.error);
      if (err instanceof ApiError && err.status === 404) await session.reload();
    }
    setBusy(false);
  };

  return (
    <>
      <PageHeader
        title={a.title}
        sub={a.sub}
        actions={
          <button className="ig-btn" onClick={() => void session.signOut()}>
            <Icons.Logout size={16} />
            {a.signOut}
          </button>
        }
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title={a.identity}>
          <FieldRow label={a.name} value={me.displayName} />
          <FieldRow label={a.email} value={me.email} />
          <FieldRow
            label={a.roles}
            value={
              me.roles.length === 0 ? (
                <Pill tone="warn">{a.noRoles}</Pill>
              ) : (
                <span className="flex flex-wrap justify-end gap-1">
                  {me.roles.map((r) => <Pill key={r}>{m.roles[r] ?? r}</Pill>)}
                </span>
              )
            }
          />
        </Card>
        <Card title={a.session}>
          <FieldRow label={a.mfaAt} value={time(me.mfaAt)} />
          <FieldRow label={a.methods} value={me.amr.length ? me.amr.join(', ') : '—'} />
          <FieldRow label={a.idle} value={time(me.idleExpiresAt)} />
          <FieldRow label={a.absolute} value={time(me.absoluteExpiresAt)} />
        </Card>
        <Card
          title={a.reauth}
          action={<Pill tone={reauthActive ? 'pos' : 'neutral'}>{reauthActive && until !== null ? a.reauthActive(time(until)) : a.reauthNone}</Pill>}
        >
          <p className="mb-4 max-w-prose text-sm text-fu-body">{a.reauthNote}</p>
          <button className="ig-primary" disabled={busy || me.roles.length === 0} onClick={() => void reauth()}>
            <Icons.Shield size={16} />
            {a.reauthButton}
          </button>
        </Card>
        <Card title={a.linked}>
          <p className="mb-3 max-w-prose text-sm text-fu-body">{a.linkedNote}</p>
          {identities.length === 0 ? (
            <p className="text-sm text-fu-muted">{a.linkedNone}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {identities.map((id) => (
                <li key={id.provider} className="flex items-center gap-3 rounded-lg border border-fu-line px-3 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-sm text-fu-ink">
                      {id.provider === 'google' ? <GoogleMark /> : <AppleMark />}
                      {providerName(id.provider)}
                    </span>
                    <span className="mt-0.5 block break-all text-sm text-fu-body">{id.email ?? '—'}</span>
                    <span className="block text-xs text-fu-muted">{a.linkedAt(time(id.linkedAt))}</span>
                  </span>
                  <button
                    type="button"
                    className="ig-btn"
                    disabled={busy || me.roles.length === 0}
                    title={me.roles.length === 0 ? a.unlinkNoRole : undefined}
                    onClick={() => setUnlinking(id.provider)}
                  >
                    <Icons.Trash size={16} />
                    {a.unlink}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={a.prefs}>
          <div className="flex flex-wrap gap-2">
            <button className="ig-btn" onClick={() => setLang(lang === 'tr' ? 'en' : 'tr')}>
              <Icons.Language size={16} />
              {m.common.switchLanguage}
            </button>
            <button className="ig-btn" onClick={toggle}>
              <Icons.Moon size={16} />
              {theme === 'dark' ? m.common.themeLight : m.common.themeDark}
            </button>
          </div>
        </Card>
      </div>
      {unlinking !== null && (
        <Modal
          title={a.unlinkTitle(providerName(unlinking))}
          onClose={() => setUnlinking(null)}
          footer={
            <>
              <button type="button" className="ig-btn" onClick={() => setUnlinking(null)}>{a.cancel}</button>
              <button type="button" className="ig-primary" disabled={busy} onClick={() => void unlink(unlinking)}>
                <Icons.Trash size={16} />
                {a.unlink}
              </button>
            </>
          }
        >
          <p className="text-sm text-fu-body">{a.unlinkConfirm}</p>
        </Modal>
      )}
    </>
  );
}

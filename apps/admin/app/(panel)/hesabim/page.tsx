'use client';
// A-21 Hesabım (ADM-S): oturum, MFA, yeniden doğrulama (SES-03, ADM-07 AC2) ve çıkış (SES-04).
import { useEffect, useState } from 'react';
import { Card, FieldRow, Icons, PageHeader, Pill, useToast } from '@/components/ingot/shell/kit';
import { ApiError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { useTheme } from '@/lib/theme';

export default function AccountPage() {
  const { m, time, lang, setLang } = useI18n();
  const { theme, toggle } = useTheme();
  const session = useSession();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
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
    </>
  );
}

'use client';
// Şifre ve cihazlar (G-69, SES-04). Şifre değişince ve kaldırılınca öteki cihazların oturumu kapanır, hesaba e-posta gider.
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { api } from '../../../../lib/api';
import { PASSWORD_MIN } from '../../../../lib/login-form';
import { PasswordField } from '../../../giris/password-field';
import { Confirm, Failure, useAction } from '../../../site/async';
import { useSession } from '../../../site/me';
import { useReauth } from '../../../site/reauth';
import { useAccount } from '../account-frame';

export function Security({ passwordOpen }: { passwordOpen: boolean }) {
  const { user } = useAccount();
  const { ended } = useSession();
  const router = useRouter();
  const { busy, error, run } = useAction();
  const everywhere = async () => {
    if (!(await run(() => api.logout('all'))).ok) return;
    ended();
    router.push('/');
  };
  const has = user.authMethods.includes('password');
  return (
    <>
      {passwordOpen || has ? <Password open={passwordOpen} has={has} /> : null}
      <section className="st-card" aria-labelledby="cihazlar">
        <h2 id="cihazlar">Cihazlar</h2>
        <p>Başka birinin telefonunda ya da bilgisayarında açık kaldıysa bütün oturumlarını birden kapat. Bu cihazda da yeniden giriş yaparsın.</p>
        <Failure text={error} />
        <p><Confirm button label="Bütün cihazlardan çık" question="Bütün oturumlar kapansın mı?" yes="Kapat" busy={busy} onYes={() => void everywhere()} /></p>
      </section>
    </>
  );
}

function Password({ open, has }: { open: boolean; has: boolean }) {
  const { user } = useAccount();
  const { reload } = useSession();
  const { confirm, dialog } = useReauth(user.email);
  const { busy, error, setError, run } = useAction();
  const [value, setValue] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setDone(null);
    if ([...value].length < PASSWORD_MIN) return setError(`Şifre en az ${PASSWORD_MIN} karakter olmalı.`);
    if (!(await run(() => confirm(() => api.setPassword({ newPassword: value })))).ok) return;
    setValue('');
    setDone('Şifren kaydedildi. Öteki cihazlardaki oturumların kapandı.');
    await reload();
  };
  const remove = async () => {
    setDone(null);
    if (!(await run(() => confirm(() => api.removePassword()))).ok) return;
    setDone('Şifren kaldırıldı. Artık e-posta koduyla girersin.');
    await reload();
  };
  return (
    <section className="st-card" aria-labelledby="sifre">
      <h2 id="sifre">Şifre</h2>
      {open ? (
        <form className="st-tight" onSubmit={(e) => void save(e)}>
          <input type="email" name="username" autoComplete="username" value={user.email} readOnly hidden />
          <div className="st-field">
            <label htmlFor="newPassword">{has ? 'Yeni şifre' : 'Şifre belirle'}</label>
            <PasswordField id="newPassword" fresh value={value} onChange={setValue} invalid={error !== null} describedBy={error === null ? 'sifre-kural' : 'sifre-hata sifre-kural'} />
          </div>
          <p className="st-small st-muted" id="sifre-kural">En az {PASSWORD_MIN} karakter. Birkaç kelimelik bir cümle hem güçlü hem kolay hatırlanır. Kaydedince öteki cihazlardaki oturumların kapanır.</p>
          <div id="sifre-hata"><Failure text={error} /></div>
          <p><button type="submit" className="st-btn" disabled={busy}>{has ? 'Şifreyi değiştir' : 'Şifreyi kaydet'}</button></p>
        </form>
      ) : <><p className="st-note">Şifreyle giriş şu an kapalı; e-posta koduyla girersin.</p><Failure text={error} /></>}
      {done === null ? null : <p role="status" className="st-note">{done}</p>}
      {has ? <p><Confirm label="Şifreyi kaldır" question="Şifre kaldırılsın mı? E-posta koduyla girmeye devam edersin." yes="Kaldır" busy={busy} onYes={() => void remove()} /></p> : null}
      {dialog}
    </section>
  );
}

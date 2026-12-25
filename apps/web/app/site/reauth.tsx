'use client';
// Hassas işlemden önce yeniden doğrulama (AUT-05): şifre, IBAN, veri dökümü ve hesap silme son 10 dakikada e-posta koduyla
// (ya da Google, Apple ile) giriş ister; yalnız şifreyle açılan oturum yetmez. Kod doğrulanınca yarım kalan işlem kendiliğinden
// tamamlanır.
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { api, type Result } from '../../lib/api';
import { Failure, fieldsOf, useAction } from './async';

export interface Reauth {
  /** İşlemi dener; sunucu yeniden doğrulama isterse kodu sorar ve bir kez daha dener. Vazgeçilirse ilk yanıt döner. */
  confirm: <T>(act: () => Promise<Result<T>>) => Promise<Result<T>>;
  dialog: ReactNode;
}

export function useReauth(email: string): Reauth {
  const [open, setOpen] = useState(false);
  const waiting = useRef<((ok: boolean) => void) | null>(null);
  const settle = (ok: boolean) => {
    setOpen(false);
    waiting.current?.(ok);
    waiting.current = null;
  };
  const confirm = async <T,>(act: () => Promise<Result<T>>): Promise<Result<T>> => {
    const first = await act();
    if (first.ok || first.problem.code !== 'reauth-required') return first;
    const ok = await new Promise<boolean>((done) => { waiting.current = done; setOpen(true); });
    return ok ? act() : first;
  };
  return { confirm, dialog: open ? <CodeDialog email={email} onEnd={settle} /> : null };
}

function CodeDialog({ email, onEnd }: { email: string; onEnd: (ok: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const { busy, error, run } = useAction();
  const [challengeId, setChallengeId] = useState<string | null>(null);
  useEffect(() => dialog.current?.showModal(), []);
  useEffect(() => { if (challengeId !== null) field.current?.focus(); }, [challengeId]);
  const request = async () => {
    const r = await run(() => api.requestOtp({ email, purpose: 'login' }));
    if (r.ok) setChallengeId(r.data.challengeId);
  };
  const verify = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (challengeId === null) return request();
    const code = fieldsOf(e.currentTarget)('code');
    if ((await run(() => api.verifyOtp({ challengeId, code, client: 'web' }))).ok) onEnd(true);
  };
  return (
    <dialog ref={dialog} className="st-dialog" aria-labelledby="yeniden" onCancel={(e) => { e.preventDefault(); onEnd(false); }}>
      <form className="st-stack" onSubmit={(e) => void verify(e)}>
        <h2 id="yeniden">Sen olduğunu doğrula</h2>
        <p>{challengeId === null ? <>Bu işlem için <strong>{email}</strong> adresine 6 haneli bir kod göndereceğiz.</> : <>Kodu <strong>{email}</strong> adresine gönderdik; 10 dakika geçerli.</>}</p>
        {challengeId === null ? null : (
          <label className="st-field"><span className="st-label">Kod</span>
            <input ref={field} name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
          </label>
        )}
        <Failure text={error} />
        <p className="st-row">
          <button type="submit" className="st-btn" disabled={busy}>{challengeId === null ? 'Kod gönder' : 'Doğrula'}</button>
          {challengeId === null ? null : <button type="button" className="st-link" disabled={busy} onClick={() => void request()}>Yeni kod</button>}
          <button type="button" className="st-link" onClick={() => onEnd(false)}>Vazgeç</button>
        </p>
      </form>
    </dialog>
  );
}

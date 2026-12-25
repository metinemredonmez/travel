'use client';
// Ödeme bilgisi (LED-04): IBAN şifreli saklanır, sahibine bile maskeli döner; planda yalnız ona borcu olan kişi görür. Özellik
// kapalıyken bölüm gizlenmez, nedeni yazar (U-26).
import { type FormEvent, useCallback, useState } from 'react';
import { cleanIban, ibanLooksRight } from '../../../../lib/account';
import { api, type Result } from '../../../../lib/api';
import { formatDate } from '../../../../lib/places';
import { Confirm, Failure, fieldsOf, Pending, useAction, useLoad } from '../../../site/async';
import { useReauth } from '../../../site/reauth';
import { useAccount } from '../account-frame';

export function Payout({ open }: { open: boolean }) {
  return (
    <section className="st-card" aria-labelledby="iban">
      <h2 id="iban">IBAN</h2>
      {open ? <Iban /> : <p className="st-note">IBAN kaydetme şu an kapalı. Hesaplaşırken IBAN’ını planındaki kişilere kendin iletebilirsin.</p>}
    </section>
  );
}

function Iban() {
  const { user } = useAccount();
  const { confirm, dialog } = useReauth(user.email);
  const { busy, error, run } = useAction();
  const [wrong, setWrong] = useState(false);
  // Kayıt yoksa sunucu 404 döner; bu bir hata değildir.
  const load = useCallback(async () => {
    const r = await api.payoutInfo();
    return !r.ok && r.status === 404 ? ({ ok: true, status: 200, data: { info: null } } as const) : r.ok ? { ...r, data: { info: r.data } } : r;
  }, []);
  const info = useLoad<{ info: Awaited<ReturnType<typeof api.payoutInfo>> extends Result<infer T> ? T | null : never }>(load);
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const iban = cleanIban(fieldsOf(form)('iban'));
    setWrong(!ibanLooksRight(iban));
    if (!ibanLooksRight(iban)) return;
    if (!(await run(() => confirm(() => api.savePayoutInfo(iban)))).ok) return;
    form.reset();
    await info.reload();
  };
  const remove = async () => { if ((await run(() => api.deletePayoutInfo())).ok) await info.reload(); };
  return (
    <>
      <p className="st-small st-muted">Planlarında yalnız sana borcu olan kişi görür. Para bu siteden geçmez; herkes kendi bankasından gönderir.</p>
      <Pending of={info}>
        {({ info: current }) => (
          <>
            {current === null ? null : (
              <div className="st-row st-between">
                <span><span className="st-iban">{current.ibanMasked}</span> <span className="st-small st-muted">{formatDate(current.updatedAt)}</span></span>
                <Confirm label="Sil" name="IBAN’ı sil" question="IBAN silinsin mi?" yes="Sil" busy={busy} onYes={() => void remove()} />
              </div>
            )}
            <form className="st-tight" onSubmit={(e) => void save(e)}>
              <label className="st-field"><span className="st-label">{current === null ? 'IBAN' : 'Yeni IBAN'}</span>
                <input name="iban" required minLength={26} maxLength={40} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="TR00 0000 0000 0000 0000 0000 00" />
              </label>
              <p><button type="submit" className="st-btn" disabled={busy}>Kaydet</button></p>
            </form>
          </>
        )}
      </Pending>
      <Failure text={wrong ? 'Bu IBAN geçerli değil. TR ile başlayan 26 karakteri kontrol et.' : error} />
      {dialog}
    </>
  );
}

'use client';
// Tercihler ve izinler (ACC-06; G-02 kişisel AI anahtarı). İzinler ayrı ayrı verilir; kayıt sunucuda zaman damgasıyla saklanır.
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { CONSENT_KEY } from '../../../../lib/account';
import { api } from '../../../../lib/api';
import { Failure, fieldsOf, useAction } from '../../../site/async';
import { useSession } from '../../../site/me';
import { useAccount } from '../account-frame';

export function Preferences({ noticeVersion }: { noticeVersion: string }) {
  const { user } = useAccount();
  const { reload } = useSession();
  const ai = useAction();
  const consents = useAction();
  const [saved, setSaved] = useState<'ai' | 'consents' | null>(null);
  const saveAi = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaved(null);
    const aiEnabled = fieldsOf(e.currentTarget)('ai') === 'on';
    if (!(await ai.run(() => api.updateMe({ aiEnabled }))).ok) return;
    setSaved('ai');
    await reload();
  };
  const saveConsents = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaved(null);
    const form = fieldsOf(e.currentTarget);
    const body = { analytics: form('analytics') === 'on', marketingEmail: form('marketing') === 'on', privacyNoticeVersion: noticeVersion };
    if (!(await consents.run(() => api.saveConsents(body))).ok) return;
    // Karar burada verildi: izin çubuğu bu tarayıcıda yeniden sormaz.
    try { localStorage.setItem(CONSENT_KEY, user.id); } catch { /* Depolama kapalı. */ }
    setSaved('consents');
    await reload();
  };
  const done = <span role="status" className="st-muted">Kaydedildi.</span>;
  return (
    <>
      <form className="st-card" onSubmit={(e) => void saveAi(e)}>
        <h2>Yapay zekâ</h2>
        <label className="st-check"><input name="ai" type="checkbox" defaultChecked={user.aiEnabled} /> Yazdığım cümleler yapay zekâyla okunabilsin</label>
        <p className="st-small st-muted">Kapatırsan cümleyle arama ve plan anlatımı çalışmaz; aramayı formdan yaparsın. Planları her durumda kurallarımız hazırlar, yapay zekâ yalnız anlatır.</p>
        <Failure text={ai.error} />
        <p className="st-row"><button type="submit" className="st-btn" disabled={ai.busy}>Kaydet</button>{saved === 'ai' ? done : null}</p>
      </form>
      <form className="st-card" onSubmit={(e) => void saveConsents(e)}>
        <h2>İzinler</h2>
        <label className="st-check"><input name="analytics" type="checkbox" defaultChecked={user.consents.analytics} /> Hangi özellikleri kullandığım kaydedilebilir</label>
        <p className="st-small st-muted">Adın ve e-postan yazılmaz. İzni kaldırınca o güne kadarki kayıtların da silinir.</p>
        <label className="st-check"><input name="marketing" type="checkbox" defaultChecked={user.consents.marketingEmail} /> Kampanya ve yenilik e-postası almak istiyorum</label>
        <p className="st-small st-muted">Giriş kodu ve plan bildirimleri buna bağlı değildir. Ayrıntı: <Link href="/aydinlatma">Aydınlatma metni (taslak)</Link></p>
        <Failure text={consents.error} />
        <p className="st-row"><button type="submit" className="st-btn" disabled={consents.busy}>Kaydet</button>{saved === 'consents' ? done : null}</p>
      </form>
    </>
  );
}

'use client';
// Ana sayfadaki cümle kutusu (AI-01). Cümle adrese yazılmaz (kişisel bilgi içerebilir, DAT): sekme deposuyla arama
// sayfasına geçer ve orada bir kez okunur.
import { useRouter } from 'next/navigation';
import type { FormEvent } from 'react';
import { SENTENCE_KEY } from '../../lib/radar';

export function SentenceBox() {
  const router = useRouter();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const value = new FormData(e.currentTarget).get('sentence');
    if (typeof value !== 'string' || value.trim() === '') return;
    try {
      sessionStorage.setItem(SENTENCE_KEY, value.trim());
    } catch {
      // Depolama kapalı: arama sayfası boş kutuyla açılır.
    }
    router.push('/radar');
  };
  return (
    <form className="st-tight" onSubmit={submit}>
      <label htmlFor="sentence" className="st-muted">Aklındakini bir cümleyle yaz</label>
      <div className="st-row">
        <input id="sentence" name="sentence" className="st-grow" maxLength={500} required placeholder="Kadıköy’den 2 saat, 4 kişi, göl kenarı, köpek de geliyor" />
        <button type="submit" className="st-btn">Yorumla</button>
      </div>
    </form>
  );
}

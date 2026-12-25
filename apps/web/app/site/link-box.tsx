'use client';
// Paylaşılacak bağlantı: seçilebilir alan, kopyalama ve WhatsApp. Gönderimi her zaman kişi yapar.
import { useRef, useState } from 'react';

export function LinkBox({ url, text }: { url: string; text: string }) {
  const field = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState<string | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setNote('Bağlantı kopyalandı.');
    } catch {
      field.current?.select();
      setNote('Kopyalanamadı; seçili bağlantıyı elle kopyala.');
    }
  };
  return (
    <>
      <div className="st-row">
        <input ref={field} className="st-grow" readOnly aria-label="Bağlantı" value={url} onFocus={(e) => e.currentTarget.select()} />
        <button type="button" className="st-btn" onClick={() => void copy()}>Kopyala</button>
        <a className="st-btn st-quiet" href={`https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`} target="_blank" rel="noopener noreferrer">WhatsApp<span className="st-hidden"> ile gönder (yeni sekmede açılır)</span></a>
      </div>
      <p role="status" className={note ? 'st-small' : 'st-hidden'}>{note ?? ''}</p>
    </>
  );
}

// Başvurunun adımları: kişi nerede olduğunu ve sırada ne olduğunu her ekranda aynı yerden görür.
import { LocalPicture } from '@travel/auth-layout';
import type { ReactNode } from 'react';

const STEPS = [
  { title: 'Tesisini seç', text: 'Listedeyse seç, değilse adını ve yerini yaz.' },
  { title: 'Belgeni yükle', text: 'Yetkini gösteren bir belgenin fotoğrafı yeter.' },
  { title: 'Ekibimiz incelesin', text: 'Belgeyi ve tesisin resmî numarasını kontrol ederiz.' },
  { title: 'Tesisini yönet', text: 'Bilgilerini, fotoğraflarını ve ekibini buradan düzenle.' },
] as const;

/** `at`: içinde olunan adım (0'dan başlar); verilmezse yalnız sıra anlatılır, geniş ekranda yan yana. */
export function Steps({ at }: { at?: number }): ReactNode {
  return (
    <section className="st-card" aria-labelledby="adimlar">
      <h2 id="adimlar">Nasıl ilerler?</h2>
      <ol className={at === undefined ? 'st-steps st-across' : 'st-steps'}>
        {STEPS.map((s, i) => (
          <li key={s.title} aria-current={i === at ? 'step' : undefined} className={at !== undefined && i < at ? 'st-past' : undefined}>
            <span>{s.title}{at !== undefined && i < at ? <span className="st-hidden"> (tamam)</span> : null}</span>
            <span className="st-small st-muted">{s.text}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Tanıtım: giriş yapmamış kişi ve henüz başvurusu olmayan üye aynı metni görür; yalnız düğme değişir. */
export function Intro({ children }: { children: ReactNode }): ReactNode {
  return (
    <div className="st-stack">
      <section className="st-hero" aria-labelledby="tanitim">
        <LocalPicture photo="kapida-bavul" lang="tr" sizes="(min-width: 72rem) 68rem, 100vw" />
        <h2 id="tanitim">Tesisin kendi elinde olsun</h2>
        <p>Bilgisi, fotoğrafı ve sezonu doğru görünsün; ziyaretçi sana doğrudan ulaşsın. Başvuru ücretsiz, rezervasyon ve ödeme yine senin kanalından yapılır.</p>
        <p className="st-hero-act">{children}</p>
      </section>
      <Steps />
    </div>
  );
}

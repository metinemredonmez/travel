'use client';
// Site kabuğu (G-50): atlama bağlantısı, üst çubuk, ana gezinme, `main`, alt bilgi (D-02). Bütün site sayfaları ile
// bulunamadı ve hata sayfaları bunun içindedir; giriş sayfaları kendi kalıbındadır (auth-page.tsx).
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { loginHref } from '../../lib/next-path';
import '../auth-tokens.css';
import { MeProvider, useSession } from './me';
import './site.css';
import { ThemeButton } from './theme-button';

const NAV = [
  { href: '/radar', label: 'Plan bul' },
  { href: '/tesisler', label: 'Tesisler' },
  { href: '/planlar', label: 'Planlarım' },
] as const;

function Account() {
  const { me, signOut } = useSession();
  const path = usePathname();
  const router = useRouter();
  const menu = useRef<HTMLDetailsElement>(null);
  const [failed, setFailed] = useState(false);
  // Sayfa değişince ve dışarı tıklanınca menü kapanır.
  useEffect(() => {
    if (menu.current) menu.current.open = false;
  }, [path]);
  useEffect(() => {
    const close = (e: Event) => {
      if (menu.current && !menu.current.contains(e.target as Node)) menu.current.open = false;
    };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);
  if (me.status === 'loading') return <span className="st-account" aria-hidden />;
  if (me.status === 'guest') return <Link className="st-link st-account" href={loginHref(path)}>Giriş yap</Link>;
  return (
    <details className="st-menu st-account" ref={menu} onKeyDown={(e) => { if (e.key === 'Escape' && menu.current) menu.current.open = false; }}>
      <summary><span>{me.user.displayName ?? me.user.email}</span></summary>
      <div className="st-menu-panel">
        <Link href="/radar#aramalarim">Aramalarım</Link>
        <button type="button" onClick={() => void signOut().then((ok) => { setFailed(!ok); if (ok) router.push('/'); })}>Çıkış yap</button>
        {failed ? <p role="alert" className="st-error st-small">Çıkış yapılamadı. Yeniden dene.</p> : null}
      </div>
    </details>
  );
}

function Header() {
  const path = usePathname();
  return (
    <header className="st-header">
      <div className="st-wrap">
        <Link className="st-brand" href="/"><span className="st-mark" aria-hidden>b</span>birezerve</Link>
        <nav className="st-nav" aria-label="Ana gezinme">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} aria-current={path === n.href || path.startsWith(`${n.href}/`) ? 'page' : undefined}>{n.label}</Link>
          ))}
        </nav>
        <Account />
      </div>
    </header>
  );
}

export function SiteShell({ children }: { children: ReactNode }) {
  return (
    <MeProvider>
      <div className="tr-auth site">
        <a className="st-skip" href="#icerik">İçeriğe geç</a>
        <Header />
        <main id="icerik" tabIndex={-1} className="st-main"><div className="st-wrap st-stack">{children}</div></main>
        <footer className="st-footer">
          <div className="st-wrap">
            <p>Fiyatlar tahminidir. Rezervasyon ve ödeme tesisin ya da iş ortağının kendi kanalından yapılır.</p>
            <Link href="/gizlilik">Gizlilik</Link>
            <Link href="/kosullar">Hizmet sözleşmesi</Link>
            <ThemeButton />
          </div>
        </footer>
      </div>
    </MeProvider>
  );
}

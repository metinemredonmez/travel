'use client';
// Site kabuğu (G-50): atlama bağlantısı, üst çubuk, ana gezinme, `main`, alt bilgi (D-02). Bütün site sayfaları ile
// bulunamadı ve hata sayfaları bunun içindedir; giriş sayfaları kendi kalıbındadır (auth-page.tsx).
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { loginHref } from '../../lib/next-path';
import '../auth-tokens.css';
import { badgeText } from '../../lib/notices';
import { ClosingNotice } from './closing-notice';
import { ConsentBar } from './consent-bar';
import { MeProvider, useSession } from './me';
import './site.css';
import { ThemeButton } from './theme-button';

const NAV = [
  { href: '/radar', label: 'Plan bul' },
  { href: '/tesisler', label: 'Tesisler' },
  { href: '/planlar', label: 'Planlarım' },
] as const;

function Account({ business }: { business: boolean }) {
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
        <Link href="/hesap">Hesabım</Link>
        <Link href="/radar#aramalarim">Aramalarım</Link>
        {business ? <Link href="/isletme">İşletme paneli</Link> : null}
        <button type="button" onClick={() => void signOut().then((ok) => { setFailed(!ok); if (ok) router.push('/'); })}>Çıkış yap</button>
        {failed ? <p role="alert" className="st-error st-small">Çıkış yapılamadı. Yeniden dene.</p> : null}
      </div>
    </details>
  );
}

/** Okunmamış sayısı girişte ve sayfa değişince (en çok dakikada bir) yenilenir. Misafirde de bildirim olur (NOT-01). */
function Bell() {
  const { me, unread, reloadUnread } = useSession();
  const path = usePathname();
  const at = useRef(Date.now());
  useEffect(() => {
    if (Date.now() - at.current < 60_000) return;
    at.current = Date.now();
    void reloadUnread();
  }, [path, reloadUnread]);
  if (me.status !== 'user' && unread === 0) return null;
  return (
    <Link className="st-link st-bell" href="/bildirimler" aria-label={unread === 0 ? 'Bildirimler' : `Bildirimler, ${badgeText(unread)} okunmamış`}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false">
        <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" /><path d="M10 21h4" />
      </svg>
      {unread === 0 ? null : <span className="st-badge" aria-hidden>{badgeText(unread)}</span>}
    </Link>
  );
}

function Header({ business }: { business: boolean }) {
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
        <Bell />
        <Account business={business} />
      </div>
    </header>
  );
}

/** `business`: işletme paneli açık (G-107); bağlantıları yalnız o zaman görünür. */
export function SiteShell({ children, business = false }: { children: ReactNode; business?: boolean }) {
  return (
    <MeProvider>
      <div className="tr-auth site">
        <a className="st-skip" href="#icerik">İçeriğe geç</a>
        <Header business={business} />
        <main id="icerik" tabIndex={-1} className="st-main"><div className="st-wrap st-stack"><ClosingNotice />{children}</div></main>
        <footer className="st-footer">
          <div className="st-wrap">
            <p>Fiyatlar tahminidir. Rezervasyon ve ödeme tesisin ya da iş ortağının kendi kanalından yapılır.</p>
            <Link href="/nasil-calisir">Nasıl çalışır</Link>
            <Link href="/bolgeler">Bölgeler</Link>
            <Link href="/aydinlatma">Aydınlatma</Link>
            <Link href="/gizlilik">Gizlilik</Link>
            <Link href="/cerezler">Çerezler</Link>
            <Link href="/kosullar">Hizmet sözleşmesi</Link>
            <Link href="/iletisim">İletişim</Link>
            {business ? <Link href="/isletme">Tesisini ekle</Link> : null}
            <ThemeButton />
          </div>
        </footer>
        <ConsentBar />
      </div>
    </MeProvider>
  );
}

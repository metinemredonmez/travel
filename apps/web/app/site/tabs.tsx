'use client';
// Bölüm sekmeleri (plan, hesap). Dar ekranda çubuk yana kayar; seçili sekme açılışta ve bölüm değişince görünür alana gelir.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';

export function Tabs({ label, base, sections }: { label: string; base: string; sections: readonly (readonly [href: string, label: string])[] }) {
  const path = usePathname();
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    const active = bar.current?.querySelector('[aria-current=page]')?.getBoundingClientRect();
    if (!bar.current || !active) return;
    const box = bar.current.getBoundingClientRect();
    // Yalnız çubuk kayar; sayfa dikeyde yerinde kalır.
    bar.current.scrollLeft += active.left - box.left - (box.width - active.width) / 2;
  }, [path]);
  return (
    <nav ref={bar} className="st-tabs" aria-label={label}>
      {sections.map(([href, name]) => <Link key={href} href={`${base}${href}`} scroll={false} aria-current={path === `${base}${href}` ? 'page' : undefined}>{name}</Link>)}
    </nav>
  );
}

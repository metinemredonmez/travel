'use client';
// Kaydedilmemiş bilgiyle çıkış (D7-02): panel içindeki geçişte kendi penceremiz, sekmeyi kapatma ve yenilemede
// tarayıcının sorusu açılır. Başka bir sayfaya tarayıcının geri düğmesiyle dönüş sorulmaz (yönlendirici izin vermez).
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { allowLeave, leave, setLeaveGuard } from '@/lib/leave';
import { useCatalog } from './hooks';
import { ConfirmDialog } from './ui';

export function LeaveGuard({ unsaved }: { unsaved: boolean }) {
  const { t } = useCatalog();
  const [go, setGo] = useState<(() => void) | null>(null);
  useEffect(() => {
    if (!unsaved) return;
    const release = setLeaveGuard((next) => setGo(() => next));
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => {
      release();
      window.removeEventListener('beforeunload', warn);
    };
  }, [unsaved]);
  if (go === null) return null;
  return (
    <ConfirmDialog
      title={t.leave.title} body={<p>{t.leave.body}</p>} confirm={t.leave.confirm} danger busy={false} failure={null} onClose={() => setGo(null)}
      onConfirm={() => {
        setGo(null);
        allowLeave();
        go();
      }}
    />
  );
}

/** Panel içi bağlantı: kaydedilmemiş bilgi varsa önce sorulur. */
export function GuardedLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  const router = useRouter();
  return (
    <Link
      href={href} {...(className === undefined ? {} : { className })}
      onNavigate={(e) => {
        e.preventDefault();
        leave(() => router.push(href));
      }}
    >
      {children}
    </Link>
  );
}

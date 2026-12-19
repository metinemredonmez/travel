'use client';
// 404 (api-admin bilinmeyen adreste bu sayfayı 404 durumuyla verir). Kabuğun dışında: oturum okunmaz.
import Link from 'next/link';
import { secondaryButton } from '@/components/buttons';
import { useI18n } from '@/lib/i18n';

export default function NotFound() {
  const { m } = useI18n();
  return (
    <main className="flex min-h-screen items-center justify-center bg-fu-page p-6">
      <section className="w-full max-w-sm rounded-fu-lg bg-fu-surface p-8 shadow-fu-card">
        <h1 className="mb-2 text-xl font-medium text-fu-ink">{m.notFound.title}</h1>
        <p className="mb-6 text-sm text-fu-body">{m.notFound.body}</p>
        <Link className={secondaryButton} href="/">{m.notFound.back}</Link>
      </section>
    </main>
  );
}

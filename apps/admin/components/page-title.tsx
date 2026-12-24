'use client';
// Tarayıcı sekmesinin başlığı (A-D1): sayfanın adı ve marka, seçili dilde. React <title>'ı <head>'e taşır; ön render
// HTML'inde de Türkçe adıyla bulunur. Kayıt adı yazılmaz: sekme başlığı geçmişte ve ekran paylaşımında görünür.
import { usePathname } from 'next/navigation';
import { useI18n } from '@/lib/i18n';
import { navForPath } from '@/lib/nav';

export function PageTitle() {
  const { m } = useI18n();
  const entry = navForPath(usePathname() ?? '');
  return <title>{entry === undefined ? m.brand : `${m.nav[entry.id]} · ${m.brand}`}</title>;
}

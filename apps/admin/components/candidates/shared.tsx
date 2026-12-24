'use client';
// A-22 Aday tesisler ekranının ortak parçaları (ADM-17): tür kodunun okunur adı, kaynak bilgisi, dış bağlantı.
import { useCatalog } from '@/components/catalog/hooks';
import { Card, Icons } from '@/components/ingot/shell/kit';
import type { ImportSource } from '@/lib/api';
import { webAddress } from '@/lib/candidates';

/** Kaynağın tür kodu: bilinenin adı, ötekiler kodun kendisi (kaynak yeni tür ekleyebilir). */
export function useCodeName() {
  const { t } = useCatalog();
  return (code: string): string => t.candidates.codeNames[code] ?? code.replace(/_/g, ' ');
}

/** 0–1 arası puan → `%87` (Türkçe) ya da `87%`. */
export function usePercent() {
  const { lang, number } = useCatalog();
  return (v: number): string => (lang === 'tr' ? `%${number(Math.round(v * 100))}` : `${number(Math.round(v * 100))}%`);
}

const LINK = 'text-fu-accent-text hover:underline';

/** Dış verideki adres: yalnız http(s) bağlantı olur, yönlendiren bilgisi gönderilmez. */
export function OuterLink({ url }: { url: string | null }) {
  const href = webAddress(url);
  if (href === null) return url === null ? null : <span className="break-all">{url}</span>;
  return <a className={`break-all ${LINK}`} href={href} target="_blank" rel="noopener noreferrer">{url}</a>;
}

export function SourceCard({ sources }: { sources: readonly ImportSource[] }) {
  const { t, number, day } = useCatalog();
  const p = t.candidates.source;
  return (
    <div className="mb-4 flex flex-col gap-3">
      {sources.map((s) => (
        <Card key={s.code}>
          <div className="flex items-start gap-3">
            <Icons.Database size={18} />
            <div className="flex flex-col gap-1 text-sm">
              <span className="text-fu-ink">{s.name}</span>
              <span className="text-fu-body" role={s.release === null ? 'status' : undefined}>{s.release === null ? p.none : p.loaded(number(s.placeCount), s.release, s.loadedAt === null ? '' : day(s.loadedAt))}</span>
              <span className="ig-muted text-xs">{p.license}: <a className={LINK} href={webAddress(s.licenseUrl) ?? undefined} target="_blank" rel="noopener noreferrer">{s.license}</a> · {p.attribution}</span>
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
}

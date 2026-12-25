'use client';
// Gönderimler sekmelerinin ortak parçası.
import { Icons } from '@/components/ingot/shell/kit';
import { useI18n } from '@/lib/i18n';

export function CsvButton({ rows, onClick }: { rows: readonly unknown[]; onClick: () => void }) {
  const { m } = useI18n();
  return (
    <button className="ig-btn" disabled={rows.length === 0} onClick={onClick}>
      <Icons.Download size={16} />
      {m.ops.exportCsv}
    </button>
  );
}

'use client';
// A-08 ortak parçalar: destek kaydı numarası, onay kutusu ve gerekçe kuralı (ADM-08).
import { useCatalog } from '@/components/catalog/hooks';
import { type ReasonInput, TextField } from '@/components/catalog/ui';
import { REASON, TICKET_MAX, ticketOk } from '@/lib/support';

export function useReason(): ReasonInput {
  const { t } = useCatalog();
  return { label: t.support.reason, hint: t.support.reasonHint, required: true, ...REASON };
}

export function TicketField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useCatalog();
  const p = t.support;
  return <TextField label={p.ticket} required maxLength={TICKET_MAX} value={value} onChange={onChange} hint={p.ticketHint} error={value.trim() !== '' && !ticketOk(value) ? p.ticketBad : undefined} />;
}

export function CheckLine({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: string }) {
  return (
    <label className="flex items-start gap-2 text-sm text-fu-ink">
      <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--ig-accent)]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

'use client';
// Tesis seçimi: ada göre sunucuda arar, seçilen tesis tek satırda görünür. Süzgeçte ve yükleme formunda kullanılır.
import { useCallback, useState } from 'react';
import { Icons } from '@/components/ingot/shell/kit';
import { api } from '@/lib/api';
import { useCatalog, useLoad } from './hooks';
import { useSearchText } from './place-list';
import { TextField } from './ui';

export interface PickedPlace {
  id: string;
  name: string;
}

export function PlacePicker({ value, onChange, error, required }: { value: PickedPlace | null; onChange: (p: PickedPlace | null) => void; error?: string | undefined; required?: boolean }) {
  const { t } = useCatalog();
  const p = t.picker;
  const [text, setText] = useState('');
  const q = useSearchText(text);
  const load = useCallback(async () => (await api.places({ q, sort: 'name' })).items.slice(0, 8), [q]);
  const { data, error: failed } = useLoad(q === '' || value !== null ? null : load);
  if (value !== null) {
    return (
      <div className="ig-label">
        {p.label}
        <span className="flex h-[34px] items-center gap-2 text-sm text-fu-ink">
          {value.name}
          <button type="button" className="ig-ghost" aria-label={p.clear} title={p.clear} onClick={() => { setText(''); onChange(null); }}><Icons.X size={14} /></button>
        </span>
      </div>
    );
  }
  return (
    <div className="flex min-w-60 flex-col gap-2">
      <TextField label={p.label} required={required ?? false} value={text} maxLength={60} placeholder={p.hint} onChange={setText} error={error} />
      {q !== '' && (
        <div className="flex flex-col rounded-fu-md border border-fu-line" role="listbox" aria-label={p.results}>
          {failed !== null && <p className="px-3 py-2 text-xs text-fu-negative-text">{p.failed}</p>}
          {failed === null && data === null && <p className="ig-muted px-3 py-2 text-xs">{p.searching}</p>}
          {data?.length === 0 && <p className="ig-muted px-3 py-2 text-xs">{p.none}</p>}
          {data?.map((x) => (
            <button key={x.id} type="button" role="option" aria-selected={false} className="px-3 py-2 text-left text-sm text-fu-ink hover:bg-fu-hover" onClick={() => onChange({ id: x.id, name: x.name })}>
              {x.name} <span className="ig-muted text-xs">{x.district}, {x.province}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

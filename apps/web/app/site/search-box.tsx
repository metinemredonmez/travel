'use client';
// Yazdıkça arayan seçim kutusu (ilçe, tesis): ok tuşları, Enter ve Escape ile kullanılır. Geç gelen eski yanıt yok sayılır.
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import type { Result } from '../../lib/api';
import { problemText } from '../../lib/problems';

export function SearchBox<T extends { id: string }>({ label, list, placeholder, empty, search, view, onChoose, invalid = false }: {
  label: string; list: string; placeholder: string; empty: string;
  /** Sabit olmalı (modül düzeyi ya da useCallback). */
  search: (q: string) => Promise<Result<{ items: T[] }>>;
  view: (item: T) => string; onChoose: (item: T) => void; invalid?: boolean;
}) {
  const id = useId();
  const [text, setText] = useState('');
  const [items, setItems] = useState<T[] | null>(null);
  const [active, setActive] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const latest = useRef(0);
  useEffect(() => {
    const q = text.trim();
    const turn = ++latest.current;
    setNote(null);
    if (q.length < 2) return setItems(null);
    const timer = setTimeout(() => {
      void search(q).then((r) => {
        if (turn !== latest.current) return;
        setActive(0);
        setItems(r.ok ? r.data.items : null);
        setNote(r.ok ? (r.data.items.length === 0 ? empty : null) : problemText(r.problem, r.retryAfter));
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [text, search, empty]);
  const choose = (item: T) => { onChoose(item); setText(''); setItems(null); };
  const keys = (e: KeyboardEvent) => {
    if (items === null || items.length === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const item = items[active];
      if (item) choose(item);
    } else if (e.key === 'Escape') setItems(null);
  };
  const open = items !== null && items.length > 0;
  return (
    <>
      <div className="st-combo">
        <input
          id={`${id}-q`}
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-controls={open ? `${id}-list` : undefined}
          aria-autocomplete="list"
          aria-activedescendant={open ? `${id}-${active}` : undefined}
          aria-invalid={invalid ? true : undefined}
          autoComplete="off"
          maxLength={60}
          placeholder={placeholder}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={keys}
        />
        {open ? (
          <ul className="st-options" id={`${id}-list`} role="listbox" aria-label={list}>
            {items.map((item, i) => <li key={item.id} id={`${id}-${i}`} role="option" aria-selected={i === active} onClick={() => choose(item)}>{view(item)}</li>)}
          </ul>
        ) : null}
      </div>
      {note === null ? null : <p className="st-small st-muted" role="status">{note}</p>}
    </>
  );
}

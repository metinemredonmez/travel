'use client';
// Tesisin alt kayıtlarının (birim, aktivite, sezon, iletişim) ortak sekmesi: tablo, kalıcı adresli çekmece, ekleme,
// silme onayı ve CSV. Kayda özel olan yalnız sütunlar ve formdur.
import { type ReactNode, useState } from 'react';
import { type Column, DataTable, Drawer, Icons, useToast } from '@/components/ingot/shell/kit';
import { downloadCsv } from '@/lib/csv';
import { type Draft, type PlaceTabProps, useCatalog, useLoad, useWrite, type WriteFailure } from './hooks';
import { Conflicts, ConfirmDialog, CsvButton, EmptyState, FailureText, Form, Loading, LoadError } from './ui';

export interface ItemText {
  title: string;
  lead: string;
  add: string;
  edit: string;
  emptyTitle: string;
  emptyText: string;
  removeTitle: string;
  removeBody: (name: string) => string;
}

export interface ItemFormProps<T> {
  item: T | null;
  /** Kaydedilince çekmece kapanır, liste ve tesis yeniden okunur. */
  onSaved: () => void;
  onConflict: () => void;
}

export function ItemsTab<T extends { id: string }>({ place, item, onItem, onChanged, text, load, columns, name, csv, editable, remove, form, view, blocked }: PlaceTabProps & {
  text: ItemText;
  load: () => Promise<T[]>;
  columns: Column<T>[];
  name: (x: T) => string;
  csv: { file: string; header: string[]; row: (x: T) => (string | number | null)[] };
  editable: boolean;
  remove: (x: T) => Promise<void>;
  form: (p: ItemFormProps<T>) => ReactNode;
  /** Yazamayan rol için salt okunur ayrıntı. */
  view: (x: T) => ReactNode;
  /** Ekleme şimdi yapılamıyorsa nedeni (ör. önce birim girilmeli). */
  blocked?: string | undefined;
}) {
  const { t } = useCatalog();
  const toast = useToast();
  const { data: rows, error, reload } = useLoad(load);
  const [removing, setRemoving] = useState<T | null>(null);
  const write = useWrite(() => reload(true));
  const writable = editable && place.status !== 'archived';
  const open = rows?.find((x) => x.id === item) ?? null;
  const adding = item === 'yeni' && writable && blocked === undefined;
  const close = () => onItem();
  const saved = () => {
    close();
    void reload(true);
    onChanged();
    toast(t.saved);
  };
  const add = writable && blocked === undefined && (
    <button type="button" className="ig-primary" onClick={() => onItem('yeni')}>
      <Icons.Plus size={16} />
      {text.add}
    </button>
  );

  if (error !== null && rows === null) return <LoadError error={error} onRetry={() => void reload()} />;
  if (rows === null) return <Loading />;
  return (
    <>
      <p className="mb-3 max-w-prose text-sm text-fu-body">{text.lead}</p>
      {writable && blocked !== undefined && <p className="mb-3 text-sm text-fu-muted" role="note">{blocked}</p>}
      {rows.length === 0 ? (
        <EmptyState title={text.emptyTitle} text={text.emptyText} action={add} />
      ) : (
        <DataTable<T>
          title={text.title} rows={rows} columns={columns} pageSize={20} searchText={name} onRowClick={(x) => onItem(x.id)}
          toolbar={
            <>
              <CsvButton disabled={false} onClick={() => downloadCsv(csv.file, csv.header, rows.map(csv.row))} />
              {add}
            </>
          }
        />
      )}
      {adding && (
        <Drawer title={text.add} sub={place.name} onClose={close}>
          {form({ item: null, onSaved: saved, onConflict: () => void reload(true) })}
        </Drawer>
      )}
      {open !== null && removing === null && (
        <Drawer
          title={writable ? text.edit : name(open)} sub={place.name} onClose={close}
          footer={writable && <button type="button" className="ig-btn ig-danger" onClick={() => { write.clear(); setRemoving(open); }}><Icons.Trash size={15} />{t.remove}</button>}
        >
          {writable ? form({ item: open, onSaved: saved, onConflict: () => void reload(true) }) : view(open)}
        </Drawer>
      )}
      {removing !== null && (
        <ConfirmDialog
          title={text.removeTitle} body={<p>{text.removeBody(name(removing))}</p>} confirm={t.remove} danger busy={write.busy} failure={write.failure} onClose={() => setRemoving(null)}
          onConfirm={() => {
            // Sürüm, son okunan satırdan: çakışmada liste yenilenir, ikinci deneme güncel sürümle gider.
            const current = rows.find((x) => x.id === removing.id) ?? removing;
            void write.run(() => remove(current)).then((ok) => {
              if (!ok) return;
              setRemoving(null);
              onItem();
              void reload(true);
              onChanged();
              toast(t.removed);
            });
          }}
        />
      )}
    </>
  );
}

/**
 * Çekmecedeki formun gövdesi: Enter ile gönderim, çakışma seçimi, hata özeti ve kaydet düğmesi.
 * `blocked`: gönderim şimdi anlamsız (değişiklik yok, alan hatalı); girişler açık kalır.
 */
export function ItemForm<T extends object>({ onSubmit, busy, blocked = false, failure, known, draft, labels, submit, children }: {
  onSubmit: () => void; busy: boolean; blocked?: boolean; failure: WriteFailure | null; known: (pointer: string) => boolean; draft?: Draft<T>; labels?: Record<string, string>; submit?: string; children: ReactNode;
}) {
  const { t } = useCatalog();
  const stop = blocked || (draft?.conflicts.length ?? 0) > 0;
  return (
    <Form onSubmit={() => { if (!stop) onSubmit(); }} busy={busy} failure={failure} className="flex flex-col gap-4">
      {children}
      <FailureText failure={failure} known={known} />
      {draft && <Conflicts draft={draft} {...(labels === undefined ? {} : { labels })} />}
      <button type="submit" className="ig-primary self-start" disabled={busy || stop}>
        <Icons.Check size={16} />
        {submit ?? t.save}
      </button>
    </Form>
  );
}

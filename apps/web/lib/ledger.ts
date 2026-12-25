// Masraf ve hesaplaşma ekranlarının saf kuralları (LED-01…07). Payları ve borçları sunucu hesaplar; burada yalnız form
// okunur ve kimin hangi düğmeyi göreceği seçilir. Platform para tutmaz ve aktarmaz (LED-03, İL-03).
import type { Schemas } from '@travel/contract';
import { formatKurus } from './places.ts';
import { parseMoney } from './trips.ts';

export type Expense = Schemas['Expense'];
export type Category = Expense['category'];
export type SplitType = Expense['splitType'];
export type Transfer = Schemas['Transfer'];
export type TransferStatus = Transfer['status'];
export type TransferAct = Schemas['SettlementLinkActionInput']['action'];

export const CATEGORY_LABELS: Record<Category, string> = {
  accommodation: 'Konaklama', food: 'Yeme içme', groceries: 'Market', fuel: 'Yakıt', activity: 'Aktivite', transport: 'Ulaşım', other: 'Diğer',
};
export const SPLIT_LABELS: Record<SplitType, string> = { equal: 'Eşit böl', shares: 'Paya göre', exact: 'Tutarları yaz' };
export const TRANSFER_LABELS: Record<TransferStatus, string> = {
  marked_sent: 'Gönderdi, onay bekliyor', confirmed: 'Alındı', disputed: 'Alınmadı denildi', cancelled: 'Geri alındı',
};
export const TRANSFER_ACTS: Record<TransferAct, string> = { confirm: 'Aldım', dispute: 'Almadım', cancel: 'Geri al', 'mark-sent': 'Yeniden gönderdim' };

/** Taraf ve duruma göre yapılabilecekler (PRD Ek A.2, A.3). `confirmed` ve `cancelled` son durumdur. */
export function transferActs(status: TransferStatus, side: 'sent' | 'received' | null): TransferAct[] {
  if (side === 'received') return status === 'marked_sent' ? ['confirm', 'dispute'] : [];
  if (side !== 'sent') return [];
  return status === 'marked_sent' ? ['cancel'] : status === 'disputed' ? ['mark-sent', 'cancel'] : [];
}

/**
 * Önerilen tutardan açık gönderimler düşülür: aynı borç iki kez gönderilmesin. "Almadım" denen de açıktır; o kendi satırından
 * "Yeniden gönderdim" ya da "Geri al" ile sürer.
 */
export const leftToSend = (amountKurus: number, sent: readonly { amountKurus: number; status: TransferStatus }[]): number =>
  Math.max(0, amountKurus - sent.reduce((n, t) => n + (t.status === 'marked_sent' || t.status === 'disputed' ? t.amountKurus : 0), 0));

/** Net durumun cümlesi: eksi borç, artı alacak. "Bakiye" denmez (İL-03). */
export const netText = (netKurus: number): string =>
  netKurus === 0 ? 'Hesabın kapalı' : netKurus < 0 ? `${formatKurus(-netKurus)} borcun var` : `${formatKurus(netKurus)} alacağın var`;

export interface ExpenseForm {
  description: string;
  amount: string;
  category: string;
  spentOn: string;
  splitType: SplitType;
  /** Bölüşüme giren üyeler ve yazılan değer (paya göre: pay, tutarla: TL). */
  shares: { memberId: string; value: string }[];
  /** Tek ödeyende `value` boş: tutarın tamamı onundur. */
  payers: { memberId: string; value: string }[];
}
type Values = Omit<Schemas['ExpenseInput'], 'payerMemberId' | 'currency'>;
export type Read = { ok: true; body: Values } | { ok: false; error: string };

const sum = (list: { amountKurus: number }[]) => list.reduce((n, x) => n + x.amountKurus, 0);
/** Eksik ya da fazla kalan tutarın cümlesi. */
export function gapText(total: number, given: number): string {
  return given < total ? `${formatKurus(total - given)} eksik` : `${formatKurus(given - total)} fazla`;
}
const isCategory = (v: string): v is Category => Object.hasOwn(CATEGORY_LABELS, v);

/** Formu isteğe çevirir. Toplamlar gönderilmeden denetlenir; son söz sunucunundur. */
export function readExpense(form: ExpenseForm): Read {
  const amountKurus = parseMoney(form.amount);
  if (amountKurus === null) return { ok: false, error: 'Tutarı 1.250,50 biçiminde yaz.' };
  if (!isCategory(form.category)) return { ok: false, error: 'Türünü seç.' };
  if (form.shares.length === 0) return { ok: false, error: 'En az bir kişi seç.' };
  if (form.payers.length === 0) return { ok: false, error: 'Kimin ödediğini seç.' };
  const shares: Schemas['ExpenseShareInput'][] = [];
  for (const s of form.shares) {
    if (form.splitType === 'equal') shares.push({ memberId: s.memberId });
    else if (form.splitType === 'shares') {
      const weight = Number(s.value);
      if (!Number.isInteger(weight) || weight < 1 || weight > 100) return { ok: false, error: 'Pay 1 ile 100 arasında tam sayı olmalı.' };
      shares.push({ memberId: s.memberId, weight });
    } else {
      const part = /^0+(?:,0{1,2})?$/.test(s.value.trim()) ? 0 : parseMoney(s.value);
      if (part === null) return { ok: false, error: 'Her kişinin tutarını yaz.' };
      shares.push({ memberId: s.memberId, amountKurus: part });
    }
  }
  if (form.splitType === 'exact') {
    const given = sum(shares.map((s) => ({ amountKurus: s.amountKurus ?? 0 })));
    if (given !== amountKurus) return { ok: false, error: `Kişilerin tutarları toplamı tutmuyor: ${gapText(amountKurus, given)}.` };
  }
  const payers: Schemas['ExpensePayer'][] = [];
  for (const p of form.payers) {
    const part = form.payers.length === 1 ? amountKurus : parseMoney(p.value);
    if (part === null) return { ok: false, error: 'Her ödeyenin tutarını yaz.' };
    payers.push({ memberId: p.memberId, amountKurus: part });
  }
  if (sum(payers) !== amountKurus) return { ok: false, error: `Ödeyenlerin tutarları toplamı tutmuyor: ${gapText(amountKurus, sum(payers))}.` };
  return { ok: true, body: { description: form.description, amountKurus, category: form.category, spentOn: form.spentOn, splitType: form.splitType, shares, payers } };
}

/** Borç bağlantısının kodu adresin `#` sonrasındadır; sunucuya yalnız istek gövdesinde gider (LED-07, KEY-01). */
export const linkToken = (hash: string): string | null => /^#([A-Za-z0-9_-]{43})$/.exec(hash)?.[1] ?? null;

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type ExpenseForm, gapText, leftToSend, linkToken, netText, readExpense, transferActs } from './ledger.ts';

const plain = (s: string) => s.replace(/\s/g, ' ');
const form = (over: Partial<ExpenseForm> = {}): ExpenseForm => ({
  description: 'Market', amount: '1.250,50', category: 'groceries', spentOn: '2027-05-15', splitType: 'equal',
  shares: [{ memberId: 'a', value: '' }, { memberId: 'b', value: '' }], payers: [{ memberId: 'a', value: '' }], ...over,
});

test('eşit bölüşümde pay ya da tutar gönderilmez; tek ödeyen tutarın tamamını öder (LED-01)', () => {
  const r = readExpense(form());
  assert.ok(r.ok);
  assert.deepEqual(r.body.shares, [{ memberId: 'a' }, { memberId: 'b' }]);
  assert.deepEqual(r.body.payers, [{ memberId: 'a', amountKurus: 125_050 }]);
});

test('paya göre bölüşüm 1–100 tam sayı ister', () => {
  const shares = [{ memberId: 'a', value: '2' }, { memberId: 'b', value: '1' }];
  const r = readExpense(form({ splitType: 'shares', shares }));
  assert.ok(r.ok);
  assert.deepEqual(r.body.shares, [{ memberId: 'a', weight: 2 }, { memberId: 'b', weight: 1 }]);
  for (const value of ['0', '101', '1,5', '']) assert.equal(readExpense(form({ splitType: 'shares', shares: [{ memberId: 'a', value }] })).ok, false, value);
});

test('tutarla bölüşümde toplam tutmazsa ne kadar eksik ya da fazla olduğu yazılır (LED-01 AC2)', () => {
  const exact = (a: string, b: string) => readExpense(form({ splitType: 'exact', shares: [{ memberId: 'a', value: a }, { memberId: 'b', value: b }] }));
  assert.equal(exact('1.000', '250,50').ok, true);
  assert.equal(exact('1250,50', '0').ok, true, 'payı sıfır olabilir');
  const short = exact('1.000', '200');
  assert.ok(!short.ok);
  assert.match(plain(short.error), /₺50,50 eksik/);
  assert.equal(plain(gapText(100, 250)), '₺1,50 fazla');
});

test('birden fazla ödeyenin tutarları toplamı tutmalı (LED-06)', () => {
  const payers = (a: string, b: string) => readExpense(form({ payers: [{ memberId: 'a', value: a }, { memberId: 'b', value: b }] }));
  const ok = payers('1.000', '250,50');
  assert.ok(ok.ok);
  assert.deepEqual(ok.body.payers, [{ memberId: 'a', amountKurus: 100_000 }, { memberId: 'b', amountKurus: 25_050 }]);
  assert.equal(payers('1.000', '1').ok, false);
  assert.equal(payers('1.000', '').ok, false);
});

test('eksik alanlar anlaşılır yazılır', () => {
  assert.equal(readExpense(form({ amount: 'bin' })).ok, false);
  assert.equal(readExpense(form({ shares: [] })).ok, false);
  assert.equal(readExpense(form({ payers: [] })).ok, false);
  assert.equal(readExpense(form({ category: 'toString' })).ok, false);
});

test('"Aldım" yalnız alacaklıda; onaylanan ve geri alınan transferde düğme yok (LED-03)', () => {
  assert.deepEqual(transferActs('marked_sent', 'received'), ['confirm', 'dispute']);
  assert.deepEqual(transferActs('marked_sent', 'sent'), ['cancel']);
  assert.deepEqual(transferActs('disputed', 'sent'), ['mark-sent', 'cancel']);
  assert.deepEqual(transferActs('disputed', 'received'), []);
  for (const s of ['confirmed', 'cancelled'] as const) for (const side of ['sent', 'received', null] as const) assert.deepEqual(transferActs(s, side), []);
  assert.deepEqual(transferActs('marked_sent', null), []);
});

test('onay bekleyen gönderim öneriden düşülür; itiraz edilen düşülmez', () => {
  assert.equal(leftToSend(1000, []), 1000);
  assert.equal(leftToSend(1000, [{ amountKurus: 400, status: 'marked_sent' }, { amountKurus: 300, status: 'disputed' }, { amountKurus: 200, status: 'confirmed' }, { amountKurus: 100, status: 'cancelled' }]), 300);
  assert.equal(leftToSend(1000, [{ amountKurus: 1500, status: 'marked_sent' }]), 0);
});

test('net durum cümlesi', () => {
  assert.equal(netText(0), 'Hesabın kapalı');
  assert.equal(plain(netText(-20_000)), '₺200 borcun var');
  assert.equal(plain(netText(20_050)), '₺200,50 alacağın var');
});

test('borç kodu yalnız # sonrasından ve tam biçimiyle okunur', () => {
  const token = 'A'.repeat(43);
  assert.equal(linkToken(`#${token}`), token);
  for (const h of ['', '#', `#${token}x`, `#${token.slice(1)}`, `?${token}`, `#${token.slice(1)}%`]) assert.equal(linkToken(h), null, h);
});

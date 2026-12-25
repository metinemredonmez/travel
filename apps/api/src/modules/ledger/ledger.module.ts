import { Module } from '@nestjs/common';
import { ExpensesController } from './expenses.controller.js';
import { Expenses } from './expenses.js';
import { LedgerExportsController } from './exports.controller.js';
import { LedgerExports } from './exports.js';
import { PayoutsController } from './payouts.controller.js';
import { Payouts } from './payouts.js';
import { SettlementLinksController } from './settlement-links.controller.js';
import { SettlementLinks } from './settlement-links.js';
import { SettlementController } from './settlement.controller.js';
import { Settlements } from './settlement.js';
import { TransfersController } from './transfers.controller.js';
import { Transfers } from './transfers.js';

/**
 * Kullanıcı API'sinin (`/v1`) masraf defteri modülü (40 §4.1). Plan kapsamını, rol ve durum kapısını ve metin
 * kuralını `trips` modülünün açık giriş noktasından kullanır (ledger → trips); trips ledger'ı bilmez. Harcama ekleme,
 * düzenleme ve silme (LED-01) expenses.ts'te; bölüşüm ve yuvarlama split.ts'te. Borç durumu ve hesaplaşma önerisi
 * (LED-02) settlement.ts'te; açgözlü eşleştirme settle.ts'te. "Gönderdim / Aldım / Almadım" (LED-03) transfers.ts'te.
 * IBAN paylaşımı (LED-04; `/v1/me/payout-info` dahil) payouts.ts'te; IBAN tablosu defterin şemasındadır. CSV dışa
 * aktarma (LED-05) exports.ts'te; dosya csv.ts'te üretilir. Ödeyenler (LED-06) payers.ts'te; uygulamasız üyenin borç
 * bağlantısı (LED-07) settlement-links.ts'te. Bütünlük (paylar toplamı, değişiklik
 * kaydı, sınır, birleştirmede taşıma) veritabanında da denetlenir (migration 0032).
 */
@Module({
  controllers: [ExpensesController, SettlementController, TransfersController, PayoutsController, LedgerExportsController, SettlementLinksController],
  providers: [Expenses, Settlements, Transfers, Payouts, LedgerExports, SettlementLinks],
})
export class LedgerPublicModule {}

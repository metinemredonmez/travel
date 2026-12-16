import { Module } from '@nestjs/common';
import { ExpensesController } from './expenses.controller.js';
import { Expenses } from './expenses.js';

/**
 * Kullanıcı API'sinin (`/v1`) masraf defteri modülü (40 §4.1). Plan kapsamını, rol ve durum kapısını ve metin
 * kuralını `trips` modülünün açık giriş noktasından kullanır (ledger → trips); trips ledger'ı bilmez. Harcama ekleme,
 * düzenleme ve silme (LED-01) expenses.ts'te; bölüşüm ve yuvarlama split.ts'te. Bütünlük (paylar toplamı, değişiklik
 * kaydı, sınır, birleştirmede taşıma) veritabanında da denetlenir (migration 0032).
 */
@Module({
  controllers: [ExpensesController],
  providers: [Expenses],
})
export class LedgerPublicModule {}

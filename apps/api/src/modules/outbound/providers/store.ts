// Sağlayıcı verisinin yazıldığı yer (ADM-18; 0077): yer listesi, bağlı ürünün durumu ve kısa ömürlü fiyatı.
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../../platform/database.js';
import type { OfferProviderCode } from '../../../platform/offer-providers.js';
import { DATABASE } from '../../../platform/tokens.js';
import { type CallScope, ProviderGateway } from './gateway.js';
import { ProviderCallError, type ProviderDestination, type ProviderPrice, type ProviderProductState } from './provider.js';

@Injectable()
export class ProviderStore {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly gateway: ProviderGateway,
  ) {}

  /** Liste bütün olarak değişir; yarım liste kalmaz. */
  async saveDestinations(provider: OfferProviderCode, places: readonly ProviderDestination[]): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      await sql`DELETE FROM outbound.provider_destination WHERE provider = ${provider}`.execute(tx);
      await sql`
        INSERT INTO outbound.provider_destination (provider, ref, name, kind, parent_ref, root)
        SELECT ${provider}, x.ref, x.name, x.kind, x.parent, x.root
          FROM jsonb_to_recordset(${JSON.stringify(places)}::jsonb) AS x(ref text, name text, kind text, parent text, root boolean)`.execute(tx);
      await sql`UPDATE outbound.provider SET destinations_at = now() WHERE code = ${provider}`.execute(tx);
    });
  }

  /**
   * Bağlı ürünün satışta olup olmadığı ve puanı; `withPrice` verilirse güncel "en düşük" fiyatı. Sağlayıcının tanımadığı ürün
   * satıştan kalkmış sayılır: bağlantı sitede gizlenir, ürün geri gelirse sonraki denetimde yeniden görünür.
   */
  async refreshProduct(provider: OfferProviderCode, id: string, scope: CallScope, withPrice: boolean): Promise<void> {
    const { rows } = await sql<{ product_code: string }>`SELECT product_code FROM outbound.provider_product WHERE id = ${id}::uuid`.execute(this.db);
    const code = rows[0]?.product_code;
    if (code === undefined) throw new ProviderCallError('not_found');
    let state: ProviderProductState;
    try {
      state = await this.gateway.call(provider, 'product', scope, (p, o) => p.product(code, o));
    } catch (err) {
      if (!(err instanceof ProviderCallError) || err.code !== 'not_found') throw err;
      state = { active: false, rating: null, reviews: null };
    }
    if (!state.active) {
      await sql`
        UPDATE outbound.provider_product SET status = 'inactive', checked_at = now(), from_price = NULL, currency = NULL, rating = NULL, review_count = NULL,
               offer_at = NULL, offer_expires_at = NULL
         WHERE id = ${id}::uuid`.execute(this.db);
      return;
    }
    await sql`UPDATE outbound.provider_product SET status = 'active', checked_at = now() WHERE id = ${id}::uuid`.execute(this.db);
    if (!withPrice) return;
    let offer: ProviderPrice = { price: null, currency: null };
    try {
      offer = await this.gateway.call(provider, 'price', scope, (p, o) => p.price(code, o));
    } catch (err) {
      // Takvimi olmayan ürün: fiyat boş görünür, uydurulmaz.
      if (!(err instanceof ProviderCallError) || err.code !== 'not_found') throw err;
    }
    const { keep_minutes: keep } = await this.gateway.settings(provider);
    await sql`
      UPDATE outbound.provider_product SET from_price = ${offer.price}, currency = ${offer.currency}, rating = ${state.rating}, review_count = ${state.reviews},
             offer_at = now(), offer_expires_at = now() + make_interval(mins => ${keep}::integer)
       WHERE id = ${id}::uuid`.execute(this.db);
  }
}

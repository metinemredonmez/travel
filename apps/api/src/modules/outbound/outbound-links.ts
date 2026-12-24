// İç dosya: dış bağlantı okuma ve tıklama kaydı (PLC-03, OUT-02). Yalnız yayın görünümünden okur; tıklamayı
// yalnız ekler. app_api'nin outbound temel tablolarına okuma yetkisi yoktur (grants.sql).
import { Inject, Injectable } from '@nestjs/common';
import type { PlaceLinkProvider, PlaceLinks } from '../catalog/index.js';
import type { Db } from '../../platform/database.js';
import { DATABASE } from '../../platform/tokens.js';
import type { Schemas } from '@travel/contract';
import { type LinkRow, toPlaceLinks, toPlanLinks } from './link-view.js';
import { type Prefill, RedirectTokenCodec, type Surface } from './redirect-token.js';

const LINK_COLUMNS = [
  'id',
  'contact_channel_id',
  'kind',
  'label',
  'url',
  'allowed_domain',
  'template_kind',
  'disclosure',
  'partner_name',
  'place_name',
  'tracking_query',
] as const;

/** Rıza akışı gelene kadar `/r` oturumu çözmez (x-identity: kimlik yok sayılır); tıklama anonim yazılır. */
export type SessionKind = 'anonymous' | 'user' | 'guest';

@Injectable()
export class OutboundLinks implements PlaceLinkProvider {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly tokens: RedirectTokenCodec,
  ) {}

  /** Kayıtlı bağlantı için imzalı `/r/{token}` yolu. Hedef URL istemciye hiç verilmez. */
  redirectPath(linkId: string, surface: Surface, prefill: Prefill = {}): string {
    return `/r/${this.tokens.encode({ linkId, surface, prefill })}`;
  }

  async forPlacePage(placeId: string): Promise<PlaceLinks> {
    const rows = await this.db.selectFrom('outbound.v_published_link').select(LINK_COLUMNS).where('place_id', '=', placeId).execute();
    return toPlaceLinks(rows, (id) => this.redirectPath(id, 'place_page'));
  }

  /**
   * Plan kartı yüzeyi (`plan_card`; RAD-07). Tesis başına: önce kanal bağlantıları (WhatsApp, web sitesi,
   * Instagram), sonra diğer doğrudan bağlantılar; affiliate en sonda ve ifşa metniyle (İL-11, OUT-01 AC1).
   * WhatsApp hazır mesajı yalnız verilen bilgiyi taşır (tarih, gece, kişi, evcil hayvan; PLC-03 AC2).
   */
  /**
   * Plan kartı (`plan_card`), plan ayrıntısı (`plan_detail`) ya da paylaşılan plan sayfası (`share_page`; PLC-06)
   * bağlantıları; tıklama yüzeyi token'a yazılır (OUT-02).
   */
  async forPlans(
    entries: { key: string; placeId: string; prefill: Prefill }[],
    surface: Extract<Surface, 'plan_card' | 'plan_detail' | 'share_page'> = 'plan_card',
  ): Promise<Map<string, Schemas['OutboundLinkPublic'][]>> {
    const out = new Map<string, Schemas['OutboundLinkPublic'][]>();
    if (entries.length === 0) return out;
    const placeIds = [...new Set(entries.map((e) => e.placeId))];
    const rows = await this.db.selectFrom('outbound.v_published_link').select([...LINK_COLUMNS, 'place_id']).where('place_id', 'in', placeIds).execute();
    for (const e of entries) {
      const own = rows.filter((r) => r.place_id === e.placeId);
      out.set(e.key, toPlanLinks(own, e.placeId, (id, withPrefill) => this.redirectPath(id, surface, withPrefill ? e.prefill : {})));
    }
    return out;
  }

  find(linkId: string): Promise<LinkRow | undefined> {
    return this.db.selectFrom('outbound.v_published_link').select(LINK_COLUMNS).where('id', '=', linkId).executeTakeFirst();
  }

  /** OUT-02 AC2: bağlantı, yüzey, zaman, oturum türü. IP, User-Agent ve yönlendiren adres yazılmaz. */
  async recordClick(linkId: string, surface: Surface, sessionKind: SessionKind): Promise<void> {
    await this.db.insertInto('outbound.outbound_click').values({ link_id: linkId, surface, session_kind: sessionKind }).execute();
  }
}

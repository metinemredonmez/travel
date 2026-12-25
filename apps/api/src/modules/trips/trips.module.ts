import { Module } from '@nestjs/common';
import { OgRenderer } from '../../platform/og/og-renderer.js';
import { CatalogPublicModule } from '../catalog/index.js';
import { GeoPublicModule } from '../geo/index.js';
import { RadarPublicModule } from '../radar/index.js';
import { TripAiActionsController } from './ai-actions.controller.js';
import { TripAiActions } from './ai-actions.js';
import { TripBackupPlansController } from './backup-plans.controller.js';
import { TripBackupPlans } from './backup-plans.js';
import { TripBookingsController } from './bookings.controller.js';
import { TripBookings } from './bookings.js';
import { TripCalendarController } from './calendar.controller.js';
import { TripCalendar } from './calendar.js';
import { TripChecklistController } from './checklist.controller.js';
import { TripChecklist } from './checklist.js';
import { TripCostEstimatesController } from './cost-estimate.controller.js';
import { TripCostEstimates } from './cost-estimate.js';
import { TripDecisionsController } from './decisions.controller.js';
import { TripDecisions } from './decisions.js';
import { TripGroupRadarController } from './group-radar.controller.js';
import { TripGroupRadar } from './group-radar.js';
import { GuestClaims } from './guest-claims.js';
import { GuestMembershipsController } from './guest-memberships.controller.js';
import { InvitesController, TripInvitesController } from './invites.controller.js';
import { TripInvites } from './invites.js';
import { TripItineraryController } from './itinerary.controller.js';
import { TripItinerary } from './itinerary.js';
import { TripJoins } from './join.js';
import { DeviceLinking } from './device-linking.js';
import { DeviceLinksController, TripMembersController } from './members.controller.js';
import { TripMembers } from './members.js';
import { MemberMerges } from './merges.js';
import { TripPollsController } from './polls.controller.js';
import { TripPolls } from './polls.js';
import { ShareCardsController } from './share-cards.controller.js';
import { ShareCards } from './share-cards.js';
import { TripShareLinks } from './share-links.js';
import { TripsController } from './trips.controller.js';
import { Trips } from './trips.js';

/**
 * Kullanıcı API'sinin (`/v1`) grup planı modülü (40 §4.1). Radar'dan yalnız plan kaynağını (RadarTripSources),
 * katalogdan yalnız yayındaki bölge adını, identity'den (global) yalnız hesabın görünen adını kullanır. Yetki
 * politikası ve durum makinesi policy.ts'te; spec'in rol ve durum kapılarından beslenir. Davet linki (GRP-02)
 * invites.ts'te; davetle katılım ve misafir oturumu (GRP-03) join.ts'te, oturumu identity'nin GuestSessions'ı açar.
 * Misafir üyeliğini hesaba bağlama (ACC-04) guest-claims.ts'te; misafir çerezini ve kullanıcı oturumunu identity'nin
 * Sessions'ı okur ve yeniler. Üye listesi ve RSVP (GRP-04) members.ts'te; üyenin kendi çıkış hücresini geo'nun
 * GeoOrigins'i yuvarlanmış noktaya çevirir. Tarih oylaması ve oylar (GRP-06) polls.ts'te; kurallar poll-rules.ts'te. Karar kilidi ve karar geçmişi (GRP-08) decisions.ts'te; kararın kartını
 * radar'ın RadarPollCards'ı hesaplar. Karardaki rezervasyonun durumu ve son günleri (G-12) bookings.ts'te; hava bozulunca B planı ve oylaması (GRP-15) backup-plans.ts'te. Kişi başı maliyet tahmini (GRP-09) cost-estimate.ts'te; tesis fiyat dökümünü
 * radar'ın RadarCostQuotes'u verir. Ortak program (GRP-10) itinerary.ts'te; karardan aktarım plan seçeneğinde
 * saklanan Radar zaman çizelgesini kullanır. "Kim ne getiriyor" listesi (GRP-11) checklist.ts'te. Takvime ekle (GRP-13, `.ics`) calendar.ts'te. Paylaşım kartı (GRP-12, `/og/*` kenar rotaları) share-cards.ts'te; çizimi
 * platformun OgRenderer'ı ağsız alt süreçte yapar (yalnız api sürecinde, worker yüklemez). Plandaki AI işlem kaydı,
 * onay ve geri alma (BE-A G-02) ai-actions.ts'te; kaydı assistant'ın karar özeti süreç bileşimindeki porttan yazar.
 */
@Module({
  imports: [CatalogPublicModule, GeoPublicModule, RadarPublicModule],
  controllers: [
    TripsController,
    TripGroupRadarController,
    TripPollsController,
    TripDecisionsController,
    TripBookingsController,
    TripBackupPlansController,
    TripCostEstimatesController,
    TripItineraryController,
    TripChecklistController,
    TripCalendarController,
    TripInvitesController,
    InvitesController,
    GuestMembershipsController,
    TripMembersController,
    DeviceLinksController,
    ShareCardsController,
    TripAiActionsController,
  ],
  providers: [Trips, TripInvites, TripJoins, GuestClaims, TripMembers, MemberMerges, DeviceLinking, TripGroupRadar, TripPolls, TripDecisions, TripBookings, TripBackupPlans, TripCostEstimates, TripItinerary,
    TripChecklist, TripCalendar, TripShareLinks, ShareCards, OgRenderer, TripAiActions],
})
export class TripsPublicModule {}

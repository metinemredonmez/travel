import { Module } from '@nestjs/common';
import { BookingReminderHandler } from './booking-reminder.handler.js';
import { TripNatureAlertHandler } from './nature-alert.handler.js';
import { PlaceListingHandler } from './place-listing.handler.js';
import { PollCloseHandler } from './poll-close.handler.js';
import { PollReminderHandler } from './poll-reminder.handler.js';
import { TripLifecycleHandler } from './trip-lifecycle.handler.js';
import { TripPurgeHandler } from './trip-purge.handler.js';
import { TripWeatherAlertHandler } from './weather-alert.handler.js';

/**
 * worker sürecindeki trips: son tarihi gelen oylamaların kapatılması (GRP-06 AC4), karardaki tesis yayından kalkınca
 * ya da geri gelince organizatör bildirimi olayı (GRP-08 AC3) ve zamanlanmış işler (NOT-J): oylamanın son 24 saati,
 * tamamlanma ve arşivleme, "tarih adayları geçti", hava uyarısı, kapora ve ücretsiz iptal hatırlatması (G-12), doğa uyarısı (WX-02); silme zamanı gelen planların silinmesi (ACC-05).
 * HTTP arayüzü yok.
 */
@Module({
  providers: [PollCloseHandler, PlaceListingHandler, PollReminderHandler, TripLifecycleHandler, TripWeatherAlertHandler, BookingReminderHandler, TripNatureAlertHandler, TripPurgeHandler],
})
export class TripsWorkerModule {}

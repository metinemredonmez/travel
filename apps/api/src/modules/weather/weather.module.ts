import { Module } from '@nestjs/common';
import { ForecastRepository } from './forecast-repository.js';
import { WeatherForecasts } from './forecasts.js';
import { PlaceConditionsController } from './place-conditions.controller.js';
import { PlaceWeatherController } from './place-weather.controller.js';
import { Surroundings } from './surroundings.js';

/**
 * api sürecindeki weather (40 §11): tesis hava sayfası, gökyüzü/hava kalitesi/deniz (WX-03) ve tahmin okuma yolu. `WeatherForecasts` radar (RAD-A)
 * ve trips için dışa açılır (40 §4.2: radar → weather izinli). Ön ısıtma yalnız worker'da (worker.ts).
 */
@Module({
  controllers: [PlaceWeatherController, PlaceConditionsController],
  providers: [ForecastRepository, WeatherForecasts, Surroundings],
  exports: [WeatherForecasts],
})
export class WeatherPublicModule {}

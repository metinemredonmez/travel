import { Module } from '@nestjs/common';
import { ForecastRepository } from './forecast-repository.js';
import { WeatherForecasts } from './forecasts.js';
import { PlaceWeatherController } from './place-weather.controller.js';

/**
 * api sürecindeki weather (40 §11): tesis hava sayfası ve tahmin okuma yolu. `WeatherForecasts` radar (RAD-A)
 * ve trips için dışa açılır (40 §4.2: radar → weather izinli). Ön ısıtma yalnız worker'da (worker.ts).
 */
@Module({
  controllers: [PlaceWeatherController],
  providers: [ForecastRepository, WeatherForecasts],
  exports: [WeatherForecasts],
})
export class WeatherPublicModule {}

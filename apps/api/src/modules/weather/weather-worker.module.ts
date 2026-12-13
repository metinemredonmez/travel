import { Module } from '@nestjs/common';
import { ForecastRepository } from './forecast-repository.js';
import { WeatherPrewarmHandler } from './prewarm.handler.js';

/** worker sürecindeki weather (40 §11.1, §12.2): 3 saatlik ön ısıtma ve saklama. HTTP denetleyicisi yok. */
@Module({
  providers: [ForecastRepository, WeatherPrewarmHandler],
})
export class WeatherWorkerModule {}

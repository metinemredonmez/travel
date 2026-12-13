// weather modülünün worker giriş noktası. Yalnız src/worker.module.ts içe aktarır; api süreci yükleyemez
// (dependency-cruiser: api-never-loads-worker).
export { WeatherWorkerModule } from './weather-worker.module.js';

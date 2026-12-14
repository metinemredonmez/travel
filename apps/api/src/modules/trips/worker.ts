// trips modülünün worker giriş noktası. Yalnız src/worker.module.ts içe aktarır; api süreci yükleyemez
// (dependency-cruiser: api-never-loads-worker).
export { TripsWorkerModule } from './trips-worker.module.js';

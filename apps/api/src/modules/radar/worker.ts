// radar modülünün worker giriş noktası. Yalnız src/worker.module.ts içe aktarır; api süreci yükleyemez
// (dependency-cruiser: api-never-loads-worker).
export { RadarWorkerModule } from './radar-worker.module.js';

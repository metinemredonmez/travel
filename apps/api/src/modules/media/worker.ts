// media modülünün worker giriş noktası. Yalnız src/worker.module.ts içe aktarır; api ve api-admin süreçleri yükleyemez
// (dependency-cruiser: api-never-loads-worker, admin-never-loads-client-modules).
export { MediaWorkerModule } from './media-worker.module.js';

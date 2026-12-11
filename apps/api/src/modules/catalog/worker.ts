// catalog modülünün worker giriş noktası. Yalnız src/worker.module.ts içe aktarır; api süreci yükleyemez
// (dependency-cruiser: api-never-loads-worker).
export { CatalogWorkerModule } from './catalog-worker.module.js';

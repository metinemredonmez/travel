// assistant modülünün worker giriş noktası. Yalnız src/worker.module.ts içe aktarır; api süreci yükleyemez
// (dependency-cruiser: api-never-loads-worker).
export { AssistantWorkerModule } from './assistant-worker.module.js';

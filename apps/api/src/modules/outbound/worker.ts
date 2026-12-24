// outbound modülünün worker giriş noktası (ADM-18). Yalnız src/worker.module.ts içe aktarır; api süreci yükleyemez
// (dependency-cruiser: api-never-loads-worker).
export { OutboundWorkerModule } from './outbound-worker.module.js';

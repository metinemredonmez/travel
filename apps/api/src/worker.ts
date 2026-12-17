import { loadWorkerConfig } from './platform/config.js';
import { startHealthServer } from './platform/health-server.js';
import { metrics } from './platform/metrics.js';
import { WorkerPlatformModule } from './platform/worker/worker-platform.module.js';
import { createWorkerApp } from './worker-app.js';

const config = loadWorkerConfig();
const app = await createWorkerApp();
const platform = app.get(WorkerPlatformModule);
const health = startHealthServer(config.healthHost, config.healthPort, () => platform.isReady(), () => metrics.render());
process.once('SIGTERM', () => health.close());
process.once('SIGINT', () => health.close());
console.log(`worker çalışıyor (profil: ${config.profile}); sağlık: http://${config.healthHost}:${config.healthPort}/readyz`);

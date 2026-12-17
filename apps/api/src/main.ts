import { createApiApp } from './bootstrap.js';
import { loadConfig } from './platform/config.js';
import { startHealthServer } from './platform/health-server.js';
import { metrics } from './platform/metrics.js';
import { PlatformModule } from './platform/platform.module.js';

const config = loadConfig();
const app = await createApiApp();
const platform = app.get(PlatformModule);
const health = startHealthServer(config.healthHost, config.healthPort, () => platform.isReady(), () => metrics.render());
app.getHttpServer().on('close', () => health.close());
await app.listen(config.port, config.host);
console.log(`api dinliyor: http://${config.host}:${config.port} (profil: ${config.profile})`);

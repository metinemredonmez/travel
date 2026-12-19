// api-admin giriş noktası (40 §8.7). Yalnız özel ağda dinler (yerelde 127.0.0.1:3100).
import { createAdminApp } from './admin-bootstrap.js';
import { loadAdminConfig } from './platform/config.js';
import { AdminPlatformModule } from './platform/admin-platform.module.js';
import { startHealthServer } from './platform/health-server.js';
import { metrics } from './platform/metrics.js';

const config = loadAdminConfig();
const app = await createAdminApp();
const platform = app.get(AdminPlatformModule);
const health = startHealthServer(config.healthHost, config.healthPort, () => platform.isReady(), () => metrics.render());
app.getHttpServer().on('close', () => health.close());
await app.listen(config.port, config.host);
console.log(`api-admin dinliyor: http://${config.host}:${config.port} (profil: ${config.profile})`);

// Testte elle kurulan sınıflar için izleyici: veritabanına yazmaz (`report` çağrılmaz), yalnız bellekte tutar (ADM-12).
import { type IntegrationId, IntegrationMonitor } from '../../src/platform/integration-monitor.js';

export const testMonitor = (...declared: IntegrationId[]): IntegrationMonitor =>
  new IntegrationMonitor(null as never, 'worker', declared.map((integration) => ({ integration, provider: 'stub', mode: 'test' })));

// trips modülünün açık giriş noktası. Diğer modüller ve süreç bileşimi yalnız buradan içe aktarır (40 §4.2).
export { TripsPublicModule } from './trips.module.js';
// Masraf defteri (ledger) plan kapsamını, rol ve durum kapısını, metin kuralını buradan kullanır (40 §4.2: ledger → trips).
export { checkGate } from './policy.js';
export { parseVersionQuery } from './members.js';
export { gateProblem, idempotencyActor, inTrip, type Loaded, loadTrip, replayAccess, type Trx } from './scope.js';
export { normalizeText, type TextRule } from './text.js';
export { istanbulDate } from './poll-rules.js';
// assistant'ın karar özeti portu (AI-04) süreç bileşiminde bu okumaya bağlanır.
export { type DecisionDigest, TripDecisionDigests } from './decision-digest.js';
// AI işlem kaydı (BE-A G-02): karar özeti kaydını bu sınıf yazar; port süreç bileşiminde bağlanır.
export { type AiActionRecord, type RecordedAiAction, TripAiActions } from './ai-actions.js';

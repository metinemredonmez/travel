// Veri dışa aktarma (ACC-07 AC1; KVKK md. 11; 43-openapi requestDataExport, getDataExport, downloadDataExport; 41 §3
// `identity.data_export_request`, migration 0042). Dosya saklanmaz ve kuyrukta üretilmez (nesne deposu yok; LED-05 ile
// aynı yol): kayıt hemen hazırdır, belge indirme anında veritabanında üretilir.
// - Talep: son 10 dakikada kodla giriş (AUT-05), günde 2 (`export` sınıfı). Geçerli kayıt varsa aynısı döner.
// - Bağlantı: yalnız sahibine; her çağrı yeni token, önceki geçersiz; 15 dakika; onu alan oturuma bağlı (SES-04).
// - İndirme: kimliksiz, tek seferlik; her ret aynı 404. Token yalnız SHA-256 özetiyle saklanır, loglanmaz (LOG-02).
import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import { type Principal, requireRecentAuth } from '../../platform/access.js';
import { withActor } from '../../platform/actor-context.js';
import type { ApiConfig } from '../../platform/config.js';
import type { Db } from '../../platform/database.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { SecurityEvents } from '../../platform/security-events.js';
import { API_CONFIG, DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN } from '../../platform/uuidv7.js';

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const hashToken = (token: string): Buffer => createHash('sha256').update(token, 'utf8').digest();

type ExportJob = Schemas['ExportJob'];

function apiStatus(status: string, expiresAt: Date | null): ExportJob['status'] {
  if (status === 'ready') return expiresAt !== null && expiresAt.getTime() <= Date.now() ? 'expired' : 'ready';
  if (status === 'downloaded' || status === 'expired' || status === 'failed') return status;
  return 'queued';
}

@Injectable()
export class DataExports {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly security: SecurityEvents,
  ) {}

  /** requestDataExport (202). */
  async request(p: Principal): Promise<ExportJob> {
    requireRecentAuth(p);
    if (p.kind !== 'user') throw new ProblemException(Problems.unauthenticated());
    const row = await withActor(this.db, p, async (trx) => {
      const { rows } = await sql<{ id: string; status: string; created_at: Date; expires_at: Date | null; created: boolean }>`
        SELECT * FROM identity.request_data_export()`.execute(trx);
      return rows[0];
    });
    if (!row) throw new ProblemException(Problems.forbidden());
    void this.security.emit({
      type: 'identity.data_export.requested',
      severity: 'info',
      decision: 'allow',
      actor: { kind: 'user', id: p.userId },
      details: { exportId: row.id, created: row.created },
    });
    return {
      id: row.id,
      status: apiStatus(row.status, row.expires_at),
      createdAt: row.created_at.toISOString(),
      expiresAt: row.expires_at?.toISOString() ?? null,
      downloadUrl: null,
    };
  }

  /** getDataExport (200): hazırsa yeni, tek kullanımlık bağlantı. */
  async get(p: Principal, exportId: string): Promise<ExportJob> {
    if (p.kind !== 'user') throw new ProblemException(Problems.unauthenticated());
    if (!UUID_V7_PATTERN.test(exportId)) throw new ProblemException(Problems.notFound());
    const token = randomBytes(32).toString('base64url');
    const row = await withActor(this.db, p, async (trx) => {
      const { rows } = await sql<{ id: string; status: string; created_at: Date; expires_at: Date | null; link_expires_at: Date | null }>`
        SELECT * FROM identity.issue_data_export_link(${exportId}::uuid, ${p.sessionId}::uuid, ${hashToken(token)})`.execute(trx);
      return rows[0];
    });
    if (!row) throw new ProblemException(Problems.notFound());
    const status = apiStatus(row.status, row.expires_at);
    const linked = status === 'ready' && row.link_expires_at !== null;
    if (linked) {
      void this.security.emit({
        type: 'identity.data_export.link_issued',
        severity: 'info',
        decision: 'allow',
        actor: { kind: 'user', id: p.userId },
        details: { exportId: row.id },
      });
    }
    return {
      id: row.id,
      status,
      createdAt: row.created_at.toISOString(),
      expiresAt: row.expires_at?.toISOString() ?? null,
      downloadUrl: linked ? `${this.config.appPublicOrigin}/v1/data-exports/${token}` : null,
    };
  }

  /** downloadDataExport: bağlantıyı tüketir ve belgeyi döner; her ret aynı 404. */
  async download(token: string): Promise<{ json: string; filename: string }> {
    if (!TOKEN_PATTERN.test(token)) throw new ProblemException(Problems.notFound());
    const { rows } = await sql<{ user_id: string; document: unknown }>`
      SELECT user_id, document FROM identity.consume_data_export(${hashToken(token)})`.execute(this.db);
    const got = rows[0];
    if (!got) {
      void this.security.emit({ type: 'identity.data_export.downloaded', severity: 'low', decision: 'deny', reasonCode: 'invalid_link' });
      throw new ProblemException(Problems.notFound());
    }
    void this.security.emit({
      type: 'identity.data_export.downloaded',
      severity: 'info',
      decision: 'allow',
      actor: { kind: 'user', id: got.user_id },
    });
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
    return { json: JSON.stringify(got.document), filename: `verilerim-${day}.json` };
  }
}

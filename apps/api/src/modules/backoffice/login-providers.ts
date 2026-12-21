// Giriş sağlayıcılarının panelden yönetimi (ADM-16 Faz A; 0067; Karar 33 taslak; 43-api §10). Google, Apple ve SMS
// sağlayıcısının (Netgsm ya da İleti Merkezi) ayarları ve anahtarları ortam dosyasına değil buraya girilir.
//
// - KEY-01: gizli alanlar tek zarfta (`INTEGRATION_SECRET_KEK`, satır ve sürüm AAD'si). Yanıtta sırrın kendisi yok:
//   yalnız `set` ve kısa ipucu (login-providers.ts `secretHint`). Sır loga, denetim kaydına, güvenlik olayına ve hata
//   gövdesine girmez; doğrulama hatası yalnız alan adını ve sabit kodu taşır.
// - AZ-05: yalnız `admin` rolü; yazmalar CSRF + son 5 dakikada yeniden doğrulama (spec kapısı). Deneme SMS'inde aktör ve
//   alıcı veritabanı fonksiyonunda oturumdan çözülür.
// - LOG-01: her yazma aynı transaction'da denetim kaydına: önce/sonra yalnız `enabled`, gizli olmayan ayarlar ve değişen
//   gizli alanların ADLARI. Güvenlik olayı `admin.login_provider.changed` (medium).
// - Önbellek: telefon girişinin açık olup olmadığı (`auth/methods`, kod isteği) en çok 30 saniyelik okumadan; bu
//   süreçteki yazma önbelleği hemen boşaltır.
import { createPrivateKey } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { sql, type Transaction } from 'kysely';
import { adminActor, type AdminPrincipal } from '../../platform/admin-access.js';
import { AuditRecorder } from '../../platform/audit.js';
import type { AdminConfig } from '../../platform/config.js';
import type { Database, Db } from '../../platform/database.js';
import { EnvelopeError, EnvelopeKey } from '../../platform/envelope.js';
import {
  checkSecret,
  cleanSettings,
  LOGIN_PROVIDER_CACHE_MS,
  LOGIN_PROVIDER_SECRET_PURPOSE,
  LOGIN_PROVIDERS,
  loginProviderAad,
  type LoginProviderName,
  missingFields,
  secretHint,
  shapeOf,
  smsKind,
} from '../../platform/login-providers.js';
import type { OidcClient } from '../../platform/oidc-protocol.js';
import { maskPhone } from '../../platform/phone.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { RateLimiter } from '../../platform/rate-limit.js';
import { currentRequest, currentTrace } from '../../platform/request-context.js';
import { SecurityEvents } from '../../platform/security-events.js';
import { ADMIN_CONFIG, DATABASE } from '../../platform/tokens.js';
import { childSpan, formatTraceparent } from '../../platform/trace-context.js';
import { uuidv7 } from '../../platform/uuidv7.js';

export interface LoginProviderView {
  provider: LoginProviderName;
  enabled: boolean;
  /** Zorunlu alanların hepsi dolu (Google ve Apple'da panelin adresi de gerekir). */
  ready: boolean;
  settings: Record<string, string>;
  secrets: Record<string, { set: boolean; hint: string | null }>;
  callbackUrl: string | null;
  domain: string | null;
  version: number;
  updatedAt: string | null;
  updatedBy: { id: string; displayName: string } | null;
}

export type SocialLoginProvider = 'google' | 'apple';

export interface LoginProviderUpdateInput {
  version: number;
  enabled: boolean;
  settings: Record<string, string>;
  secrets?: Record<string, string | null>;
}

interface Row {
  provider: string;
  enabled: boolean;
  settings: unknown;
  secret_ciphertext: Buffer | null;
  secret_wrapped_dek: Buffer | null;
  secret_key_version: number | null;
  secret_hints: unknown;
  version: number;
  updated_by: string | null;
  updated_at: Date | null;
  updated_by_name?: string | null;
}

const asStrings = (v: unknown): Record<string, string> =>
  Object.fromEntries(Object.entries(typeof v === 'object' && v !== null ? v : {}).filter((e): e is [string, string] => typeof e[1] === 'string'));
const asHints = (v: unknown): Record<string, string | null> =>
  Object.fromEntries(Object.entries(typeof v === 'object' && v !== null ? v : {}).map(([k, h]) => [k, typeof h === 'string' ? h : null]));

@Injectable()
export class LoginProviders {
  private readonly logger = new Logger('LoginProviders');
  private readonly envelope: EnvelopeKey | null;
  private cache: { at: number; rows: Map<string, Row> } | null = null;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CONFIG) private readonly config: AdminConfig,
    private readonly audit: AuditRecorder,
    private readonly security: SecurityEvents,
    private readonly limiter: RateLimiter,
  ) {
    const keys = config.integrationKeys;
    this.envelope = keys === null ? null : new EnvelopeKey(keys.kek, LOGIN_PROVIDER_SECRET_PURPOSE, keys.kekVersion);
  }

  /** Panel listesi: her zaman güncel okuma (önbellek de yenilenir). Sırası google, apple, sms. */
  async list(): Promise<LoginProviderView[]> {
    const rows = await this.readAll();
    return LOGIN_PROVIDERS.map((p) => this.view(this.rowOf(rows, p)));
  }

  /**
   * Telefonla giriş bu kurulumda açık mı (ADM-16): `ADMIN_PHONE_LOGIN` false değil, kodu şifreleyecek e-posta anahtarı var
   * ve SMS sağlayıcısı panelde açık ve hazır (local/ci'de worker dosyaya yazıyorsa panel ayarı gerekmez).
   */
  async phoneAvailable(): Promise<boolean> {
    if (!this.config.phone.enabled || this.config.emailKeys === null) return false;
    if (this.config.smsFileTransport) return true;
    const sms = (await this.cached()).get('sms');
    return sms !== undefined && sms.enabled && this.ready(sms);
  }

  /**
   * Google ya da Apple ile giriş açık mı (ADM-16 Faz B): satır açık ve hazır (panelin adresi dahil) ve uç adresleri var
   * (ci'de taklit sunucu verilmemişse yok). En çok 30 saniyelik okumadan; `auth/methods` ve gidiş bunu kullanır.
   */
  async socialAvailable(provider: SocialLoginProvider): Promise<boolean> {
    if (this.config.socialEndpoints === null) return false;
    const row = (await this.cached()).get(provider);
    return row !== undefined && row.enabled && this.ready(row);
  }

  /** Gidiş için istemci kimliği ve uçlar (sır yok). Kapalıysa null. */
  async socialStart(provider: SocialLoginProvider): Promise<{ client: Pick<OidcClient, 'name' | 'clientId' | 'authorizationEndpoint'>; hostedDomain: string | null } | null> {
    if (!(await this.socialAvailable(provider))) return null;
    const endpoints = this.config.socialEndpoints;
    const row = (await this.cached()).get(provider);
    if (endpoints === null || row === undefined) return null;
    const settings = asStrings(row.settings);
    const clientId = provider === 'google' ? settings.clientId : settings.servicesId;
    if (clientId === undefined) return null;
    return {
      client: { name: provider, clientId, authorizationEndpoint: endpoints[provider].authorizationEndpoint },
      hostedDomain: provider === 'google' ? (settings.hostedDomain ?? null) : null,
    };
  }

  /**
   * Kod takası ve ID token doğrulaması için tam istemci (sırrıyla). Önbellek kullanılmaz: kapatılan sağlayıcı dönüşte hemen
   * reddedilir. Kapalı ya da eksikse null; anahtar yoksa ya da kayıtlı sır açılamıyorsa 503 (fail-closed, sır loga girmez).
   */
  async socialClient(provider: SocialLoginProvider): Promise<{ client: OidcClient; hostedDomain: string | null } | null> {
    const endpoints = this.config.socialEndpoints;
    if (endpoints === null) return null;
    const row = await this.db.selectFrom('platform.login_provider').selectAll().where('provider', '=', provider).executeTakeFirst();
    if (!row || !row.enabled || !this.ready(row)) return null;
    const settings = asStrings(row.settings);
    const secrets = this.openSecrets(provider, row);
    if (provider === 'google') {
      const clientId = settings.clientId;
      const value = secrets.clientSecret;
      if (clientId === undefined || value === undefined) return null;
      return { client: { name: 'google', clientId, ...endpoints.google, secret: { kind: 'static', value } }, hostedDomain: settings.hostedDomain ?? null };
    }
    const { servicesId, teamId, keyId } = settings;
    const pem = secrets.privateKey;
    if (servicesId === undefined || teamId === undefined || keyId === undefined || pem === undefined) return null;
    let privateKey;
    try {
      privateKey = createPrivateKey(pem);
    } catch {
      this.logger.error({ event: 'login_provider.secret_unreadable', provider, code: 'private_key' });
      throw new ProblemException(Problems.serviceUnavailable(60));
    }
    return {
      client: { name: 'apple', clientId: servicesId, ...endpoints.apple, secret: { kind: 'apple_jwt', teamId, keyId, privateKey } },
      hostedDomain: null,
    };
  }

  async update(provider: LoginProviderName, input: LoginProviderUpdateInput, p: AdminPrincipal): Promise<LoginProviderView> {
    const { settings, errors } = cleanSettings(provider, input.settings);
    const given = Object.entries(input.secrets ?? {});
    for (const [field, value] of given) {
      const err = checkSecret(provider, settings, field, value);
      if (err) errors.push(err);
    }
    if (errors.length > 0) throw new ProblemException(Problems.validationFailed(errors));
    const result = await this.db.transaction().execute(async (trx) => {
      const row = await this.lock(trx, provider);
      if (row.version !== input.version) throw new ProblemException(Problems.loginProviderConflict());
      const oldSettings = asStrings(row.settings);
      const oldHints = asHints(row.secret_hints);
      const allowed = new Set(shapeOf(provider, settings).secrets);
      const overridden = new Set(given.map(([f]) => f));
      // Sağlayıcı değişince (SMS) öbürünün sırları düşer; yalnız korunacak eski alan varsa zarf açılır.
      const kept = Object.keys(oldHints).filter((f) => allowed.has(f) && !overridden.has(f));
      // Alan adları istekten gelir (yukarıda izin listesinden geçti); düz nesneye anahtar olarak yazılmaz, Map'te tutulur.
      const opened = kept.length > 0 ? this.openSecrets(provider, row) : {};
      const secrets = new Map<string, string>(Object.entries(opened).filter(([f]) => kept.includes(f)));
      for (const [field, value] of given) {
        if (!allowed.has(field)) continue;
        if (value === null) secrets.delete(field);
        else secrets.set(field, value);
      }
      const hints: Record<string, string | null> = Object.fromEntries(
        [...secrets].map(([field, value]) => [field, secretHint(provider, field, value)] as const),
      );
      const changed = [...new Set([...Object.keys(oldHints).filter((f) => !(f in hints)), ...given.filter(([, v]) => v !== null).map(([f]) => f)])].sort();
      if (input.enabled) {
        const missing = missingFields(provider, settings, new Set(Object.keys(hints)));
        if (missing.length > 0) throw new ProblemException(Problems.providerIncomplete(missing));
      }
      const version = row.version + 1;
      const sealed = secrets.size === 0 ? null : this.requireEnvelope().seal(Buffer.from(JSON.stringify(Object.fromEntries(secrets)), 'utf8'), loginProviderAad(provider, version));
      await trx
        .updateTable('platform.login_provider')
        .set({
          enabled: input.enabled,
          settings: JSON.stringify(settings),
          secret_ciphertext: sealed?.ciphertext ?? null,
          secret_wrapped_dek: sealed?.wrappedDek ?? null,
          secret_key_version: sealed?.keyVersion ?? null,
          secret_hints: JSON.stringify(hints),
          version,
          updated_by: p.adminId,
          updated_at: sql<Date>`now()`,
        })
        .where('provider', '=', provider)
        .execute();
      await this.audit.record(trx, {
        actor: { kind: 'admin', id: p.adminId, roles: p.roles },
        action: 'backoffice.login_provider.update',
        object: { type: 'login_provider' },
        outcome: 'success',
        before: { provider, enabled: row.enabled, settings: oldSettings },
        after: { provider, enabled: input.enabled, settings, secretsChanged: changed },
      });
      return { changed };
    });
    this.cache = null;
    this.changedEvent(p, provider, 'update', input.enabled, result.changed);
    return this.view(this.rowOf(await this.readAll(), provider));
  }

  /** Ayarlar ve sırlar silinir, sağlayıcı kapanır (zarf açılmaz: anahtar döndürülmüşse de çalışır). */
  async remove(provider: LoginProviderName, p: AdminPrincipal): Promise<void> {
    const changed = await this.db.transaction().execute(async (trx) => {
      const row = await this.lock(trx, provider);
      const names = Object.keys(asHints(row.secret_hints)).sort();
      await trx
        .updateTable('platform.login_provider')
        .set({
          enabled: false,
          settings: '{}',
          secret_ciphertext: null,
          secret_wrapped_dek: null,
          secret_key_version: null,
          secret_hints: '{}',
          version: row.version + 1,
          updated_by: p.adminId,
          updated_at: sql<Date>`now()`,
        })
        .where('provider', '=', provider)
        .execute();
      await this.audit.record(trx, {
        actor: { kind: 'admin', id: p.adminId, roles: p.roles },
        action: 'backoffice.login_provider.delete',
        object: { type: 'login_provider' },
        outcome: 'success',
        before: { provider, enabled: row.enabled, settings: asStrings(row.settings) },
        after: { provider, enabled: false, settings: {}, secretsChanged: names },
      });
      return names;
    });
    this.cache = null;
    this.changedEvent(p, provider, 'delete', false, changed);
  }

  /**
   * Deneme SMS'i: çağıranın bağlı numarasına sabit metin (giriş kodu değil). SMS sağlayıcısı açık ve hazır olmalı
   * (kapalı sağlayıcıdan SMS gitmez); numara yoksa 422; admin başına saatte 3, günde 10.
   */
  async testSms(p: AdminPrincipal, res: Response): Promise<{ to: string }> {
    const sms = this.rowOf(await this.readAll(), 'sms');
    const missing = missingFields('sms', asStrings(sms.settings), new Set(Object.keys(asHints(sms.secret_hints))));
    if (!sms.enabled) missing.push({ pointer: '/enabled', code: 'required', detail: 'Önce SMS ile girişi açın.' });
    if (missing.length > 0) throw new ProblemException(Problems.providerIncomplete(missing));
    const phone = await this.db.selectFrom('identity.admin_phone').select('phone_e164').where('admin_user_id', '=', p.adminId).executeTakeFirst();
    if (!phone) throw new ProblemException(Problems.phoneMissing());
    await this.limiter.enforce('admin-sms-test', `admin:${p.adminId}`, adminActor(p), res);
    const id = uuidv7();
    const trace = currentTrace();
    await this.db
      .transaction()
      .execute(async (trx) => {
        await sql`SELECT identity.admin_enqueue_test_sms(${id}::uuid, ${p.sessionId}::uuid, ${currentRequest()?.requestId ?? null}::text,
          ${trace === undefined ? null : formatTraceparent(childSpan(trace))}::text)`.execute(trx);
        await this.audit.record(trx, {
          actor: { kind: 'admin', id: p.adminId, roles: p.roles },
          action: 'backoffice.login_provider.test_sms',
          object: { type: 'login_provider' },
          outcome: 'success',
          after: { provider: 'sms', smsProvider: smsKind(asStrings(sms.settings)) },
        });
      })
      .catch((err: unknown) => {
        const e = err as { code?: string; message?: string };
        if (e.code === '55000' && e.message === 'phone-missing') throw new ProblemException(Problems.phoneMissing());
        if (e.code === '42501' && e.message === 'reauth-required') throw new ProblemException(Problems.adminReauthRequired());
        if (e.code === '42501') throw new ProblemException(Problems.forbidden());
        throw err;
      });
    return { to: maskPhone(phone.phone_e164) };
  }

  private changedEvent(p: AdminPrincipal, provider: LoginProviderName, action: 'update' | 'delete', enabled: boolean, secretsChanged: string[]): void {
    void this.security.emit({
      type: 'admin.login_provider.changed',
      severity: 'medium',
      decision: 'allow',
      reasonCode: action,
      actor: adminActor(p),
      details: { provider, enabled, secretsChanged },
    });
  }

  private ready(row: Row): boolean {
    const provider = row.provider as LoginProviderName;
    if (provider !== 'sms' && this.origin() === null) return false;
    return missingFields(provider, asStrings(row.settings), new Set(Object.keys(asHints(row.secret_hints)))).length === 0;
  }

  private origin(): string | null {
    const o = this.config.publicOrigin;
    return typeof o === 'string' && o !== '' ? o : null;
  }

  private view(row: Row): LoginProviderView {
    const provider = row.provider as LoginProviderName;
    const settings = asStrings(row.settings);
    const hints = asHints(row.secret_hints);
    const secrets: LoginProviderView['secrets'] = {};
    for (const field of shapeOf(provider, settings).secrets) {
      secrets[field] = field in hints ? { set: true, hint: hints[field] ?? null } : { set: false, hint: null };
    }
    const origin = this.origin();
    return {
      provider,
      enabled: row.enabled,
      ready: this.ready(row),
      settings,
      secrets,
      callbackUrl: origin === null ? null : provider === 'google' ? `${origin}/giris/google` : provider === 'apple' ? `${origin}/admin/v1/auth/apple/callback` : null,
      domain: origin === null || provider !== 'apple' ? null : new URL(origin).host,
      version: row.version,
      updatedAt: row.updated_at === null ? null : row.updated_at.toISOString(),
      updatedBy: row.updated_by === null ? null : { id: row.updated_by, displayName: row.updated_by_name ?? '' },
    };
  }

  private async readAll(): Promise<Map<string, Row>> {
    const rows = await this.db
      .selectFrom('platform.login_provider as l')
      .leftJoin('identity.admin_user as u', 'u.id', 'l.updated_by')
      .select([
        'l.provider',
        'l.enabled',
        'l.settings',
        'l.secret_ciphertext',
        'l.secret_wrapped_dek',
        'l.secret_key_version',
        'l.secret_hints',
        'l.version',
        'l.updated_by',
        'l.updated_at',
        'u.display_name as updated_by_name',
      ])
      .execute();
    const map = new Map(rows.map((r) => [r.provider, r as Row]));
    this.cache = { at: Date.now(), rows: map };
    return map;
  }

  private async cached(): Promise<Map<string, Row>> {
    if (this.cache !== null && Date.now() - this.cache.at < LOGIN_PROVIDER_CACHE_MS) return this.cache.rows;
    return this.readAll();
  }

  private rowOf(rows: Map<string, Row>, provider: LoginProviderName): Row {
    const row = rows.get(provider);
    // Satırlar migration'da açılır, silinemez; yoksa kurulum bozuktur.
    if (!row) throw new Error(`Giriş sağlayıcısı satırı yok: ${provider}`);
    return row;
  }

  private async lock(trx: Transaction<Database>, provider: LoginProviderName): Promise<Row> {
    const row = await trx.selectFrom('platform.login_provider').selectAll().where('provider', '=', provider).forUpdate().executeTakeFirst();
    if (!row) throw new Error(`Giriş sağlayıcısı satırı yok: ${provider}`);
    return row;
  }

  private requireEnvelope(): EnvelopeKey {
    if (this.envelope === null) {
      // Sır şifrelenmeden yazılmaz (fail-closed); değer worker ile aynıdır.
      this.logger.error({ event: 'login_provider.key_missing' });
      throw new ProblemException(Problems.serviceUnavailable(60));
    }
    return this.envelope;
  }

  private openSecrets(provider: LoginProviderName, row: Row): Record<string, string> {
    const envelope = this.requireEnvelope();
    if (row.secret_ciphertext === null || row.secret_wrapped_dek === null || row.secret_key_version === null) return {};
    try {
      const plain = envelope.open(
        { ciphertext: row.secret_ciphertext, wrappedDek: row.secret_wrapped_dek, keyVersion: row.secret_key_version },
        loginProviderAad(provider, row.version),
      );
      const parsed = JSON.parse(plain.toString('utf8')) as unknown;
      return asStrings(parsed);
    } catch (err) {
      // Anahtar döndürüldü ya da veri bozuk: kayıtlı sır okunamaz. Yeniden girilmesi (ya da silinmesi) gerekir.
      this.logger.error({ event: 'login_provider.secret_unreadable', provider, code: err instanceof EnvelopeError ? err.code : 'invalid_json' });
      throw new ProblemException(Problems.serviceUnavailable(60));
    }
  }
}


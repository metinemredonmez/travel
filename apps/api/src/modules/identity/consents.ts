// Rıza tercihleri (ACC-06 AC1–AC3; 43-openapi putConsents; 41 §3.1 `consent_record`). Kayıt ekle-yalnızdır: her değişiklik
// zaman damgalı yeni satırdır, güncel durum `identity.v_consent_current`'ten okunur.
// - Aydınlatma bilgilendirmedir, rıza değildir (Tebliğ md. 5(f)): `privacyNoticeVersion` gönderilirse güncel sürüm
//   olmalı ve "okundu" (`acknowledged`) olarak kaydedilir.
// - Analitik ve pazarlama iletisi ayrı ayrı; yalnız değişince satır yazılır. Hiç kayıt yoksa ikisi de kapalı sayılır.
// - Pazarlama satırı İYS'ye aktarılmak üzere `pending` doğar (`iys-sync` işi). Ret gönderimde anında uygulanır
//   (`identity.marketing_email_allowed`), İYS'ye bildirim üç iş günü içinde.
// - Pazarlama reti adrese uygulanır (0058): hesap ayarında "kapalı" kaydedilince aynı adresin onaylanmış bekleme
//   listesi izni de geri alınır (`identity.withdraw_marketing`). İYS izni alıcı adresine göre tutar.
// - E-postadaki çıkma bağlantısı (`unsubscribe`, 0058): kimliksizdir, bağlantı yetkidir. Geçerli bağlantı adrese reti
//   uygular; tekrar kullanılabilir (ikinci tıklama, tek tıkla ret ile sayfa birlikte). Bilinmeyen ya da süresi geçmiş
//   bağlantı aynı 400'ü alır.
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql, type Transaction } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { Analytics } from '../../platform/analytics.js';
import { setActorContext } from '../../platform/actor-context.js';
import { AuditRecorder } from '../../platform/audit.js';
import type { ApiConfig } from '../../platform/config.js';
import type { Database, Db } from '../../platform/database.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { API_CONFIG, DATABASE } from '../../platform/tokens.js';
import { UNSUBSCRIBE_TOKEN_PATTERN, unsubscribeTokenHash } from '../notifications/index.js';

type Executor = Db | Transaction<Database>;

interface ConsentRow {
  purpose: string;
  action: string;
  document_version: string;
  created_at: Date;
}

export function currentConsents(db: Executor, userId: string): Promise<ConsentRow[]> {
  return db
    .selectFrom('identity.v_consent_current')
    .select(['purpose', 'action', 'document_version', 'created_at'])
    .where('subject_type', '=', 'user')
    .where('subject_id', '=', userId)
    .execute();
}

/** `Consents` yanıtı: güncel satırlardan; hiç kayıt yoksa aydınlatma `none`, rızalar kapalı. */
export function consentsView(rows: readonly ConsentRow[], since: Date): Schemas['Consents'] {
  const latest = (purpose: string) => rows.find((c) => c.purpose === purpose);
  const updated = rows.reduce((max, c) => (c.created_at > max ? c.created_at : max), since);
  return {
    privacyNoticeVersion: latest('privacy_notice')?.document_version ?? 'none',
    analytics: latest('analytics_cookies')?.action === 'granted',
    marketingEmail: latest('marketing_email')?.action === 'granted',
    updatedAt: updated.toISOString(),
  };
}

@Injectable()
export class ConsentPreferences {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly audit: AuditRecorder,
    private readonly analytics: Analytics,
  ) {}

  async put(p: Principal, input: Schemas['ConsentsInput']): Promise<Schemas['Consents']> {
    if (p.kind !== 'user') throw new ProblemException(Problems.unauthenticated());
    const version = this.config.privacyNoticeVersion;
    if (input.privacyNoticeVersion !== undefined && input.privacyNoticeVersion !== version) {
      throw new ProblemException(
        Problems.validationFailed([
          {
            pointer: '/privacyNoticeVersion',
            code: 'invariant',
            detail: 'Aydınlatma metninin güncel sürümü gösterilmedi; sayfayı yenileyip metni yeniden okuyun.',
          },
        ]),
      );
    }
    // Kanal: çerezli oturum web, Bearer (SES-M) mobil.
    const channel = p.bearer === true ? 'mobile' : 'web';
    return this.db.transaction().execute(async (trx) => {
      // Aktör bağlamı: adrese ret fonksiyonu yalnız oturumdaki kullanıcının kendi hesabı için çalışır (0059, D5-07).
      await setActorContext(trx, p);
      // Kilit sırası veritabanındaki adres retiyle aynı: önce adres, sonra hesap (0061, D6-01). Adres kilidi aynı adresin
      // bağlantıdan retini ve bekleme listesi onayını bu kararla sıralar; kilitlenme olmaz.
      const address = await trx.selectFrom('identity.app_user').select(['email_normalized']).where('id', '=', p.userId).executeTakeFirst();
      if (address?.email_normalized) {
        await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`consent-address:${address.email_normalized}`}, 0))`.execute(trx);
      }
      // Aynı hesabın eşzamanlı iki isteği aynı değişikliği iki kez yazmasın. Kararın sırası eklemede verilir (0061).
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`consent:${p.userId}`}, 0))`.execute(trx);
      const user = await trx.selectFrom('identity.app_user').select(['created_at']).where('id', '=', p.userId).executeTakeFirst();
      if (!user) throw new ProblemException(Problems.unauthenticated());
      const current = await currentConsents(trx, p.userId);
      const now = (purpose: string) => current.find((c) => c.purpose === purpose);
      const changes: { purpose: string; action: string; code: string; iys: 'pending' | null }[] = [];
      const notice = now('privacy_notice');
      if (input.privacyNoticeVersion !== undefined && !(notice?.action === 'acknowledged' && notice.document_version === version)) {
        changes.push({ purpose: 'privacy_notice', action: 'acknowledged', code: 'aydinlatma', iys: null });
      }
      if (input.analytics !== (now('analytics_cookies')?.action === 'granted')) {
        changes.push({ purpose: 'analytics_cookies', action: input.analytics ? 'granted' : 'withdrawn', code: 'cerez', iys: null });
      }
      if (input.marketingEmail !== (now('marketing_email')?.action === 'granted')) {
        changes.push({ purpose: 'marketing_email', action: input.marketingEmail ? 'granted' : 'withdrawn', code: 'pazarlama', iys: 'pending' });
      }
      if (changes.length > 0) {
        await trx
          .insertInto('identity.consent_record')
          .values(
            changes.map((c) => ({
              subject_type: 'user',
              subject_id: p.userId,
              purpose: c.purpose,
              action: c.action,
              document_code: c.code,
              document_version: version,
              channel,
              iys_status: c.iys,
              iys_synced_at: null,
            })),
          )
          .execute();
        // Analitik rızası geri alındı (PLT-01): kişinin takma kimlikli olay satırları aynı transaction'da silinir;
        // kayıt fonksiyonu aynı kilidi aldığından eşzamanlı bir olay sonradan satır bırakamaz.
        if (changes.some((c) => c.purpose === 'analytics_cookies' && c.action === 'withdrawn')) await this.analytics.forget(trx, p.userId);
      }
      // Pazarlama "kapalı" kaydedilince ret adrese uygulanır: hesapta zaten kapalıysa da aynı adresin bekleme listesi
      // izni geri alınır (0058). Yazılacak kayıt yoksa fonksiyon bir şey yazmaz.
      const alsoWithdrawn = input.marketingEmail
        ? 0
        : ((
            await sql<{ n: number }>`SELECT identity.withdraw_marketing('user', ${p.userId}::uuid, ${version}, ${channel}) AS n`.execute(trx)
          ).rows[0]?.n ?? 0);
      if (changes.length > 0 || alsoWithdrawn > 0) {
        const changed = changes.map((c) => `${c.purpose}:${c.action}`);
        if (alsoWithdrawn > 0) changed.push('waitlist.marketing_email:withdrawn');
        await this.audit.record(trx, {
          actor: { kind: 'user', id: p.userId },
          action: 'identity.consent.update',
          object: { type: 'user', id: p.userId },
          outcome: 'success',
          after: { changed },
        });
      }
      return consentsView(await currentConsents(trx, p.userId), user.created_at);
    });
  }

  /** E-postadaki çıkma bağlantısı (0058; ACC-06 AC3). Kanal web; belge sürümü güncel metin sürümü. */
  async unsubscribe(token: string): Promise<void> {
    if (!UNSUBSCRIBE_TOKEN_PATTERN.test(token)) throw new ProblemException(Problems.unsubscribeInvalid());
    const { rows } = await sql<{ ok: boolean }>`SELECT identity.unsubscribe_marketing(${unsubscribeTokenHash(token)}, ${this.config.privacyNoticeVersion}) AS ok`.execute(
      this.db,
    );
    if (rows[0]?.ok !== true) throw new ProblemException(Problems.unsubscribeInvalid());
  }
}

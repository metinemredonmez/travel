// İstek kimliği (43-api §3). Erişim kapısı, hız sınırı, olay ve denetim aynı tanımı kullanır.

/**
 * Misafir yalnız tek plana bağlıdır (GRP-03 AC2–AC3): `tripId` ve `memberId` oturum satırından gelir, istekten değil.
 */
export type Principal =
  | { kind: 'anonymous' }
  | {
      kind: 'user';
      userId: string;
      sessionId: string;
      authenticatedAt: Date;
      /** Oturum yalnız şifreyle açıldı (G-69): hassas işlem için e-posta kodu gerekir (requireRecentAuth). */
      passwordOnly?: true;
      /** Hesap silinmek üzere (ACC-05): yalnız profil, geri alma ve çıkış uçları açık (AccessGuard). */
      pendingDeletion?: boolean;
      /**
       * Mobil Bearer kimliği (SES-M): `sessionId` refresh ailesinin kimliğidir (JWT `sid`). Çerez yoktur, CSRF token'ı
       * gerekmez; web oturumu işlemleri (çerez yazma, oturum döndürme) bu kimlikle yapılmaz.
       */
      bearer?: true;
    }
  | { kind: 'guest'; memberId: string; tripId: string; sessionId: string };

export const ANONYMOUS: Principal = Object.freeze({ kind: 'anonymous' });

export type ActorRef = { kind: 'user'; id: string } | { kind: 'guest'; id: string } | { kind: 'anonymous' };

/** Olay, denetim ve sayaç için doğrulanmış aktör; misafirde üye kimliği. */
export function actorOf(p: Principal): ActorRef {
  if (p.kind === 'user') return { kind: 'user', id: p.userId };
  if (p.kind === 'guest') return { kind: 'guest', id: p.memberId };
  return { kind: 'anonymous' };
}

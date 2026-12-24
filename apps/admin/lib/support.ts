// A-08 Destek (ADM-08): saf kurallar. lib/support.test.ts sözleşmeyle karşılaştırır.
import type { Tone } from '@/components/ingot/shell/kit';
import type { DeletionInput, SupportMember, SupportTrip, SupportUser } from './api';

export const USER_TONE: Record<SupportUser['status'], Tone> = { active: 'pos', pending_deletion: 'warn', suspended: 'neg' };
export const TRIP_TONE: Record<SupportTrip['status'], Tone> = { draft: 'neutral', planning: 'neutral', decided: 'pos', completed: 'neutral', archived: 'neutral', cancelled: 'neg' };
export const CHANNELS = ['email', 'in_app', 'written'] as const satisfies readonly DeletionInput['channel'][];

export const REASON = { min: 10, max: 500 } as const;
export const TICKET_MAX = 64;
export const NAME_MAX = 60;
export const EMAIL_MAX = 254;

/** Destek kaydının numarası: kişisel veri yazılmasın diye `@` kabul edilmez (sunucunun kuralıyla aynı). */
export const TICKET = /^[A-Za-z0-9][A-Za-z0-9 ._/#-]*$/;
export const ticketOk = (v: string): boolean => v.trim().length <= TICKET_MAX && TICKET.test(v.trim());

/** Yazım denetimi yalnız erken uyarıdır; adresin kuralı sunucudadır. */
export const emailOk = (v: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim()) && v.trim().length <= EMAIL_MAX;

const ID = /(?<![0-9a-f-])[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(?![0-9a-f-])/i;
/** Yapıştırılan bağlantıdan ya da metinden planın kimliği; yoksa null. Bağlantı açılmaz, yalnız kimliği okunur. */
export const planId = (text: string): string | null => ID.exec(text)?.[0].toLowerCase() ?? null;

/** Üyeleri birleştirilebilen planlar; arşivlenen ve iptal edilen plan değişmez. */
export const isOpenTrip = (t: Pick<SupportTrip, 'status'>): boolean => ['draft', 'planning', 'decided', 'completed'].includes(t.status);
/** Kaldırılacak kayıt yalnız misafir olabilir ve kalacak ikinci bir kayıt gerekir. */
export const canMerge = (t: Pick<SupportTrip, 'status' | 'members'>): boolean => isOpenTrip(t) && t.members.length > 1 && t.members.some((m) => m.isGuest);
/** Adlar maskeli olduğu için kayıtlar sıra numarasıyla anılır; sıra sunucunun katılma sırasıdır. */
export const memberNumber = (members: readonly SupportMember[], id: string): number => members.findIndex((m) => m.id === id) + 1;

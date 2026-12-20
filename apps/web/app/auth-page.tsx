// Web'in fotoğraflı sayfa kalıbı (giriş, giriş bağlantısı, e-posta izni onayı, abonelikten çıkış; ileride kayıt,
// üyelik, gizlilik). Ortak düzen @travel/auth-layout'ta; burada yalnız web'in marka satırı ve Türkçe metni.
import { AuthPhotoLayout, type PhotoName } from '@travel/auth-layout';
import type { ReactNode } from 'react';

export function AuthPage({ photo, children }: { photo: PhotoName; children: ReactNode }) {
  return (
    <AuthPhotoLayout
      photo={photo}
      lang="tr"
      className="ap-auto"
      brand={
        <>
          <span className="ap-mark" aria-hidden="true">
            t
          </span>
          travel
        </>
      }
      title="Hafta sonu planı doğadan başlar"
      lead="Kapalı beta sürümü; yeni hesaplar davetle açılır."
    >
      {children}
    </AuthPhotoLayout>
  );
}

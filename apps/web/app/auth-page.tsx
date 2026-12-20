// Web'in fotoğraflı sayfa kalıbı (giriş, giriş bağlantısı, e-posta izni onayı, abonelikten çıkış; ileride kayıt,
// üyelik, gizlilik). Ortak düzen @travel/auth-layout'ta; burada yalnız web'in marka satırı ve Türkçe metni.
import { AuthPhotoLayout, type PhotoName, type VideoName } from '@travel/auth-layout';
import type { ReactNode } from 'react';

export function AuthPage({ photo, video, children }: { photo: PhotoName; video?: VideoName; children: ReactNode }) {
  return (
    <AuthPhotoLayout
      photo={photo}
      {...(video === undefined ? {} : { video })}
      lang="tr"
      className="ap-auto"
      brand={
        <>
          <span className="ap-mark" aria-hidden="true">
            b
          </span>
          birezerve
        </>
      }
      title="Hafta sonu planı doğadan başlar"
      lead="Kapalı beta sürümü; yeni hesaplar davetle açılır."
    >
      {children}
    </AuthPhotoLayout>
  );
}

import { redirect } from 'next/navigation';

// Katılım ekranının ve API'nin gösterdiği adres. [HUKUK-UZMAN] Ayrı aydınlatma metni gelene kadar (G-60) gizlilik
// sayfasındaki taslağa gider.
export default function NoticePage(): never {
  redirect('/gizlilik');
}

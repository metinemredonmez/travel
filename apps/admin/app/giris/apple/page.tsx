'use client';
// Apple ile giriş dönüşü (ADM-16): giriş ekranının aynısı, dönüşü işleyip doğrulayıcı kodu adımına geçer.
import { LoginScreen } from '@/components/login-screen';

export default function AppleReturnPage() {
  return <LoginScreen social="apple" />;
}

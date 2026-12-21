'use client';
// Google ile giriş dönüşü (ADM-16): giriş ekranının aynısı, dönüşü işleyip doğrulayıcı kodu adımına geçer.
import { LoginScreen } from '@/components/login-screen';

export default function GoogleReturnPage() {
  return <LoginScreen social="google" />;
}

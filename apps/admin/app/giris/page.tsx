'use client';
// Admin girişi (ADM-S, ADM-14, ADM-15, ADM-16). Ekranın kendisi components/login-screen.tsx'te; /giris/google ve
// /giris/apple dönüş sayfaları da aynı ekranı çizer.
import { LoginScreen } from '@/components/login-screen';

export default function LoginPage() {
  return <LoginScreen />;
}

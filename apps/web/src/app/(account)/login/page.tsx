import type { Metadata } from 'next';
import { LoginForm } from '@/components/account/login-form';

export const metadata: Metadata = { title: 'Sign in' };

export default function Page() {
  return <LoginForm />;
}

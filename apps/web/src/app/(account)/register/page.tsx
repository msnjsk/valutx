import type { Metadata } from 'next';
import { RegisterFlow } from '@/components/account/register-flow';

export const metadata: Metadata = { title: 'Create account' };

export default function Page() {
  return <RegisterFlow />;
}

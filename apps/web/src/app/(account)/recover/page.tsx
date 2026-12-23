import type { Metadata } from 'next';
import { RecoverFlow } from '@/components/account/recover-flow';

export const metadata: Metadata = { title: 'Use recovery key' };

export default function Page() {
  return <RecoverFlow />;
}

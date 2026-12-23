import type { Metadata } from 'next';
import { ReceivedShare } from '@/components/received-share';

export const metadata: Metadata = {
  title: 'Shared with you',
  robots: { index: false, follow: false },
};

export default function Page() {
  return <ReceivedShare />;
}

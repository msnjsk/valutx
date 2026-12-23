import Link from 'next/link';
import { PageTitle } from '@/components/page-title';

export default function NotFound() {
  return (
    <>
      <PageTitle>Page not found</PageTitle>
      <Link href="/" className="font-medium text-accent-ink underline underline-offset-4">
        Go to the vault
      </Link>
    </>
  );
}

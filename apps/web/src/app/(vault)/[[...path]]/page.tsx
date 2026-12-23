import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { VaultPage } from '@/components/vault-page';
import { findPage } from '@/lib/navigation';

interface Props {
  params: Promise<{ path?: string[] }>;
}
const pageOf = async ({ params }: Props) => findPage(`/${((await params).path ?? []).join('/')}`);

export async function generateMetadata(props: Props): Promise<Metadata> {
  const page = await pageOf(props);
  return page && page.title !== 'Vault' ? { title: page.title } : {};
}

/** One route for the whole vault. The browser changes pages itself, so that it works offline. */
export default async function Page(props: Props) {
  const page = await pageOf(props);
  if (!page) notFound();
  if (page.kind === 'settings' && !page.isExact) redirect(`/settings/${page.slug}`);
  return <VaultPage />;
}

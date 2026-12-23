import { EmptyState } from '@vaultx/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PageTitle } from '@/components/page-title';
import { Folders } from '@/components/vault/folders';
import { Generator } from '@/components/vault/generator';
import { SecurityCentre } from '@/components/vault/security-centre';
import { SectionItems } from '@/components/vault/section-items';
import { findSection } from '@/lib/navigation';

interface Props {
  params: Promise<{ section: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const section = findSection((await params).section);
  return section ? { title: section.label } : {};
}

export default async function SectionPage({ params }: Props) {
  const { section: slug } = await params;
  const section = findSection(slug);
  if (!section) notFound();
  return (
    <>
      <PageTitle>{section.label}</PageTitle>
      {section.listsItems ? (
        <SectionItems slug={slug} />
      ) : slug === 'folders' ? (
        <Folders />
      ) : slug === 'security' ? (
        <SecurityCentre />
      ) : slug === 'generator' ? (
        <div className="max-w-xl rounded-lg border border-line bg-surface p-5">
          <Generator />
        </div>
      ) : (
        <div className="rounded-lg border border-line bg-surface">
          <EmptyState icon={section.icon} title={section.empty.title}>
            {section.empty.text}
          </EmptyState>
        </div>
      )}
    </>
  );
}

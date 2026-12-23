import { EmptyState } from '@vaultx/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ItemTable } from '@/components/item-table';
import { PageTitle } from '@/components/page-title';
import { findSection } from '@/lib/navigation';

interface Props {
  params: Promise<{ section: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const section = findSection((await params).section);
  return section ? { title: section.label } : {};
}

export default async function SectionPage({ params }: Props) {
  const section = findSection((await params).section);
  if (!section) notFound();
  return (
    <>
      <PageTitle>{section.label}</PageTitle>
      {section.listsItems ? (
        <ItemTable section={section} />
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

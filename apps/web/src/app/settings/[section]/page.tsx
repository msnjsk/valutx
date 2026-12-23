import { cn } from '@vaultx/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PageTitle } from '@/components/page-title';
import { SETTINGS_SECTIONS } from '@/lib/navigation';

interface Props {
  params: Promise<{ section: string }>;
}

async function currentSection({ params }: Props) {
  const { section: slug } = await params;
  return SETTINGS_SECTIONS.find((section) => section.slug === slug);
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const section = await currentSection(props);
  return section ? { title: `${section.label} settings` } : {};
}

export default async function SettingsPage(props: Props) {
  const current = await currentSection(props);
  if (!current) notFound();
  return (
    <>
      <PageTitle>Settings</PageTitle>
      <div className="gap-8 md:flex">
        <nav aria-label="Settings" className="mb-5 md:w-44 md:shrink-0">
          <ul className="flex flex-wrap gap-0.5 md:flex-col">
            {SETTINGS_SECTIONS.map(({ slug, label }) => (
              <li key={slug}>
                <Link
                  href={`/settings/${slug}`}
                  aria-current={slug === current.slug ? 'page' : undefined}
                  className={cn(
                    'block rounded-md px-2.5 py-1.5 text-sm text-ink-muted hover:bg-hover hover:text-ink',
                    slug === current.slug && 'bg-hover font-medium text-ink',
                  )}
                >
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <section className="flex-1 rounded-lg border border-line bg-surface p-5">
          <h2 className="font-semibold">{current.label}</h2>
          <p className="mt-1 max-w-prose text-sm text-ink-muted">{current.text}</p>
          <p className="mt-4 text-sm text-ink-muted">
            {current.slug === 'appearance'
              ? 'Change the theme with the theme button in the top bar.'
              : 'These settings are not available yet.'}
          </p>
        </section>
      </div>
    </>
  );
}

import { EmptyState } from '@vaultx/ui';
import type { NavItem } from '@/lib/navigation';

const COLUMNS = ['Name', 'Category', 'Username', 'Website', 'Folder', 'Last updated'];

export function ItemTable({ section }: { section: NavItem }) {
  // Every row of a single-category page would repeat the same category.
  const columns = section.itemType ? COLUMNS.filter((name) => name !== 'Category') : COLUMNS;
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-surface">
      <table className="w-full text-left text-sm">
        <thead className="max-md:sr-only">
          <tr className="border-b border-line text-ink-muted">
            {columns.map((name) => (
              <th key={name} scope="col" className="px-4 py-2.5 font-medium">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td colSpan={columns.length}>
              <EmptyState icon={section.icon} title={section.empty.title}>
                {section.empty.text}
              </EmptyState>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

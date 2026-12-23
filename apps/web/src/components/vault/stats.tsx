/** A row of figures. A dash stands for "not known", which is not the same as zero. */
export function Stats({ values }: { values: readonly (readonly [string, number | string])[] }) {
  return (
    <dl className="mb-4 flex flex-wrap gap-px overflow-hidden rounded-lg border border-line bg-line">
      {values.map(([label, value]) => (
        <div
          key={label}
          className="flex min-w-36 flex-1 flex-col-reverse justify-end bg-surface px-4 py-3"
        >
          <dt className="text-sm text-ink-muted">{label}</dt>
          <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
export const UNKNOWN = '–';

import type { StatItem } from "@/module-sdk";

/**
 * The report's figures on a phone, as running words. Six cells of the wide
 * strip would leave room for two of the lines the report is opened for.
 */
export function ReportFigures({ items }: { items: StatItem[] }) {
  return (
    <dl className="flex flex-wrap gap-x-3 text-xs">
      {items.map((item) => (
        <div key={item.key} className="flex gap-1">
          <dt className="text-on-secondary">{item.label}:</dt>
          <dd className="font-semibold tabular-nums text-on">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

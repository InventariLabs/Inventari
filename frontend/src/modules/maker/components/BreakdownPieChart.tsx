import { Suspense, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui/Card";
import { lazyPart } from "@/module-sdk";
import { overheadParts } from "@/modules/maker/components/overheadParts";
import type { CostBreakdownResponse } from "@/modules/maker/types/maker";
import { EmptyState } from "@/components/ui/EmptyState";

const BreakdownDonut = lazyPart(
  () => import("@/modules/maker/components/BreakdownDonut"),
);

interface BreakdownPieChartProps {
  breakdown: CostBreakdownResponse;
}

const PIE_COLORS = [
  "#0d9488", // teal-600
  "#f59e0b", // amber-500
  "#6366f1", // indigo-500
  "#ef4444", // red-500
  "#8b5cf6", // violet-500
  "#10b981", // emerald-500
  "#f97316", // orange-500
  "#3b82f6", // blue-500
];

function shortTemplateId(id: string): string {
  return id.slice(0, 8);
}

/**
 * Pie chart of a CostBreakdownResponse. Entries with a `null` cost (no
 * layer-average rate) are skipped: `missing_cost_lines` lists them.
 */
export function BreakdownPieChart({ breakdown }: BreakdownPieChartProps) {
  const { t } = useTranslation("maker");

  const slices = useMemo(() => {
    const ingredients = breakdown.entries
      .filter((e) => e.cost !== null)
      .map((e, index) => ({
        name: e.child_template_name ?? shortTemplateId(e.child_template_id),
        // A run may take one ingredient on two lines, so the id alone is no key.
        fullId: `${e.child_template_id}:${index}`,
        value: Number(e.cost ?? "0"),
        percentage: e.percentage_of_total,
      }));
    // The shares are of the whole total, so fixed costs and labour need slices
    // of their own to fill the circle.
    const overheads = overheadParts(breakdown).map((part) => ({
      name: t(
        part.kind === "fixed" ? "pricing.fixedCost" : "pricing.labourCost",
      ),
      fullId: part.kind,
      value: Number(part.cost),
      percentage: part.percentage,
    }));
    return [...ingredients, ...overheads]
      .map((slice, idx) => ({
        ...slice,
        color: PIE_COLORS[idx % PIE_COLORS.length] as string,
      }))
      .sort((a, b) => b.value - a.value);
  }, [breakdown, t]);

  if (slices.length === 0) {
    return <EmptyState variant="compact" title={t("preview.chart.empty")} />;
  }

  return (
    <Card className="p-4 space-y-3">
      <h3 className="text-xs uppercase tracking-widest text-on-muted font-medium px-1">
        {t("preview.chart.title")}
      </h3>
      <div className="h-56 w-full">
        <Suspense fallback={null}>
          <BreakdownDonut slices={slices} />
        </Suspense>
      </div>
      {/* Laid out by the page, not the chart: a chart legend has a fixed
          height, and a product name that wraps would paint over the heading
          below. */}
      <ul className="flex flex-wrap gap-x-3 gap-y-1 px-1 text-xs text-on-secondary">
        {slices.map((slice) => (
          <li
            key={slice.fullId}
            className="flex min-w-0 max-w-full items-start gap-1.5"
          >
            <span
              aria-hidden="true"
              className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: slice.color }}
            />
            <span className="row-name">{slice.name}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

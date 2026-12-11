import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from "recharts";
import { Card } from "@/components/ui/Card";
import { formatNumberLocale, formatQuantityValue } from "@/utils/formatters";
import { overheadParts } from "@/modules/maker/components/overheadParts";
import type { CostBreakdownResponse } from "@/modules/maker/types/maker";
import { EmptyState } from "@/components/ui/EmptyState";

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

function formatPct(pct: string | null): string {
  if (!pct) return "—";
  // The share is not a measured quantity, but it is still a number the
  // reader reads: write it the way the shared formatter writes quantities,
  // not the way the wire sent it ("33.333333%").
  return `${formatQuantityValue(pct)}%`;
}

/**
 * Pie chart visualisation of a CostBreakdownResponse.
 *
 * Skips entries with `null` cost (no layer-average rate) — those are
 * already surfaced separately in `missing_cost_lines`.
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
    // The shares are of the whole total, so fixed costs and labour take their
    // own slices — a chart of the ingredients alone would not fill the circle.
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
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={slices}
              dataKey="value"
              nameKey="name"
              innerRadius={45}
              outerRadius={75}
              paddingAngle={2}
              stroke="none"
            >
              {slices.map((slice) => (
                <Cell key={slice.fullId} fill={slice.color} />
              ))}
            </Pie>
            <Tooltip
              contentStyle={{
                background: "var(--color-surface-card)",
                border: "1px solid var(--color-border)",
                borderRadius: 8,
                fontSize: 12,
              }}
              formatter={(_value, _name, item) => {
                const payload = item.payload as (typeof slices)[number];
                return [
                  `${formatNumberLocale(payload.value, 2)} (${formatPct(payload.percentage)})`,
                  payload.name,
                ];
              }}
            />
          </PieChart>
        </ResponsiveContainer>
      </div>
      {/* The legend is laid out by the page, not by the chart: a product name
          that wraps needs the height its lines take, and a fixed chart legend
          painted over the heading below it. */}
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

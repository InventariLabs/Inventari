import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from "recharts";
import { formatNumberLocale, formatQuantityValue } from "@/utils/formatters";

export interface DonutSlice {
  name: string;
  fullId: string;
  value: number;
  percentage: string | null;
  color: string;
}

function formatPct(pct: string | null): string {
  if (!pct) return "—";
  // The wire sends "33.333333%"; written the way quantities are.
  return `${formatQuantityValue(pct)}%`;
}

/**
 * The drawing of `BreakdownPieChart`, apart so that the chart library is
 * downloaded when a chart is drawn and not with the screens that may draw one.
 */
export default function BreakdownDonut({ slices }: { slices: DonutSlice[] }) {
  return (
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
            const payload = item.payload as DonutSlice;
            return [
              `${formatNumberLocale(payload.value, 2)} (${formatPct(payload.percentage)})`,
              payload.name,
            ];
          }}
        />
      </PieChart>
    </ResponsiveContainer>
  );
}

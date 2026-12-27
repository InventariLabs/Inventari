import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

/** A location's average over its limited shelves, as one plain segment. */
export function AverageFill({
  average,
  capped = false,
  size = "regular",
}: {
  average: number;
  /** A shelf under it is over its limit, and counts as 100% here. */
  capped?: boolean;
  size?: "regular" | "compact";
}) {
  const { t } = useTranslation("warehouse");
  const sentence = capped
    ? t("occupancy.averageCapped", { fill: average })
    : t("occupancy.average", { fill: average });
  return (
    <span className="flex items-center gap-2" title={sentence}>
      <span
        aria-hidden="true"
        className={cn(
          "flex overflow-hidden rounded bg-surface-raised",
          size === "compact" ? "h-1.5 w-10" : "h-2 w-32",
        )}
      >
        <span
          className="h-full bg-blue-400"
          style={{ width: `${Math.min(average, 100)}%` }}
        />
      </span>
      <span className="text-xs tabular-nums text-on-secondary">
        {size === "compact"
          ? t("occupancy.percent", { fill: average })
          : sentence}
      </span>
    </span>
  );
}

import { useTranslation } from "react-i18next";
import { AlertTriangle, CheckCircle2 } from "lucide-react";

export type StockCoverageTone = "ok" | "partial" | "none";

interface StockCoverageProps {
  /** Required lines with enough on the shelf. */
  available: number;
  /** Required lines in total; optional ones count towards neither. */
  total: number;
  /** Pass the tone when the caller already computed it, to avoid two answers. */
  tone?: StockCoverageTone;
  /** Icon size; 12 sits inside a Badge, 14 beside body text. */
  iconSize?: number;
}

const ICONS = {
  ok: CheckCircle2,
  partial: AlertTriangle,
  none: AlertTriangle,
} as const;

export function toneForCoverage(
  available: number,
  total: number,
): StockCoverageTone {
  if (total > 0 && available === total) return "ok";
  return available > 0 ? "partial" : "none";
}

/**
 * How much of a recipe is on the shelf, in one notation everywhere: "4/5", not
 * a percentage, which hides how many ingredients are missing.
 *
 * Inline content only: the recipe card wraps it in a Badge, the maker screens
 * in a line of muted text.
 */
export function StockCoverage({
  available,
  total,
  tone,
  iconSize = 12,
}: StockCoverageProps) {
  const { t } = useTranslation("common");
  const resolved = tone ?? toneForCoverage(available, total);
  const Icon = ICONS[resolved];

  return (
    <>
      <Icon size={iconSize} aria-hidden className="shrink-0" />
      <span aria-hidden>
        {available}/{total} {t("stockCoverage.label")}
      </span>
      {/* A screen reader would read the ratio as "5 slash 5 in stock". */}
      <span className="sr-only">
        {t("stockCoverage.summary", { available, total })}
      </span>
    </>
  );
}

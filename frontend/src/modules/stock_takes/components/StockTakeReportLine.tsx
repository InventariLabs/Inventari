import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { PhoneListRow } from "@/module-sdk";
import { isOut } from "@/modules/stock_takes/countField";
import type { StockTakeItem } from "@/modules/stock_takes/types/stock-takes";
import type { TranslateFn } from "@/types/i18n";
import { toAmount } from "@/utils/formatters";
import { LOCATION_PATH_SEPARATOR } from "@/utils/helpers";
import StockTakeAway from "./StockTakeAway";

interface Props {
  item: StockTakeItem;
  /** What tells this line from another of the same product. */
  marks: string[];
  /** The reason chosen for the difference, in words; empty without one. */
  reason: string;
}

/** Every quantity on this page is an amount *of something* — the same unit
 * the counting card showed when the number was typed, written the way the
 * reader's language writes numbers. */
function withUnit(
  t: TranslateFn,
  quantity: number | string | null | undefined,
  unit: string | null,
  rounding?: string | null,
): string {
  if (quantity == null) return "—";
  return formatQuantityLocalized(t, quantity, unit, rounding) || "—";
}

/** What accounts for the difference, in the chosen reason and the typed
 * words; empty where nobody gave either. */
function explanationOf(item: StockTakeItem, reason: string): string {
  if (!item.discrepancy_reason_code && !item.notes) return "";
  return [reason, item.discrepancy_reason, item.notes]
    .filter(Boolean)
    .join(" — ");
}

/** What the count saw of the line besides its figure. */
function ReportLineChecks({ item }: { item: StockTakeItem }) {
  const { t } = useTranslation(["stock_takes"]);
  return (
    <>
      {/* Why the records and the count may part without a difference. */}
      <StockTakeAway line={item} productName={item.item_name ?? ""} />
      {/* Which rows were looked at twice, and whether the two looks agreed. A
          recount that confirms the first number is the strongest thing a stock
          take can say; one that does not is worth knowing before anybody
          trusts the figure. */}
      {(item.counts ?? []).length > 1 && (
        <p className="text-xs text-on-secondary">
          {(() => {
            const passes = item.counts ?? [];
            const first = passes[passes.length - 2].quantity;
            const second = passes[passes.length - 1].quantity;
            return t(
              first === second
                ? "report.countedTwiceAgreed"
                : "report.countedTwiceDisagreed",
              { first, second },
            );
          })()}
        </p>
      )}
    </>
  );
}

/** The size of the difference, or that nobody counted the line. */
function ReportLineBadges({ item }: { item: StockTakeItem }) {
  const { t } = useTranslation(["stock_takes"]);
  const difference = toAmount(item.difference);
  const tolerated = item.is_discrepancy === 0;
  return (
    <>
      {difference != null && difference !== 0 && (
        <Badge
          // A difference the tolerance accepted is not a discrepancy: it asked
          // for no explanation and got none, and the words say so. A surplus
          // is not an error either: it reads as the Overstock figure does, a
          // shortfall as Understock.
          variant={tolerated || difference > 0 ? "info" : "warning"}
          className="text-[10px] whitespace-nowrap"
        >
          {tolerated && `${t("report.withinTolerance")} `}
          {difference > 0 ? "+" : ""}
          {withUnit(
            t,
            difference,
            item.uom_symbol?.trim() || null,
            item.uom_rounding,
          )}
        </Badge>
      )}
      {/* Counted: — is easy to read past; this says what the dash is, in the
          same words as the figure over the list. */}
      {item.counted_quantity == null && !isOut(item) && (
        <Badge variant="outline" className="text-[10px]">
          {t("report.itemNotCounted")}
        </Badge>
      )}
    </>
  );
}

/** One line of the report on a wide screen. */
export function ReportLineCard({ item, marks, reason }: Props) {
  const { t } = useTranslation(["stock_takes"]);
  const explanation = explanationOf(item, reason);
  return (
    <Card className="p-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
      <div className="flex-1 min-w-0">
        <p className="font-medium text-on break-words">{item.item_name}</p>
        {item.shelf_location && (
          <p className="text-xs text-on-muted">
            {t("report.location")}: {item.shelf_location}
          </p>
        )}
        {marks.length > 0 && (
          <p className="text-xs text-on-muted">{marks.join(" • ")}</p>
        )}
        <ReportLineChecks item={item} />
        {/* The count found the difference; this is the only place that says
            what made it. */}
        {explanation && (
          <p className="text-xs text-on-secondary whitespace-pre-wrap">
            {explanation}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm sm:shrink-0">
        <span className="text-on-secondary whitespace-nowrap">
          {t("item.expected")}:{" "}
          <strong>
            {withUnit(
              t,
              item.system_quantity,
              item.uom_symbol?.trim() || null,
              item.uom_rounding,
            )}
          </strong>
        </span>
        <span className="text-on-secondary whitespace-nowrap">
          {t("item.counted")}:{" "}
          <strong>
            {withUnit(
              t,
              item.counted_quantity,
              item.uom_symbol?.trim() || null,
              item.uom_rounding,
            )}
          </strong>
        </span>
        <ReportLineBadges item={item} />
      </div>
    </Card>
  );
}

/** A line's place as told from the counted one, which is named over the
 * list; null for the counted place itself. */
function placeWithin(
  path: string | null | undefined,
  countedPlace: string | null | undefined,
): string | null {
  if (!path) return null;
  const names = path.split(LOCATION_PATH_SEPARATOR);
  const counted = names.indexOf(countedPlace ?? "");
  return names.slice(counted + 1).join(LOCATION_PATH_SEPARATOR) || null;
}

/**
 * The same line on a phone: what was counted beside the name, what was expected
 * first in the grey text under it. An amount in a column of its own would leave
 * that text too narrow for six lines to fit a screen.
 */
export function ReportLineRow({
  item,
  marks,
  reason,
  countedPlace,
}: Props & {
  /** The storage that was counted, named over the list. */
  countedPlace: string | null | undefined;
}) {
  const { t } = useTranslation(["stock_takes"]);
  const amount = (quantity: number | string | null | undefined) =>
    withUnit(t, quantity, item.uom_symbol?.trim() || null, item.uom_rounding);
  // One run of words: a line each for the place, the marks and the reason
  // makes the row too tall for six of them to fit a screen.
  const quiet = [
    t("item.expectedAmount", { amount: amount(item.system_quantity) }),
    placeWithin(item.shelf_location, countedPlace),
    ...marks,
    explanationOf(item, reason),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <PhoneListRow
      title={item.item_name}
      badges={
        <>
          <ReportLineBadges item={item} />
          <span className="ml-auto text-sm md:text-base font-medium leading-snug md:leading-snug tabular-nums text-on">
            {amount(item.counted_quantity)}
          </span>
        </>
      }
    >
      <p className="mt-0.5 whitespace-pre-wrap break-words text-xs leading-tight text-on-muted">
        {quiet}
      </p>
      <ReportLineChecks item={item} />
    </PhoneListRow>
  );
}

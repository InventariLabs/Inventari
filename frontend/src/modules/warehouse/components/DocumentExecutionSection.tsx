import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Layers,
  MinusCircle,
  Package,
  PlusCircle,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { PHONE_QUERY, StatStrip } from "@/module-sdk";
import { unitLabel } from "@/lib/i18nHelpers";
import { groupLinesByUnit } from "@/lib/unitQuantities";
import {
  figureOwner,
  getDocumentLineStatus,
  handledLinesSummary,
  isHandledLineStatus,
  isRaisedTypedCount,
  lineCorrectionDelta,
  lineExecutedQuantity,
} from "@/modules/warehouse/lineStatus";
import { correctionStockSign } from "@/modules/warehouse/types";
import { formatQuantityLocale } from "@/utils/formatters";
import type { TranslateFn } from "@/types/i18n";
import type { WarehouseDocument } from "@/modules/warehouse/types";

interface SummaryTile {
  key: string;
  icon: typeof Clock3;
  iconClassName: string;
  label: string;
  value: string;
}

interface DocumentExecutionSectionProps {
  document: WarehouseDocument;
  isCorrection: boolean;
}

interface UnitQuantities {
  unit: string | null;
  /** How many distinct products the summed quantity covers. */
  productCount: number;
  /** The product's name, when the sum covers just one. */
  productName: string | null;
  planned: number;
  executed: number;
  change: number;
  added: number;
  removed: number;
}

// At most three decimals, with the interface language's decimal mark.
const formatQuantity = (value: number) =>
  formatQuantityLocale(String(value), 3);

/**
 * Quantities per unit, never added across units; a line with no unit is a group
 * of its own (docs/subsystems/UOM.md).
 *
 * A sum is one product's measure only while its unit holds one product (two
 * batches of it still count as one). So each group says how many products it
 * covers, and a mixed named unit prints the count beside the sum: "10/10 pcs.
 * (2 products)".
 */
function buildUnitQuantities(document: WarehouseDocument): UnitQuantities[] {
  // A correction's lines are signed deltas, and stock moves by delta ×
  // correction_sign(original type): a minus on a dispatch-like original, such
  // as a scrap, puts goods back. The delta's own sign would name those
  // "Removed".
  const stockSign = correctionStockSign(document.corrects_document_type);
  return groupLinesByUnit(document.lines, (line) => line.uom?.symbol).map(
    (group) => {
      let planned = 0;
      let executed = 0;
      let change = 0;
      let added = 0;
      let removed = 0;
      for (const line of group.lines) {
        const linePlanned = Number(
          line.expected_quantity ?? line.quantity ?? 0,
        );
        const stockPlanned = stockSign * linePlanned;
        if (stockPlanned > 0) added += stockPlanned;
        if (stockPlanned < 0) removed += Math.abs(stockPlanned);
        const lineExecuted = lineExecutedQuantity(line, document.status);
        executed += lineExecuted;
        change += lineCorrectionDelta(line);
        // A count typed on the receive sheet and then raised was never a plan:
        // what came in is the whole of it.
        planned += isRaisedTypedCount(line, lineExecuted, linePlanned)
          ? lineExecuted
          : linePlanned;
      }
      // The identity the server counts its unit groups by, so two lines read as
      // one product on both.
      const productCount = new Set(
        group.lines.map(
          (line) =>
            line.product_template_id || line.item_id || line.name || line.id,
        ),
      ).size;
      return {
        unit: group.unit,
        productCount,
        productName: productCount === 1 ? (group.lines[0].name ?? null) : null,
        planned,
        executed,
        change,
        added,
        removed,
      };
    },
  );
}

function mixesProducts(groups: UnitQuantities[]): boolean {
  return groups.some((group) => group.unit !== null && group.productCount > 1);
}

/**
 * Where one unit mixes products a figure covers only part of the document, so
 * each says which product it is, or how many it adds up.
 */
function whose(
  t: TranslateFn,
  group: UnitQuantities,
  partial: boolean,
): string {
  if (!partial) return "";
  const owner = figureOwner(
    t,
    group.unit === null ? 1 : group.productCount,
    group.productName,
  );
  return owner ? ` (${owner})` : "";
}

function unitSuffix(t: TranslateFn, unit: string | null): string {
  const label = unitLabel(t, unit);
  return label ? ` ${label}` : "";
}

/** One amount per unit, e.g. "18 pcs. · 12.5 kg". */
function formatAmounts(
  t: TranslateFn,
  groups: UnitQuantities[],
  pick: (group: UnitQuantities) => number,
): string {
  return groups
    .map(
      (group) => `${formatQuantity(pick(group))}${unitSuffix(t, group.unit)}`,
    )
    .join(" · ");
}

/** One executed/planned pair per unit, e.g. "18/20 pcs. · 26/30 pack". */
function formatPairs(
  t: TranslateFn,
  groups: UnitQuantities[],
  partial = false,
): string {
  return groups
    .map(
      (group) =>
        `${formatQuantity(group.executed)}/${formatQuantity(group.planned)}${unitSuffix(t, group.unit)}${whose(t, group, partial)}`,
    )
    .join(" · ");
}

/**
 * Where a unit mixes products, a change says whose it is: the product's name,
 * or how many products it adds up.
 */
function changeOwner(
  t: TranslateFn,
  group: UnitQuantities,
  partial: boolean,
): string {
  if (!partial) return "";
  if (group.unit !== null && group.productCount > 1) {
    return ` (${t("detail.changeProductsCount", { count: group.productCount })})`;
  }
  return group.productName ? ` (${group.productName})` : "";
}

/** One signed corrected change per unit, e.g. "−45 pcs." or "+2 kg". */
function formatChanges(
  t: TranslateFn,
  groups: UnitQuantities[],
  partial = false,
): string {
  return groups
    .filter((group) => group.change !== 0)
    .map(
      (group) =>
        `${group.change > 0 ? "+" : ""}${formatQuantity(group.change)}${unitSuffix(t, group.unit)}${changeOwner(t, group, partial)}`,
    )
    .join(" · ");
}

interface SummaryContext {
  isCorrection: boolean;
  isExecutionPhase: boolean;
  singleUnit: boolean;
  handledCount: number;
  exceptionCount: number;
  executedQuantity: number;
  plannedQuantity: number;
  addedQty: number;
  removedQty: number;
  groups: UnitQuantities[];
}

/**
 * The sentence under the figures. During execution it names both the line count
 * and the quantity, so the two cannot be confused. Quantities stay one pair per
 * unit; a unit of several products keeps its pair with their count, so no unit
 * drops out, the rule the receiving summary and the documents list follow too.
 */
function buildSummaryText(
  t: TranslateFn,
  document: WarehouseDocument,
  context: SummaryContext,
): string | null {
  const {
    isCorrection,
    isExecutionPhase,
    singleUnit,
    handledCount,
    exceptionCount,
    executedQuantity,
    plannedQuantity,
    addedQty,
    removedQty,
    groups,
  } = context;
  const partial = mixesProducts(groups);
  const lineCount = handledLinesSummary(
    t,
    handledCount,
    document.lines.length,
    exceptionCount,
  );
  if (isCorrection) {
    // A correction has no done lines, and a minus is not less progress than a
    // plus, so no status is shown, as on the line list and the printout.
    if (groups.length === 0) return null;
    // These figures are product changes, not a unit's progress, so they take no
    // product count.
    return t("detail.correctionSummary", {
      added:
        singleUnit && !partial
          ? formatQuantity(addedQty)
          : formatAmounts(t, groups, (group) => group.added),
      removed:
        singleUnit && !partial
          ? formatQuantity(removedQty)
          : formatAmounts(t, groups, (group) => group.removed),
    });
  }
  // A single-unit sentence carries its unit: beside a line reading "3/5 pcs.",
  // a bare "quantity 4/4" leaves the reader guessing. A group with no unit
  // prints the plain pair.
  const namedUnit = singleUnit ? Boolean(groups[0]?.unit) : false;
  if (isExecutionPhase) {
    if (singleUnit && !namedUnit) {
      return t("detail.executionSummaryDetailed", {
        lineSummary: lineCount,
        doneUnits: formatQuantity(executedQuantity),
        plannedUnits: formatQuantity(plannedQuantity),
      });
    }
    return groups.length === 0
      ? lineCount
      : t("detail.executionSummaryDetailedPerUnit", {
          lineSummary: lineCount,
          progress: formatPairs(t, groups, partial),
        });
  }
  if (singleUnit && !namedUnit) {
    return t("detail.executionSummary", {
      done: formatQuantity(executedQuantity),
      expected: formatQuantity(plannedQuantity),
    });
  }
  return groups.length === 0
    ? lineCount
    : t("detail.executionSummaryPerUnit", {
        progress: formatPairs(t, groups, partial),
      });
}

function correctedSummary(
  document: WarehouseDocument,
  isCorrection: boolean,
  groups: UnitQuantities[],
  t: TranslateFn,
): { hasCorrections: boolean; changeText: string } {
  if (isCorrection) return { hasCorrections: false, changeText: "" };
  if (!document.lines.some((line) => lineCorrectionDelta(line) !== 0)) {
    return { hasCorrections: false, changeText: "" };
  }
  return {
    hasCorrections: true,
    changeText: formatChanges(t, groups, mixesProducts(groups)),
  };
}

/** The badges over the summary: exceptions, a corrected mark, or done count. */
function SummaryBadges({
  isExecutionPhase,
  exceptionCount,
  hasCorrections,
  needsAttention,
  doneCount,
}: {
  isExecutionPhase: boolean;
  exceptionCount: number;
  hasCorrections: boolean;
  needsAttention: boolean;
  doneCount: number;
}) {
  const { t } = useTranslation("warehouse");
  if (!isExecutionPhase) return null;
  return (
    <>
      {exceptionCount > 0 && (
        <Badge variant="warning">
          {t("detail.summaryExceptions", { count: exceptionCount })}
        </Badge>
      )}
      {hasCorrections && <Badge variant="info">{t("detail.corrected")}</Badge>}
      {!needsAttention && !hasCorrections && (
        <Badge variant="success">
          {t("detail.summaryDone", { count: doneCount })}
        </Badge>
      )}
    </>
  );
}

function CorrectedChangeNote({ changeText }: { changeText: string }) {
  const { t } = useTranslation("warehouse");
  if (!changeText) return null;
  return (
    <p className="text-xs text-on-secondary">
      {t("detail.correctedChange", { change: changeText })}
    </p>
  );
}

export function DocumentExecutionSection({
  document,
  isCorrection,
}: DocumentExecutionSectionProps) {
  const { t } = useTranslation("warehouse");

  const unitQuantities = buildUnitQuantities(document);
  const singleUnit = unitQuantities.length <= 1;
  const plannedQuantity = unitQuantities.reduce(
    (total, group) => total + group.planned,
    0,
  );
  const executedQuantity = unitQuantities.reduce(
    (total, group) => total + group.executed,
    0,
  );
  const addedQty = unitQuantities.reduce(
    (total, group) => total + group.added,
    0,
  );
  const removedQty = unitQuantities.reduce(
    (total, group) => total + group.removed,
    0,
  );
  // A completed correction restates a line without rewriting its booked
  // quantity; the summary counts what the line stands at now and says a
  // correction changed it.
  const { hasCorrections, changeText } = correctedSummary(
    document,
    isCorrection,
    unitQuantities,
    t,
  );

  const lineStatuses = document.lines.map((line) =>
    getDocumentLineStatus(line, document.status),
  );
  const pendingCount = lineStatuses.filter((s) => s === "PENDING").length;
  const partialCount = lineStatuses.filter((s) => s === "PARTIAL").length;
  const exceptionCount = lineStatuses.filter((s) => s === "EXCEPTION").length;
  const doneCount = lineStatuses.filter((s) => s === "DONE").length;
  const handledCount = lineStatuses.filter(isHandledLineStatus).length;
  const remainingCount = pendingCount + partialCount + exceptionCount;
  const needsAttention = remainingCount > 0;

  const isExecutionPhase =
    !isCorrection &&
    (document.status === "CONFIRMED" || document.status === "COMPLETED");

  // One bare figure for a single unit, one figure per unit otherwise: a sum
  // across units is in no unit at all.
  const formatAmountValue = (
    total: number,
    pick: (group: UnitQuantities) => number,
  ) =>
    singleUnit ? formatQuantity(total) : formatAmounts(t, unitQuantities, pick);
  // A tile stands for the whole document, so with several products in one unit
  // there is no quantity tile, only the line count; the summary names each unit
  // itself.
  const mixedUnit = mixesProducts(unitQuantities);
  const quantityTiles = !mixedUnit;

  const tiles: SummaryTile[] = isCorrection
    ? [
        {
          key: "lines",
          icon: Layers,
          iconClassName: "text-on-muted",
          label: t("detail.snapshotLines"),
          value: String(document.lines.length),
        },
        ...(quantityTiles
          ? [
              {
                key: "added",
                icon: PlusCircle,
                iconClassName: "text-accent-600",
                label: t("detail.snapshotDeltaPlus"),
                value: formatAmountValue(addedQty, (group) => group.added),
              },
              {
                key: "removed",
                icon: MinusCircle,
                iconClassName: "text-red-600",
                label: t("detail.snapshotDeltaMinus"),
                value: formatAmountValue(removedQty, (group) => group.removed),
              },
            ]
          : []),
      ]
    : isExecutionPhase
      ? [
          {
            key: "pending",
            icon: Clock3,
            iconClassName: "text-on-muted",
            label: t("detail.lineStatuses.PENDING"),
            value: String(pendingCount),
          },
          {
            key: "partial",
            icon: Activity,
            iconClassName: "text-primary-600",
            label: t("detail.lineStatuses.PARTIAL"),
            value: String(partialCount),
          },
          {
            key: "exception",
            icon: AlertTriangle,
            iconClassName: "text-amber-600",
            label: t("detail.lineStatuses.EXCEPTION"),
            value: String(exceptionCount),
          },
          {
            key: "done",
            icon: CheckCircle2,
            iconClassName: "text-accent-600",
            label: t("detail.lineStatuses.DONE"),
            value: String(doneCount),
          },
        ]
      : [
          {
            key: "lines",
            icon: Layers,
            iconClassName: "text-on-muted",
            label: t("detail.snapshotLines"),
            value: String(document.lines.length),
          },
          ...(quantityTiles
            ? [
                {
                  key: "planned",
                  icon: Package,
                  iconClassName: "text-on-muted",
                  label: t("detail.snapshotPlanned"),
                  value: formatAmountValue(
                    plannedQuantity,
                    (group) => group.planned,
                  ),
                },
              ]
            : []),
        ];

  // A cancelled document has a plan and no progress against it.
  const isCancelled = document.status === "CANCELLED";
  const summaryText = buildSummaryText(t, document, {
    isCorrection,
    isExecutionPhase,
    singleUnit,
    handledCount,
    exceptionCount,
    executedQuantity,
    plannedQuantity,
    addedQty,
    removedQty,
    groups: unitQuantities,
  });

  return (
    <Card className="p-4 sm:p-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[10px] font-medium uppercase tracking-widest text-on-muted">
              {isExecutionPhase
                ? t("detail.summaryTitle")
                : t("detail.snapshotTitle")}
            </p>
            <SummaryBadges
              isExecutionPhase={isExecutionPhase}
              exceptionCount={exceptionCount}
              hasCorrections={hasCorrections}
              needsAttention={needsAttention}
              doneCount={doneCount}
            />
          </div>
          <div className="flex items-center gap-3">
            {!isCancelled && summaryText && (
              <p className="text-sm text-on-secondary">{summaryText}</p>
            )}
            {/* A bar needs one meaningful denominator: several units have
                none, nor does a unit that adds up different products, and a
                cancelled document has no progress. */}
            {!isCorrection &&
              !isCancelled &&
              singleUnit &&
              plannedQuantity > 0 &&
              !mixedUnit && (
                <div className="h-1.5 w-24 bg-surface-raised rounded-full overflow-hidden border border-border/50">
                  <div
                    className="h-full bg-accent-600 transition-all duration-500"
                    style={{
                      width: `${Math.min(100, (executedQuantity / plannedQuantity) * 100)}%`,
                    }}
                  />
                </div>
              )}
          </div>
          <CorrectedChangeNote changeText={changeText} />
          {/* Only while CONFIRMED, where closing is a click away: a COMPLETED
              document has no button behind "ready to close". */}
          {isExecutionPhase && document.status === "CONFIRMED" && (
            <p className="text-xs text-on-muted">
              {remainingCount === 0
                ? t("detail.summaryReady")
                : t("detail.summaryRemaining", {
                    count: remainingCount,
                    exceptions: exceptionCount,
                  })}
            </p>
          )}
        </div>

        <SummaryFigures tiles={tiles} exceptions={exceptionCount} />
      </div>
    </Card>
  );
}

/**
 * Tiles from `md` up, the shared strip on a phone, where exceptions take the
 * warning colour only while there are some.
 */
function SummaryFigures({
  tiles,
  exceptions,
}: {
  tiles: SummaryTile[];
  exceptions: number;
}) {
  const isPhone = useMediaQuery(PHONE_QUERY);
  if (isPhone)
    return (
      <div data-testid="document-operational-snapshot">
        <StatStrip
          phoneRow
          items={tiles.map((tile) => ({
            key: tile.key,
            label: tile.label,
            value: tile.value,
            tone:
              tile.key === "exception" && exceptions > 0
                ? "warning"
                : "default",
          }))}
        />
      </div>
    );
  return (
    <div
      data-testid="document-operational-snapshot"
      className={`grid shrink-0 grid-cols-2 gap-2 ${
        tiles.length === 4
          ? "sm:grid-cols-4"
          : tiles.length === 3
            ? "sm:grid-cols-3"
            : ""
      }`}
    >
      {tiles.map((tile) => {
        const Icon = tile.icon;
        return (
          <div
            key={tile.key}
            className="rounded-xl border border-border bg-surface-raised/50 px-3 py-2.5"
          >
            <div className="flex items-center gap-1.5">
              <Icon size={14} className={tile.iconClassName} />
              <p className="text-[10px] font-medium uppercase tracking-widest text-on-muted">
                {tile.label}
              </p>
            </div>
            <p className="mt-1 text-lg font-semibold tracking-tight text-on">
              {tile.value}
            </p>
          </div>
        );
      })}
    </div>
  );
}

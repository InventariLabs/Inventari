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

// Unit counts written in the interface language: at most three decimals,
// and the mark a reader of that language writes.
const formatQuantity = (value: number) =>
  formatQuantityLocale(String(value), 3);

/**
 * Quantities kept per unit, never added across units: 20 pcs + 12.5 kg +
 * 30 pack is not "62.5", and a line with no unit is a group of its own
 * (docs/subsystems/UOM.md — only what shares a measure is added up). The
 * detail page has always shown each line in its own unit.
 *
 * A unit's summed quantity is one product's own measure only while the unit
 * holds one product: two batches of the same product are still eight pieces
 * of it. So each group also says how many products it covers, and a named
 * unit that mixes several keeps its sum only with that count beside it —
 * "10/10 pcs. (2 products)", never a bare figure that reads as one
 * product's own.
 */
function buildUnitQuantities(document: WarehouseDocument): UnitQuantities[] {
  // A correction's lines are signed deltas on the document it corrects, and
  // the direction stock moves is that document's: the executor applies
  // delta × correction_sign(original type), so a minus on a dispatch-like
  // original — a scrap, say — puts the goods back on the shelf. Reading the
  // delta's own sign alone named those goods "Removed" on a shelf that had
  // just received them.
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
        // A count somebody typed on the receive sheet and then raised was
        // never a plan: what came in is the whole of it.
        planned += isRaisedTypedCount(line, lineExecuted, linePlanned)
          ? lineExecuted
          : linePlanned;
      }
      // The product identity the server counts its unit groups by, so the
      // same two lines read as one product on both.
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

/** Some unit adds up several products, so its figure has to say whose it is. */
function mixesProducts(groups: UnitQuantities[]): boolean {
  return groups.some((group) => group.unit !== null && group.productCount > 1);
}

/**
 * Where one unit mixes products, a figure measures only part of the document:
 * each says which product it is, or how many products it adds up.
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
 * or how many products the unit adds up — never a bare figure that reads as
 * one product's own.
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
 * "Done 3 / Planned 7" counted units while the tiles beside it counted
 * lines, so the same card showed 3 and 0 for the same document with nothing
 * saying they measured different things. During execution both counts are
 * named. The quantity half keeps one pair per unit: a catalogue names a
 * quantity, never a common measure for unlike ones.
 *
 * A unit that holds several products keeps its pair, labelled with how many
 * products it adds up, so no unit drops out of the card — the rule the
 * receiving summary and the documents list follow too. Each product's own
 * quantity stays on the line list.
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
    // A correction has no done lines: its deltas are aimed at the document it
    // corrects, and a minus is not less progress than a plus. The line list
    // and the printout never show a line's status here, and neither does this
    // sentence.
    if (groups.length === 0) return null;
    // A correction states product changes, not a unit's progress: its figures
    // take no product-count label, which belongs beside a unit's total in the
    // progress summary instead.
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
  // A quantity is only a measurement with its unit: a single-unit sentence
  // carries that unit, or a card reading "quantity 4/4" stands beside a line
  // reading "3/5 pcs." and the reader has to guess whether the number is
  // pieces, litres or packs. A group with no unit records none and says so
  // by printing the plain pair.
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

/** What completed corrections changed in a document's summary, if anything. */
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

/** The line saying what completed corrections changed on the receipt. */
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
  // A completed correction restates the line without rewriting its booked
  // done quantity; the summary counts what the line stands at now and says a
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

  // A single-unit document keeps one bare figure; several units keep one
  // figure each, because a sum across them is a number in no unit at all.
  const formatAmountValue = (
    total: number,
    pick: (group: UnitQuantities) => number,
  ) =>
    singleUnit ? formatQuantity(total) : formatAmounts(t, unitQuantities, pick);
  // A tile carries the document's own totals, so it cannot pass off part of
  // them as the whole: a document that mixes products in a unit keeps no
  // quantity tile, and its line count stands beside it. The summary names
  // each remaining unit itself.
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
            {/* A bar needs one denominator that means something: several
                units have none, a cancelled document has no progress, and
                neither does a unit that adds up different products. */}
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
          {/* The instruction strip belongs to the phase where closing is
              a click away. A COMPLETED document's only actions are PDF and
              Duplicate, so "ready to close" here was an instruction with
              no button behind it — and it wore out the sentence that is
              a real instruction one status earlier. */}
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

/** The summary's figures: tiles from `md` up, the shared strip on a phone, where
 * exceptions take the warning colour only while there are some. */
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

import type { ComponentPropsWithRef } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { cn } from "@/lib/utils";
import type { LookupFailure } from "@/modules/warehouse/hooks/useOccupancyLookups";
import { AverageFill } from "./AverageFill";
import { FillBar } from "./FillBar";
import {
  hitsAt,
  statusTone,
  type HitsByLocation,
  type OccupancyEntry,
  type OccupancyNode,
} from "./occupancyModel";
import {
  entryQuantity,
  insideText,
  listedEntries,
  ownContents,
  type Translate,
} from "./occupancyText";
import { useWindowedRows } from "@/modules/shared/hooks/useWindowedRows";

const LOCATION_ROW = 44;
const PRODUCT_ROW = 36;

type TrProps = ComponentPropsWithRef<"tr">;

type TreeRow =
  | { kind: "location"; node: OccupancyNode }
  | { kind: "product"; node: OccupancyNode; entry: OccupancyEntry }
  | { kind: "failure"; node: OccupancyNode; failure: LookupFailure };

interface OccupancyTreeProps {
  /** The rows after the filter and the folds, in walk order. */
  nodes: OccupancyNode[];
  folded: Set<string>;
  /** Shelves whose products are listed under them. */
  opened: Set<string>;
  /** Every product of each opened shelf, once its own read has answered. */
  entries: Map<string, OccupancyEntry[]>;
  /** Opened shelves whose own read failed. */
  failures: Map<string, LookupFailure>;
  hits: HitsByLocation;
  onToggleFold: (id: string) => void;
  onToggleOpen: (id: string) => void;
  onOpenSettings: (node: OccupancyNode) => void;
}

/**
 * The location rows plus the product rows of every opened mixed shelf — or,
 * where the shelf's read failed, a row that says so.
 */
function toRows(
  nodes: OccupancyNode[],
  opened: Set<string>,
  entries: Map<string, OccupancyEntry[]>,
  failures: Map<string, LookupFailure>,
): TreeRow[] {
  return nodes.flatMap((node): TreeRow[] => {
    const row: TreeRow = { kind: "location", node };
    if (!node.cell || !opened.has(node.location_id)) return [row];
    const failure = failures.get(node.location_id);
    if (failure) return [row, { kind: "failure", node, failure }];
    const listed = entries.get(node.location_id);
    if (!listed) return [row];
    return [
      row,
      ...listedEntries(listed).map((entry): TreeRow => ({
        kind: "product",
        node,
        entry,
      })),
    ];
  });
}

/**
 * Every warehouse, zone and shelf as one table: the walk order down the page,
 * a fill bar where a location has a limit, a summary where it holds others.
 * It is the view of a wide screen; a phone goes through the same locations one
 * level at a time (`OccupancyLevel`).
 */
export function OccupancyTree(props: OccupancyTreeProps) {
  const { t } = useTranslation("warehouse");
  const rows = toRows(props.nodes, props.opened, props.entries, props.failures);
  const { listRef, drawn, paddingTop, paddingBottom } =
    useWindowedRows<HTMLTableSectionElement>(rows.length, (index) =>
      rows[index].kind === "location" ? LOCATION_ROW : PRODUCT_ROW,
    );
  const shown = drawn.map(({ index, rowProps }) => ({
    row: rows[index],
    trProps: rowProps as TrProps,
  }));

  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-surface-card">
      <table className="w-full text-sm">
        <thead className="bg-surface-raised text-left text-xs font-medium text-on-secondary">
          <tr>
            <th scope="col" className="px-4 py-2.5">
              {t("occupancy.columns.location")}
            </th>
            <th scope="col" className="px-4 py-2.5">
              {t("occupancy.columns.occupancy")}
            </th>
            <th scope="col" className="px-4 py-2.5">
              {t("occupancy.columns.contents")}
            </th>
            <th scope="col" className="px-4 py-2.5">
              {t("occupancy.columns.walkOrder")}
            </th>
          </tr>
        </thead>
        <tbody ref={listRef} className="divide-y divide-border">
          {paddingTop > 0 && (
            <tr aria-hidden="true" style={{ height: paddingTop }}>
              <td colSpan={4} />
            </tr>
          )}
          {shown.map(({ row, trProps }) =>
            row.kind === "location" ? (
              <LocationRow
                key={row.node.location_id}
                node={row.node}
                trProps={trProps}
                {...props}
              />
            ) : row.kind === "failure" ? (
              <FailureRow
                key={`${row.node.location_id}:failure`}
                node={row.node}
                failure={row.failure}
                trProps={trProps}
              />
            ) : (
              <ProductRow
                key={`${row.node.location_id}:${row.entry.product_template_id}`}
                node={row.node}
                entry={row.entry}
                trProps={trProps}
              />
            ),
          )}
          {paddingBottom > 0 && (
            <tr aria-hidden="true" style={{ height: paddingBottom }}>
              <td colSpan={4} />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/** The one line a location row says about what is inside it. */
function contentsText(node: OccupancyNode, t: Translate): string {
  const { summary, cell } = node;
  const own = ownContents(cell, t);
  if (!summary) return own;
  const inside = insideText(summary, t, { withLimit: true });
  // Goods standing on a parent are in none of its shelves' counts.
  return own
    ? `${t("occupancy.summary.here", { contents: own })} · ${inside}`
    : inside;
}

function LocationRow({
  node,
  folded,
  opened,
  hits: found,
  onToggleFold,
  onToggleOpen,
  onOpenSettings,
  trProps,
}: OccupancyTreeProps & { node: OccupancyNode; trProps: TrProps }) {
  const { t } = useTranslation("warehouse");
  const { cell, summary } = node;
  const isFolded = folded.has(node.location_id);
  const isOpened = opened.has(node.location_id);
  const mixed = (cell?.products ?? 0) > 1;
  const canFold = node.has_children;
  const hits = cell ? hitsAt(found, node.location_id) : [];
  const contents = contentsText(node, t);
  const fill = (
    <>
      {cell ? (
        <FillBar cell={cell} />
      ) : summary?.average_fill != null ? (
        <AverageFill average={summary.average_fill} capped={summary.over > 0} />
      ) : null}
      {/* Only a bar needs telling what it leaves out. */}
      {cell?.unmeasured && cell.fill !== null && (
        <p className="text-xs text-on-secondary">{t("occupancy.unmeasured")}</p>
      )}
    </>
  );

  return (
    <tr
      {...trProps}
      className={cn(
        "align-middle",
        summary ? "bg-surface-raised/50" : "hover:bg-surface-raised/50",
        hits.length > 0 && "bg-yellow-50 dark:bg-yellow-500/10",
      )}
    >
      <td className="px-4 py-2">
        <div
          className="flex min-w-0 items-center gap-1"
          style={{ paddingLeft: `${node.depth * 20}px` }}
        >
          {canFold || mixed ? (
            <Button
              variant="ghost"
              size="inline"
              aria-expanded={canFold ? !isFolded : isOpened}
              aria-label={
                (canFold ? !isFolded : isOpened)
                  ? t("occupancy.collapse", { name: node.name })
                  : t("occupancy.expand", { name: node.name })
              }
              onClick={() =>
                canFold
                  ? onToggleFold(node.location_id)
                  : onToggleOpen(node.location_id)
              }
              className="h-7 w-7 shrink-0 text-on-muted hover:text-on"
            >
              <ChevronRight
                size={16}
                className={cn(
                  "transition-transform",
                  (canFold ? !isFolded : isOpened) && "rotate-90",
                )}
              />
            </Button>
          ) : (
            <span className="h-7 w-7 shrink-0" aria-hidden="true" />
          )}
          {cell ? (
            <Button
              variant="ghost"
              size="inline"
              onClick={() => onOpenSettings(node)}
              className="row-name justify-start px-1 py-0.5 text-left text-sm font-medium text-on truncate"
            >
              {node.name}
            </Button>
          ) : (
            <span className="row-name text-sm font-semibold text-on truncate">
              {node.name}
            </span>
          )}
          {node.short_code && (
            <span className="shrink-0 font-mono text-[10px] uppercase text-on-muted">
              {node.short_code}
            </span>
          )}
          {hits.map((hit) => (
            <span
              key={hit.productId}
              className="shrink-0 rounded-full bg-yellow-100 px-2 py-0.5 text-xs text-yellow-900"
            >
              {formatQuantityLocalized(t, hit.quantity, hit.unit)}
            </span>
          ))}
        </div>
      </td>
      <td className="px-4 py-1">{fill}</td>
      <td className="px-4 py-1 text-xs text-on-secondary">{contents}</td>
      <td className="px-4 py-1 text-xs tabular-nums text-on-secondary">
        {node.sequence ?? ""}
      </td>
    </tr>
  );
}

function ProductRow({
  node,
  entry,
  trProps,
}: {
  node: OccupancyNode;
  entry: OccupancyEntry;
  trProps: TrProps;
}) {
  const { t } = useTranslation("warehouse");
  const tone = statusTone(node.cell?.status ?? "ok");
  return (
    <tr {...trProps} className="bg-surface-raised/30">
      <td className="px-4 py-2">
        <span
          className="row-name block text-sm text-on-secondary truncate"
          style={{ paddingLeft: `${node.depth * 20 + 36}px` }}
        >
          {entry.product_template_name}
        </span>
      </td>
      <td className="px-4 py-1 text-xs tabular-nums text-on-secondary">
        {entry.share === null ? (
          t("occupancy.noLimit")
        ) : (
          <span className={cn(tone.text)}>
            {t("occupancy.share", { fill: entry.share })}
          </span>
        )}
      </td>
      <td className="px-4 py-1 text-xs tabular-nums text-on-secondary">
        {entryQuantity(entry, t)}
      </td>
      <td />
    </tr>
  );
}

/** Under an opened shelf whose own read failed: an empty list would lie. */
function FailureRow({
  node,
  failure,
  trProps,
}: {
  node: OccupancyNode;
  failure: LookupFailure;
  trProps: TrProps;
}) {
  const { t } = useTranslation("warehouse");
  return (
    <tr {...trProps} className="bg-surface-raised/30">
      <td
        colSpan={4}
        className="px-4 py-2"
        // Under the product names it stands in for.
        style={{ paddingLeft: `${node.depth * 20 + 52}px` }}
      >
        <InlineQueryError
          error={failure.error}
          onRetry={failure.retry}
          message={t("errors.loadShelfFailed")}
        />
      </td>
    </tr>
  );
}

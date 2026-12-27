import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/Button";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { useCanWrite } from "@/hooks/useCanWrite";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { cn } from "@/lib/utils";
import { ShelfSettingsSheet } from "@/modules/warehouse/components/ShelfSettingsSheet";
import { useShelfEntries } from "@/modules/warehouse/hooks/useOccupancyLookups";
import { FillBar } from "./FillBar";
import {
  hitsAt,
  parentOf,
  pathOf,
  statusTone,
  type HitsByLocation,
  type OccupancyCell,
  type OccupancyNode,
} from "./occupancyModel";
import {
  entryQuantity,
  insideText,
  listedEntries,
  ownContents,
} from "./occupancyText";
import { useWindowedRows } from "@/modules/shared/hooks/useWindowedRows";

/** A row of two lines; one with a path under its name is taller. */
const ROW = 64;

/**
 * What the router carries to a location opened from the flat list: the entry
 * before it is the list, not the location its back link names.
 */
export interface OccupancyLevelState {
  fromResults?: boolean;
}

interface OccupancyRowsProps {
  nodes: OccupancyNode[];
  /**
   * The flat list of a search or a filter: the locations come from the whole
   * warehouse, so each says where it is and what the search found on it.
   * Without it the rows are the locations of one level.
   */
  found?: { byId: Map<string, OccupancyNode>; hits: HitsByLocation };
}

/** Locations as a phone lists them: one under another, each opening its own. */
export function OccupancyRows({ nodes, found }: OccupancyRowsProps) {
  const { listRef, drawn, paddingTop, paddingBottom } =
    useWindowedRows<HTMLUListElement>(nodes.length, () => ROW);
  const state: OccupancyLevelState | undefined = found && {
    fromResults: true,
  };
  return (
    <ul
      ref={listRef}
      className="divide-y divide-border rounded-xl border border-border bg-surface-card"
    >
      {paddingTop > 0 && (
        <li aria-hidden="true" style={{ height: paddingTop }} />
      )}
      {drawn.map(({ index, rowProps }) => {
        const node = nodes[index];
        return (
          <li key={node.location_id} {...rowProps}>
            <Link
              to={`/warehouse/occupancy/${node.location_id}`}
              state={state}
              className={cn(
                buttonVariants({ variant: "ghost", size: "row" }),
                "min-h-record-row justify-between px-4",
              )}
            >
              {found ? (
                <FoundRow node={node} {...found} />
              ) : (
                <LevelRow node={node} />
              )}
              <ChevronRight
                size={16}
                aria-hidden="true"
                className="shrink-0 text-on-muted"
              />
            </Link>
          </li>
        );
      })}
      {paddingBottom > 0 && (
        <li aria-hidden="true" style={{ height: paddingBottom }} />
      )}
    </ul>
  );
}

function LevelRow({ node }: { node: OccupancyNode }) {
  const { t } = useTranslation("warehouse");
  const { summary, cell } = node;
  return (
    <>
      <span className="min-w-0 grow">
        <RowName name={node.name} />
        <RowLine
          text={
            summary
              ? insideText(summary, t, { withLimit: false })
              : ownContents(cell, t)
          }
        />
      </span>
      {/* What stands on a location with others inside is told on its level. */}
      {!summary && cell && <RowFill cell={cell} />}
    </>
  );
}

function FoundRow({
  node,
  byId,
  hits,
}: {
  node: OccupancyNode;
  byId: Map<string, OccupancyNode>;
  hits: HitsByLocation;
}) {
  const { t } = useTranslation("warehouse");
  const parent = parentOf(byId, node);
  const lying = hits
    ? hitsAt(hits, node.location_id)
        .map(
          (hit) =>
            `${formatQuantityLocalized(t, hit.quantity, hit.unit)} · ${hit.name}`,
        )
        .join(", ")
    : ownContents(node.cell, t);
  return (
    <>
      <span className="min-w-0 grow">
        <RowName name={node.name} />
        {parent && <RowLine text={pathOf(byId, parent)} />}
        <RowLine text={lying} className="line-clamp-2 text-on-secondary" />
      </span>
      {node.cell && <RowFill cell={node.cell} />}
    </>
  );
}

function RowName({ name }: { name: string }) {
  return (
    <span className="block break-words text-sm font-medium text-on">
      {name}
    </span>
  );
}

function RowLine({ text, className }: { text: string; className?: string }) {
  if (!text) return null;
  return (
    <span
      className={cn(
        "block break-words text-xs font-normal text-on-muted",
        className,
      )}
    >
      {text}
    </span>
  );
}

/** The right end of a row: the fill where there is a limit, else why not. */
function RowFill({ cell }: { cell: OccupancyCell }) {
  const { t } = useTranslation("warehouse");
  if (cell.fill === null || cell.status === "empty") {
    return (
      <span className="shrink-0 text-xs font-normal text-on-muted">
        {cell.status === "empty"
          ? t("occupancy.empty")
          : t("occupancy.noLimit")}
      </span>
    );
  }
  return (
    <span className="shrink-0">
      {/* The bar names its location for a screen reader, and the row it stands
          in begins with that name. */}
      <span aria-hidden="true">
        <FillBar cell={cell} size="compact" />
      </span>
      <span className="sr-only">
        {t("occupancy.percentFull", { fill: cell.fill })}
      </span>
    </span>
  );
}

/**
 * What stands on one location itself: its code, its fill, every product with
 * its share, and the way to its limits. A shelf's level is this alone; a
 * location with others inside shows it above them, under a heading of its own.
 */
export function ShelfContents({
  node,
  cell,
  path,
}: {
  node: OccupancyNode;
  cell: OccupancyCell;
  path: string;
}) {
  const { t } = useTranslation("warehouse");
  const canWrite = useCanWrite("warehouse");
  const canWriteStorages = useCanWrite("locations");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { entries, failures } = useShelfEntries([node.location_id]);
  const failure = failures.get(node.location_id);
  // Until the shelf's own read answers, the overview's part of the list is
  // what there is to show.
  const listed = listedEntries(entries.get(node.location_id) ?? cell.entries);
  const tone = statusTone(cell.status);
  return (
    <section
      aria-label={node.has_children ? undefined : node.name}
      aria-labelledby={node.has_children ? "occupancy-here" : undefined}
      className="space-y-3 rounded-xl border border-border bg-surface-card p-4"
    >
      {node.has_children && (
        <h2 id="occupancy-here" className="text-sm font-semibold text-on">
          {t("occupancy.level.here")}
        </h2>
      )}
      {node.short_code && (
        <p className="break-all font-mono text-xs uppercase text-on-muted">
          {node.short_code}
        </p>
      )}
      <div className="space-y-1">
        <FillBar cell={cell} />
        {/* Only a bar needs telling what it leaves out. */}
        {cell.unmeasured && cell.fill !== null && (
          <p className="text-xs text-on-secondary">
            {t("occupancy.unmeasured")}
          </p>
        )}
      </div>
      {failure && (
        <InlineQueryError
          error={failure.error}
          onRetry={failure.retry}
          message={t("errors.loadShelfFailed")}
        />
      )}
      {listed.length > 0 ? (
        <ul className="divide-y divide-border border-y border-border">
          {listed.map((entry) => (
            <li
              key={entry.product_template_id}
              className="flex items-baseline justify-between gap-3 py-2"
            >
              <span className="min-w-0">
                <span className="block break-words text-sm text-on">
                  {entry.product_template_name}
                </span>
                <span className="block text-xs tabular-nums text-on-secondary">
                  {entryQuantity(entry, t)}
                </span>
              </span>
              {/* Without any limit here the bar above has said so for all. */}
              {cell.fill !== null && (
                <span
                  className={cn(
                    "shrink-0 text-right text-xs tabular-nums",
                    entry.share === null ? "text-on-secondary" : tone.text,
                  )}
                >
                  {entry.share === null
                    ? t("occupancy.noLimit")
                    : t("occupancy.share", { fill: entry.share })}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        !failure &&
        cell.products === 0 && (
          <p className="text-sm text-on-secondary">
            {t("occupancy.map.nothing")}
          </p>
        )
      )}
      <Button
        variant="outline"
        onClick={() => setSettingsOpen(true)}
        className="w-full"
      >
        {t("occupancy.map.setLimits")}
      </Button>
      {settingsOpen && (
        <ShelfSettingsSheet
          location={{
            id: node.location_id,
            name: node.name,
            sequence: node.sequence,
            full_path: path,
          }}
          canWrite={canWrite}
          canWriteStorages={canWriteStorages}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </section>
  );
}

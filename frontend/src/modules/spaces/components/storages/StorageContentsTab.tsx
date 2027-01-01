import { useEffect, useState } from "react";
import { TableOrCards } from "@/module-sdk";
import { useTranslation } from "react-i18next";
import { MoveRight, PackageOpen, PackagePlus, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { EmptyState, EmptyStateAction } from "@/components/ui/EmptyState";
import LoadingSpinner from "@/components/LoadingSpinner";
import { Pagination } from "@/module-sdk";
import { QueryError } from "@/components/ui/QueryResult";
import {
  CHILDREN_PAGE_SIZE,
  useStorageChildren,
} from "@/modules/spaces/hooks/useStorageChildren";
import type { StorageLocationSummary } from "@/types";

interface StorageContentsTabProps {
  parent: Pick<StorageLocationSummary, "id" | "items_count">;
  /** Whether the organization keeps module-owned places out of the lists. */
  excludeModuleContexts: boolean;
  canWrite: boolean;
  onSelect: (id: string) => void;
  /** Opens the move picker with these locations. */
  onMove: (ids: string[]) => void;
  onShowProducts: () => void;
  /** Left out where a product cannot be added to this location. */
  onAddProduct?: () => void;
}

/**
 * What stands directly inside the selected location, as a table (UI_GUIDELINES §14.1).
 * A leaf says it has nothing inside and points at the Products tab instead of showing
 * an empty table.
 */
export function StorageContentsTab({
  parent,
  excludeModuleContexts,
  canWrite,
  onSelect,
  onMove,
  onShowProducts,
  onAddProduct,
}: StorageContentsTabProps) {
  const { t } = useTranslation(["locations", "common"]);
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const [skip, setSkip] = useState(0);
  useEffect(() => setSkip(0), [parent.id]);
  const { data, isLoading, isError, error, refetch } = useStorageChildren(
    parent.id,
    {
      excludeModuleContexts,
      skip,
    },
  );
  const children = data?.items ?? [];
  // A checked location that has moved away, or belongs to a location other than the
  // selected one, is not in this table and not part of the action.
  const selected = new Set(
    children.map((child) => child.id).filter((id) => checked.has(id)),
  );

  const toggle = (id: string) =>
    setChecked(() => {
      const next = new Set(selected);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  if (isLoading) return <LoadingSpinner />;
  if (isError)
    return <QueryError error={error} onRetry={() => void refetch()} />;

  if (children.length === 0) {
    return (
      <EmptyState
        icon={PackageOpen}
        // No locations inside, but its products are on the Products tab.
        title={
          parent.items_count > 0
            ? t("locations:contents.noLocationsInside")
            : t("locations:contents.emptyTitle")
        }
        description={
          parent.items_count > 0
            ? t("locations:contents.emptyDescription")
            : t("locations:contents.emptyDescriptionNone")
        }
        // A button to a tab with nothing in it sends the reader nowhere.
        primaryAction={
          parent.items_count > 0 ? (
            <EmptyStateAction
              label={t("locations:contents.showProducts")}
              onClick={onShowProducts}
            />
          ) : onAddProduct ? (
            <EmptyStateAction
              // Outline: the header's add location is the view's one filled action.
              variant="outline"
              label={t("locations:detail.addProductHere")}
              onClick={onAddProduct}
              leftIcon={PackagePlus}
            />
          ) : undefined
        }
      />
    );
  }

  const rowFor = (child: StorageLocationSummary) => ({
    id: child.id,
    name: child.name,
    code: child.short_code,
    type: child.location_type?.name,
    inside: child.direct_children_count,
    products: child.subtree_items_count,
  });

  return (
    <div className="space-y-3">
      {canWrite && selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-inset px-3 py-2">
          <span className="text-sm text-on-secondary">
            {t("locations:contents.selected", { count: selected.size })}
          </span>
          <Button
            size="sm"
            onClick={() => onMove([...selected])}
            leftIcon={<MoveRight size={16} />}
          >
            {t("locations:reorg.moveTo")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setChecked(new Set())}
            leftIcon={<X size={16} />}
          >
            {t("locations:contents.clearSelection")}
          </Button>
        </div>
      )}

      {/* Columns, or on a phone the same rows as full-width targets. */}
      <TableOrCards
        below="sm"
        table={
          <div className="relative overflow-x-auto rounded-xl border border-border">
            <table className="w-full table-fixed text-sm">
              <thead className="bg-surface-inset text-left text-xs uppercase tracking-wide text-on-muted">
                <tr>
                  {canWrite && (
                    <th scope="col" className="w-10 px-3 py-2">
                      <span className="sr-only">
                        {t("locations:contents.selectColumn")}
                      </span>
                    </th>
                  )}
                  <th scope="col" className="px-3 py-2">
                    {t("locations:contents.name")}
                  </th>
                  <th scope="col" className="w-[14%] px-3 py-2">
                    {t("locations:contents.code")}
                  </th>
                  <th scope="col" className="w-[18%] px-3 py-2">
                    {t("locations:contents.type")}
                  </th>
                  <th scope="col" className="w-[12%] px-3 py-2 text-right">
                    {t("locations:contents.inside")}
                  </th>
                  <th scope="col" className="w-[12%] px-3 py-2 text-right">
                    {t("locations:contents.products")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {children.map((child) => {
                  const row = rowFor(child);
                  return (
                    <tr
                      key={row.id}
                      className="cursor-pointer hover:bg-surface-raised"
                      onClick={() => onSelect(row.id)}
                    >
                      {canWrite && (
                        <td
                          className="px-3 py-2.5"
                          onClick={(event) => event.stopPropagation()}
                        >
                          <Checkbox
                            touchTarget
                            aria-label={t("locations:contents.selectRow", {
                              name: row.name,
                            })}
                            checked={selected.has(row.id)}
                            onChange={() => toggle(row.id)}
                          />
                        </td>
                      )}
                      <td className="px-3 py-2.5">
                        <Button
                          variant="ghost"
                          size="inline"
                          className="max-w-full break-words text-left text-sm font-medium text-on hover:underline"
                          onClick={(event) => {
                            event.stopPropagation();
                            onSelect(row.id);
                          }}
                        >
                          {row.name}
                        </Button>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs text-on-secondary">
                        {row.code ?? "—"}
                      </td>
                      <td className="break-words px-3 py-2.5 text-xs text-on-secondary">
                        {row.type ?? "—"}
                      </td>
                      <td className="px-3 py-2.5 text-right text-xs tabular-nums text-on-secondary">
                        {row.inside}
                      </td>
                      <td className="px-3 py-2.5 text-right text-xs tabular-nums text-on-secondary">
                        {row.products}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        }
        cards={
          <ul className="divide-y divide-border rounded-xl border border-border">
            {children.map((child) => {
              const row = rowFor(child);
              return (
                <li key={row.id} className="flex items-center gap-3">
                  {canWrite && (
                    <label
                      htmlFor={`location-select-${row.id}`}
                      className="flex min-w-11 self-stretch cursor-pointer items-center justify-center"
                    >
                      <Checkbox
                        id={`location-select-${row.id}`}
                        aria-label={t("locations:contents.selectRow", {
                          name: row.name,
                        })}
                        checked={selected.has(row.id)}
                        onChange={() => toggle(row.id)}
                      />
                    </label>
                  )}
                  <Button
                    variant="ghost"
                    size="row"
                    onClick={() => onSelect(row.id)}
                    className="min-w-0 flex-1 justify-between"
                  >
                    <span className="min-w-0">
                      <span className="block break-words text-sm font-medium text-on">
                        {row.name}
                      </span>
                      <span className="block break-words text-xs text-on-muted">
                        {[row.code, row.type].filter(Boolean).join(" · ") ||
                          "—"}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-sm tabular-nums text-on">
                        {row.products}
                      </span>
                      <span className="block text-[10px] text-on-muted">
                        {t("locations:card.unit", { count: row.products })}
                      </span>
                    </span>
                  </Button>
                </li>
              );
            })}
          </ul>
        }
      />

      {(data?.total ?? 0) > CHILDREN_PAGE_SIZE && (
        <Pagination
          skip={skip}
          limit={CHILDREN_PAGE_SIZE}
          total={data?.total ?? 0}
          onPrev={() => setSkip((s) => Math.max(s - CHILDREN_PAGE_SIZE, 0))}
          onNext={() => setSkip((s) => s + CHILDREN_PAGE_SIZE)}
        />
      )}
    </div>
  );
}

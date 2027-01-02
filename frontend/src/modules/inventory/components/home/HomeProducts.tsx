import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { Search } from "lucide-react";
import { QueryError } from "@/components/ui/QueryResult";
import { useCanAddProduct, useCanWrite } from "@/hooks/useCanWrite";
import { ListHead, PhoneList, useLocationsById } from "@/module-sdk";
import { ConsumeDialog } from "@/modules/inventory/components/ConsumeDialog";
import ItemEditModal from "@/modules/inventory/components/ItemEditModal";
import ItemPhoneRow from "@/modules/inventory/components/items/ItemPhoneRow";
import ItemsEmptyState from "@/modules/inventory/components/items/ItemsEmptyState";
import ProductCard from "@/modules/inventory/components/ProductCard";
import {
  useHiddenItemCount,
  useItems,
  useOutOfStockCount,
} from "@/modules/inventory/hooks/useItems";
import { useOpenProductParam } from "@/modules/inventory/hooks/useOpenProductParam";
import { useOpenRow } from "@/modules/inventory/hooks/useOpenRow";
import { useStockExit } from "@/modules/inventory/hooks/useStockExit";
import { emptiedFromId } from "@/modules/inventory/lib/emptiedFrom";
import type { ListRow } from "@/modules/inventory/lib/packs";
import { pageTotal } from "@/modules/inventory/utils/pageTotal";
import type { Item } from "@/types";
import { RowsSkeleton } from "./RowsSkeleton";

/** How many products the page names; the product list holds the rest. */
const NEWEST_LIMIT = 10;

interface HomeProductsProps {
  excludeModuleContexts: boolean;
  /** The page's address writes, which the edit dialog's `?open=` joins. */
  writeParams: Parameters<typeof useOpenProductParam>[0];
}

/** The newest products in the product list's own rows, and the way to search them all. */
export function HomeProducts({
  excludeModuleContexts,
  writeParams,
}: HomeProductsProps) {
  const { t } = useTranslation(["items", "inventory", "common"]);
  const scope = { exclude_module_contexts: excludeModuleContexts };
  const list = useItems(
    {
      ...scope,
      per_product: true,
      sort_by: "created_at",
      sort_order: "desc",
      offset: 0,
      limit: NEWEST_LIMIT,
    },
    true,
  );
  const { total, totalCapped } = pageTotal(list.data);

  return (
    <section className="space-y-2">
      {total > 0 && <SearchLink label={t("items:searchPlaceholder")} />}
      <ListHead
        title={t("inventory:home.recentlyAdded")}
        {...(total > 0 && {
          linkLabel: totalCapped
            ? t("common:dashboard.viewAll")
            : t("common:dashboard.allCount", { number: total }),
          linkHref: "/inventory/items",
        })}
      />
      {list.isError ? (
        <QueryError
          error={list.error}
          message={t("items:loadFailed")}
          onRetry={() => void list.refetch()}
        />
      ) : !list.data ? (
        <RowsSkeleton />
      ) : list.data.items.length === 0 ? (
        <NoProducts excludeModuleContexts={excludeModuleContexts} />
      ) : (
        <NewestProducts rows={list.data.items} writeParams={writeParams} />
      )}
    </section>
  );
}

/** Looks like the product list's search field and opens that list ready to type in. */
function SearchLink({ label }: { label: string }) {
  return (
    <Link
      to="/inventory/items"
      state={{ focusSearch: true }}
      className="relative flex h-control w-full items-center rounded-lg border border-border bg-surface-card pl-10 pr-3 text-sm text-on-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Search size={16} aria-hidden="true" className="absolute left-3" />
      <span className="truncate">{label}</span>
    </Link>
  );
}

function NewestProducts({
  rows,
  writeParams,
}: {
  rows: ListRow[];
  writeParams: HomeProductsProps["writeParams"];
}) {
  const canWrite = useCanWrite("items");
  const card = useOpenRow(rows);
  const [editingId, setEditingId] = useOpenProductParam(writeParams);
  const [consumed, setConsumed] = useState<Item | null>(null);
  const exit = useStockExit();
  const places = useLocationsById(
    rows.flatMap((row) => [row.location_id, emptiedFromId(row) ?? ""]),
  );
  const storages = useMemo(() => [...places.byId.values()], [places.byId]);
  // No place is printed while pending: "Unknown" is for one the answer does not hold.
  const placesPending = places.isLoading || places.isPlaceholderData;

  return (
    <>
      <PhoneList>
        {rows.map((row, index) => (
          <ItemPhoneRow
            key={row.id}
            item={row}
            titleAs="h3"
            storages={placesPending ? undefined : storages}
            canWrite={canWrite}
            onItemClick={card.open}
            onConsume={() => setConsumed(row)}
            onSwipeExit={exit.mutate}
            isSelected={false}
            onToggleSelect={ignoreSelection}
            swipeHint={index === 0}
          />
        ))}
      </PhoneList>

      <ConsumeDialog
        key={consumed?.id ?? "closed"}
        open={consumed !== null}
        item={consumed}
        onConfirm={async (...answer) => {
          if (!consumed) return;
          await exit.mutateAsync(consumed.id, ...answer);
          setConsumed(null);
        }}
        onCancel={() => setConsumed(null)}
      />

      {card.openRow && (
        <ProductCard
          item={card.openRow}
          onClose={card.close}
          onEdit={() => setEditingId(card.openRow!.id)}
        />
      )}
      {editingId && (
        <ItemEditModal itemId={editingId} onClose={() => setEditingId(null)} />
      )}
    </>
  );
}

/** These rows are never selected: bulk work stays on the product list. */
const ignoreSelection = () => undefined;

/** The product list's own answer to an empty list: why, and what to do about it. */
function NoProducts({
  excludeModuleContexts,
}: {
  excludeModuleContexts: boolean;
}) {
  const navigate = useNavigate();
  const canWrite = useCanWrite("items");
  const canAddProduct = useCanAddProduct();
  const hiddenCount = useHiddenItemCount(
    excludeModuleContexts,
    false,
    0,
    false,
    true,
  );
  const outOfStock = useOutOfStockCount(
    { exclude_module_contexts: excludeModuleContexts },
    0,
    false,
  );
  return (
    <ItemsEmptyState
      hasFilters={false}
      hiddenCount={hiddenCount}
      outOfStock={{
        count: outOfStock,
        show: () => navigate("/inventory/items?filter=used-up"),
      }}
      canWrite={canWrite}
      canAddProduct={canAddProduct}
    />
  );
}

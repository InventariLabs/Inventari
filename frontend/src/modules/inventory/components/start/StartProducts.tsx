import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { Search } from "lucide-react";
import { QueryError } from "@/components/ui/QueryResult";
import { useFilteredList } from "@/hooks/useFilteredList";
import { useCanAddProduct, useCanWrite } from "@/hooks/useCanWrite";
import { cn } from "@/lib/utils";
import {
  ListHead,
  Pagination,
  PhoneList,
  useIsHomeProfile,
  useLocationsById,
} from "@/module-sdk";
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

/** A page of the newest products; the product list holds them all. */
const PAGE_SIZE = 10;

interface StartProductsProps {
  excludeModuleContexts: boolean;
}

/**
 * The newest products in the product list's own rows, a page at a time, and the way to
 * search them all: one row per product in a home, per record elsewhere. The page is in
 * the address, so Back from a product returns to it.
 */
export function StartProducts({ excludeModuleContexts }: StartProductsProps) {
  const { t } = useTranslation(["items", "inventory", "common"]);
  const perProduct = useIsHomeProfile();
  const { skip, limit, setSkip, onPrev, onNext, writeParams } = useFilteredList(
    {},
    { limit: PAGE_SIZE },
  );
  const list = useItems(
    {
      exclude_module_contexts: excludeModuleContexts,
      per_product: perProduct || undefined,
      sort_by: "created_at",
      sort_order: "desc",
      offset: skip,
      limit,
    },
    true,
  );
  const { total, totalCapped } = pageTotal(list.data);

  // A page past the end (its last product used up, an old address) gives way to the
  // last page there is.
  const pastTheEnd =
    !list.isPlaceholderData && list.data?.items.length === 0 && skip > 0;
  useEffect(() => {
    if (pastTheEnd) setSkip(total - 1);
  }, [pastTheEnd, total, setSkip]);

  // Turning a page starts reading at the top of the list, not where the arrows are.
  const top = useRef<HTMLElement>(null);
  const turn = (step: () => void) => () => {
    step();
    top.current?.scrollIntoView?.({ block: "start" });
  };

  return (
    <section ref={top} className="space-y-2">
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
      ) : !list.data || pastTheEnd ? (
        <RowsSkeleton />
      ) : list.data.items.length === 0 ? (
        <NoProducts excludeModuleContexts={excludeModuleContexts} />
      ) : (
        <div
          className={cn(
            list.isPlaceholderData && "pointer-events-none opacity-50",
          )}
        >
          <NewestProducts rows={list.data.items} writeParams={writeParams} />
        </div>
      )}
      {!list.isError && (
        <Pagination
          skip={skip}
          limit={limit}
          total={total}
          totalCapped={totalCapped}
          onPrev={turn(onPrev)}
          onNext={turn(onNext)}
        />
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
  writeParams: Parameters<typeof useOpenProductParam>[0];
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

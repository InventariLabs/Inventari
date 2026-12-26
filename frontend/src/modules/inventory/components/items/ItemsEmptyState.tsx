import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import {
  EyeOff,
  Package,
  Pencil,
  Plus,
  SearchX,
  Settings,
  X,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/Button";
import { EmptyState, EmptyStateAction } from "@/components/ui/EmptyState";
import { queryKeys } from "@/hooks/queries/keys";
import { useDebounce } from "@/module-sdk";
import { itemsApi } from "@/lib/api/items";
import { productTemplatesApi } from "@/lib/api/productTemplates";
import { ProductDefinitionSheet } from "@/modules/shared/components/ProductDefinitionSheet";

/** The products an empty list leaves out because they are out of stock. */
export interface OutOfStockMatches {
  /** Null until the count is in. */
  count: number | null;
  /** Lists them. */
  show: () => void;
}

interface ItemsEmptyStateProps {
  hasFilters: boolean;
  searchTerm?: string;
  onClearSearch?: () => void;
  /** Widens the list back — the way out of a filter or chip that matched. */
  onClearFilters?: () => void;
  /** Rows the module filter keeps off the list; 0 until a probe says more. */
  hiddenCount?: number;
  outOfStock?: OutOfStockMatches;
  /** Whether to offer the first product — the form asks for `items:write`. */
  canWrite?: boolean;
  /** Adding also needs the locations read, so it can be missing beside a write. */
  canAddProduct?: boolean;
}

/** How long typing must rest before the lookup runs — the list's own wait. */
const SEARCH_SETTLE_MS = 400;

/** Whether the template has any record: held, used up (at zero), or archived.
 *  Archived rows carry no template id, so the archive is matched by name. */
async function templateHasRecord(
  templateId: string,
  name: string,
): Promise<boolean> {
  const live = await itemsApi.getAll({
    template_ids: templateId,
    include_empty: true,
    limit: 1,
  });
  if (live.items.length > 0) return true;
  const archived = await itemsApi.getArchived({ search: name, limit: 50 });
  return archived.items.some((i) => i.name === name);
}

/**
 * A search that found nothing on the list. The list is of what is held, so a
 * product that exists only as a definition — one created inside a recipe or
 * a BOM — is not on it, and "no results" over a name the reader just made is
 * a false answer. The catalogue knows the name: when it has one, say so and
 * offer to put it in a location.
 */
function SearchEmptyState({
  searchTerm,
  onClearSearch,
  canWrite,
  canAddProduct,
}: {
  searchTerm: string;
  onClearSearch: () => void;
  canWrite: boolean;
  canAddProduct: boolean;
}) {
  const { t } = useTranslation("items");
  // The catalogue knowing a name does not mean the product has never been in
  // a location: a stocked row can be missing from the list only because a
  // location or chip narrowed it, and a used-up or archived record sits on
  // its own tab. So a match counts as "definition only" when it has no record
  // at all. The endpoint refuses a one-letter search, and the lookup follows
  // the settled term — the one the list waits for — not every key.
  const lookupTerm = useDebounce(searchTerm, SEARCH_SETTLE_MS);
  const [editing, setEditing] = useState<string | null>(null);
  const lookupEnabled = lookupTerm.length >= 2;
  const { data: definedMatch, isPending } = useQuery({
    queryKey: queryKeys.productTemplates.search(lookupTerm),
    queryFn: async () => {
      const matches = await productTemplatesApi.search(lookupTerm, 5);
      const hasRecord = await Promise.all(
        matches.map((m) => templateHasRecord(m.id, m.name)),
      );
      return matches.find((_, i) => !hasRecord[i]) ?? null;
    },
    staleTime: 30_000,
    enabled: lookupEnabled,
  });

  // Until the lookup answers, "no results" would be the wrong answer shown
  // first.
  if (lookupTerm !== searchTerm || (lookupEnabled && isPending)) return null;

  if (definedMatch) {
    return (
      <>
        {editing && (
          <ProductDefinitionSheet
            templateId={editing}
            onClose={() => setEditing(null)}
          />
        )}
        <EmptyState
          icon={Package}
          title={t("empty.definedMatchTitle", { name: definedMatch.name })}
          description={
            canAddProduct
              ? t("empty.definedMatchDescription")
              : t("empty.definedMatchDescriptionReadOnly")
          }
          primaryAction={
            canAddProduct ? (
              <Link
                to={`/inventory/items/add?name=${encodeURIComponent(definedMatch.name)}`}
                className={buttonVariants({ size: "lg" })}
              >
                <Plus size={20} />
                {t("addProduct")}
              </Link>
            ) : undefined
          }
          secondaryAction={
            canWrite ? (
              <Button
                size="lg"
                variant="outline"
                leftIcon={<Pencil size={20} />}
                onClick={() => setEditing(definedMatch.id)}
              >
                {t("empty.editProduct")}
              </Button>
            ) : undefined
          }
        />
      </>
    );
  }
  return (
    <EmptyState
      icon={SearchX}
      title={t("empty.noSearchResultsTitle")}
      description={t("empty.noSearchResultsDescription", { term: searchTerm })}
      primaryAction={
        <Button size="lg" onClick={onClearSearch}>
          {t("empty.clearSearch")}
        </Button>
      }
    />
  );
}

/** Why nothing is held, told as an instruction only to who can follow it. */
function emptyListText(
  t: TFunction<"items">,
  definedOnly: boolean,
  canAddProduct: boolean,
): string {
  if (definedOnly) {
    return canAddProduct
      ? t("empty.definedWithoutStock")
      : t("empty.definedWithoutStockReadOnly");
  }
  return canAddProduct ? t("empty.addFirst") : t("empty.addFirstReadOnly");
}

/**
 * Nothing to list, but products that are out of stock match: "no results"
 * would say they do not exist.
 */
function OutOfStockEmptyState({
  count,
  onShow,
  searchTerm,
  otherAction,
}: {
  count: number;
  onShow: () => void;
  searchTerm?: string;
  otherAction?: ReactNode;
}) {
  const { t } = useTranslation("items");
  return (
    <EmptyState
      icon={Package}
      title={t("outOfStock.title", { count })}
      description={
        searchTerm
          ? t("outOfStock.descriptionSearch", { term: searchTerm })
          : t("outOfStock.description")
      }
      primaryAction={
        <Button size="lg" onClick={onShow}>
          {t("showUsedUp")}
        </Button>
      }
      secondaryAction={otherAction}
    />
  );
}

/** The way out other than showing what is out of stock. */
function OtherWayOut({
  searchTerm,
  onClearSearch,
  onClearFilters,
  isFiltered,
  canAddProduct,
}: {
  searchTerm?: string;
  onClearSearch?: () => void;
  onClearFilters?: () => void;
  isFiltered: boolean;
  canAddProduct: boolean;
}) {
  const { t } = useTranslation("items");
  const clear =
    searchTerm && onClearSearch
      ? { label: t("empty.clearSearch"), run: onClearSearch }
      : isFiltered && onClearFilters
        ? { label: t("empty.clearFilters"), run: onClearFilters }
        : null;
  if (clear) {
    return (
      <Button size="lg" variant="outline" onClick={clear.run}>
        {clear.label}
      </Button>
    );
  }
  return canAddProduct ? (
    <Link
      to="/inventory/items/add"
      className={buttonVariants({ size: "lg", variant: "outline" })}
    >
      <Plus size={20} />
      {t("addProduct")}
    </Link>
  ) : null;
}

/**
 * The empties of the product list, told apart: products that are out of
 * stock are counted and offered, a filter that found nothing offers the way
 * back, an organization without products yet is
 * offered its first one, and a list the module-data policy narrowed to zero
 * names the switch. Asking to add a product to a filter was the old single
 * answer to all three — over an account that had products.
 */
export default function ItemsEmptyState({
  hasFilters,
  searchTerm,
  onClearSearch,
  onClearFilters,
  hiddenCount = 0,
  outOfStock,
  canWrite = true,
  canAddProduct = canWrite,
}: ItemsEmptyStateProps) {
  const { t } = useTranslation("items");
  const navigate = useNavigate();
  // Any other narrowing — a chip, a picker, a module filter — owes the same
  // answer: nothing matches, and here is how to widen the list.
  const isFiltered = hasFilters;
  // Only an un-narrowed empty list may speak for the module filter: "no
  // results" for a search the reader typed is a different answer.
  const isHidden = !hasFilters && hiddenCount > 0;
  const outOfStockCount = outOfStock ? outOfStock.count : 0;
  // The list is of what is held, so a product that so far exists only as a
  // definition — one created inside a recipe — is not on it. An empty list
  // over such products says where they are, instead of "no products" and an
  // invitation to add the first one.
  const { data: definedCount, isError: countFailed } = useQuery({
    queryKey: queryKeys.productTemplates.count,
    queryFn: productTemplatesApi.count,
    staleTime: 30_000,
    enabled: !hasFilters && !isHidden && outOfStockCount === 0,
  });

  if (outOfStockCount === null) return null;

  if (isHidden) {
    return (
      <EmptyState
        icon={EyeOff}
        title={t("hidden.title")}
        description={t("hidden.description")}
        primaryAction={
          <Button
            size="lg"
            onClick={() => navigate("/settings#module-data")}
            leftIcon={<Settings size={20} />}
          >
            {t("hidden.openSettings")}
          </Button>
        }
        secondaryAction={
          outOfStock && outOfStockCount > 0 ? (
            <Button size="lg" variant="outline" onClick={outOfStock.show}>
              {t("outOfStock.showCount", { number: outOfStockCount })}
            </Button>
          ) : undefined
        }
      />
    );
  }

  if (outOfStock && outOfStockCount > 0) {
    return (
      <OutOfStockEmptyState
        count={outOfStockCount}
        onShow={outOfStock.show}
        searchTerm={searchTerm}
        otherAction={
          <OtherWayOut
            searchTerm={searchTerm}
            onClearSearch={onClearSearch}
            onClearFilters={onClearFilters}
            isFiltered={isFiltered}
            canAddProduct={canAddProduct}
          />
        }
      />
    );
  }

  if (hasFilters && searchTerm && onClearSearch) {
    return (
      <SearchEmptyState
        searchTerm={searchTerm}
        onClearSearch={onClearSearch}
        canWrite={canWrite}
        canAddProduct={canAddProduct}
      />
    );
  }

  return (
    <EmptyState
      icon={isFiltered ? SearchX : Package}
      title={
        isFiltered
          ? t("empty.noSearchResultsTitle", {
              defaultValue: "No matching items",
            })
          : t("empty.title")
      }
      description={
        isFiltered
          ? t("empty.tryFilters")
          : emptyListText(
              t,
              !countFailed && (definedCount ?? 0) > 0,
              canAddProduct,
            )
      }
      primaryAction={
        isFiltered ? (
          onClearFilters ? (
            <EmptyStateAction
              label={t("empty.clearFilters", {
                defaultValue: "Clear filters",
              })}
              onClick={onClearFilters}
              leftIcon={X}
            />
          ) : undefined
        ) : canAddProduct ? (
          <Link
            to="/inventory/items/add"
            className={buttonVariants({ size: "lg" })}
          >
            <Plus size={20} />
            {t("addProduct")}
          </Link>
        ) : undefined
      }
    />
  );
}

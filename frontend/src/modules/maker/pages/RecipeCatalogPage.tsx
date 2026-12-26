import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Factory, FlaskConical, Plus } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { showListControls, useFilteredList } from "@/hooks/useFilteredList";
import { useCanManage, useCanWrite } from "@/hooks/useCanWrite";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListControlBar } from "@/components/ui/ListControlBar";
import { NativeSelect } from "@/components/ui/NativeSelect";
import {
  PHONE_QUERY,
  PageActions,
  Pagination,
  PhoneList,
  PhoneListTop,
  useMediaQuery,
} from "@/module-sdk";
import { QueryResult } from "@/components/ui/QueryResult";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { useMakerRecipeCatalog } from "@/modules/maker/hooks/useRecipes";
import { MakerResultWidget } from "@/modules/maker/components/MakerResultWidget";
import { RecipeCard } from "@/modules/maker/components/RecipeCard";
import { RecipePhoneRow } from "@/modules/maker/components/RecipePhoneRow";
import { RecipeTable } from "@/modules/maker/components/RecipeTable";
import { productsWithSeveralRecipes } from "@/modules/maker/lib/mainRecipe";
import { ProductionCreateSheet } from "@/modules/maker/components/ProductionCreateSheet";
import type {
  RecipeCatalogItem,
  RecipeCatalogResponse,
} from "@/modules/maker/types/maker";

const PAGE_LIMIT = 50;

/** Cards or rows — remembered, because a view switched on every visit is a
 *  preference the reader has to re-state instead of one they hold. */
const VIEW_STORAGE_KEY = "maker:catalog-view";

/** The three orderings the catalog endpoint understands. */
const SORTS = ["newest", "oldest", "name"] as const;
type Sort = (typeof SORTS)[number];

export default function RecipeCatalogPage() {
  const { t } = useTranslation("maker");
  const navigate = useNavigate();
  const { setHeader } = useModulePageHeader();
  // Writing a formula is the manager's side of the split the purpose card
  // promises: a BOM decides what production takes from stock. The floor
  // reads the catalog and produces from it.
  const canManage = useCanManage("maker");
  // Producing is the floor's write — a draft run, no stock moves until it is
  // completed. Without it the catalog is the read both views show.
  const canWrite = useCanWrite("maker");

  const isPhone = useMediaQuery(PHONE_QUERY);
  const list = useFilteredList(
    { sort: { default: "newest", narrows: false } },
    { searchDebounceMs: 300, limit: PAGE_LIMIT },
  );
  const { search, skip } = list;
  const sort = SORTS.find((key) => key === list.values.sort) ?? "newest";
  const [viewMode, setViewMode] = useLocalStorage<"grid" | "list">(
    VIEW_STORAGE_KEY,
    "grid",
  );
  const [produceRecipe, setProduceRecipe] = useState<RecipeCatalogItem | null>(
    null,
  );

  const query = useMakerRecipeCatalog(
    search || undefined,
    sort,
    skip,
    list.limit,
  );
  // A page kept from before a failed refetch must not keep paging.
  const total = query.isError ? 0 : (query.data?.total ?? 0);
  const controlsVisible = showListControls({
    isLoading: query.isLoading,
    total,
    isNarrowed: list.searchInput.trim().length > 0 || sort !== "newest",
  });

  useEffect(() => {
    setHeader({
      title: t("catalog.title"),
      subtitle: t("catalog.subtitle"),
      actions: (
        <PageActions
          size="default"
          actions={[
            {
              id: "production",
              label: t("catalog.viewProduction"),
              menuIcon: <Factory size={16} aria-hidden="true" />,
              variant: "outline",
              onSelect: () => navigate("/maker/production"),
            },
            ...(canManage
              ? [
                  {
                    id: "new",
                    label: isPhone
                      ? t("catalog.newShort")
                      : t("catalog.newRecipe"),
                    icon: <Plus size={16} aria-hidden="true" />,
                    role: "create" as const,
                    variant: "primary" as const,
                    onSelect: () => navigate("/maker/recipes/new"),
                  },
                ]
              : []),
          ]}
        />
      ),
    });
  }, [t, setHeader, navigate, canManage, isPhone]);

  // One literal t() per key: a template literal hides all three from the
  // i18n scanner, which then reports them as orphans.
  const sortLabels: Record<Sort, string> = {
    newest: t("catalog.sort.newest"),
    oldest: t("catalog.sort.oldest"),
    name: t("catalog.sort.name"),
  };

  const searchField = {
    value: list.searchInput,
    onChange: list.setSearchInput,
    placeholder: t("catalog.searchPlaceholder"),
  };
  const produce = canWrite ? setProduceRecipe : undefined;

  const newRecipeButton = canManage ? (
    <Button
      onClick={() => navigate("/maker/recipes/new")}
      leftIcon={<Plus size={16} />}
    >
      {t("catalog.empty.cta")}
    </Button>
  ) : undefined;

  return (
    <div className="flex flex-col gap-2 md:gap-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <ReadOnlyNotice module="maker" />

      {controlsVisible && isPhone && (
        <PhoneListTop
          search={searchField}
          summary={query.data && t("catalog.count", { count: total })}
          sortLabel={sortLabels[sort]}
          sheet={{
            activeCount: 0,
            onClear: () => list.setFilter("sort", "newest"),
            children: (
              <NativeSelect
                label={t("common:phoneList.order")}
                value={sort}
                onChange={(e) => list.setFilter("sort", e.target.value)}
              >
                {SORTS.map((key) => (
                  <option key={key} value={key}>
                    {sortLabels[key]}
                  </option>
                ))}
              </NativeSelect>
            ),
          }}
        />
      )}
      {controlsVisible && !isPhone && (
        <ListControlBar
          search={searchField}
          // Search was the only tool on a catalog that can hold hundreds of
          // BOMs; the endpoint has always accepted these three orderings.
          secondaryFiltersLabel={t("catalog.sortLabel")}
          secondaryFilters={SORTS.map((key) => ({
            key,
            label: sortLabels[key],
            active: sort === key,
            onToggle: () => list.setFilter("sort", key),
          }))}
          viewToggle={{ mode: viewMode, onChange: setViewMode }}
          resultCount={total > 0 ? total : undefined}
        />
      )}

      {/* The month's production result, on production's start. On a phone it
          sits after the recipes: above them it would fill the first screen and
          push the first recipe below the fold. */}
      <div className="order-last md:order-none">
        <MakerResultWidget />
      </div>

      {/* Loading, error-with-retry and empty are the shared components now:
          the page renders all three through them, so the error state has a way
          to try again. */}
      <QueryResult<RecipeCatalogResponse> query={query}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState
              icon={FlaskConical}
              title={
                search ? t("catalog.noMatches.title") : t("catalog.empty.title")
              }
              description={
                search
                  ? t("catalog.noMatches.subtitle", { query: search })
                  : canManage
                    ? t("catalog.empty.subtitle")
                    : t("catalog.empty.subtitleReadOnly")
              }
              primaryAction={search ? undefined : newRecipeButton}
            />
          ) : isPhone ? (
            <PhoneList>
              {data.items.map((recipe) => (
                <RecipePhoneRow
                  key={recipe.id}
                  recipe={recipe}
                  showMain={productsWithSeveralRecipes(data.items).has(
                    recipe.output_template_id,
                  )}
                  onProduce={produce}
                />
              ))}
            </PhoneList>
          ) : viewMode === "list" ? (
            <RecipeTable
              recipes={data.items}
              sort={sort}
              onSortByName={() =>
                list.setFilter("sort", sort === "name" ? "newest" : "name")
              }
              onProduce={produce}
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {data.items.map((recipe, _i, all) => (
                <RecipeCard
                  key={recipe.id}
                  recipe={recipe}
                  showMain={productsWithSeveralRecipes(all).has(
                    recipe.output_template_id,
                  )}
                  onProduce={produce}
                />
              ))}
            </div>
          )
        }
      </QueryResult>

      <Pagination
        skip={skip}
        limit={list.limit}
        total={total}
        onPrev={list.onPrev}
        onNext={list.onNext}
      />

      <ProductionCreateSheet
        open={produceRecipe !== null}
        onClose={() => setProduceRecipe(null)}
        onSuccess={(orderId) => {
          setProduceRecipe(null);
          navigate(`/maker/production/${orderId}`);
        }}
        preselectedProduct={
          produceRecipe
            ? {
                output_template_id: produceRecipe.output_template_id,
                name: produceRecipe.output_template_name ?? produceRecipe.name,
                recipe_id: produceRecipe.id,
              }
            : undefined
        }
      />
    </div>
  );
}

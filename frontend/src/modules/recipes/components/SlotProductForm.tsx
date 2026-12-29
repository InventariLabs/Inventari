import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Check, Search } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { InlineQueryError, QueryFailure } from "@/components/ui/QueryResult";
import { SheetActions, SheetBody, SheetFooter } from "@/components/ui/Sheet";
import { useModules } from "@/contexts/ModulesContext";
import { queryKeys } from "@/hooks/queries/keys";
import {
  productTemplatesApi,
  type ProductTemplate,
} from "@/lib/api/productTemplates";
import { unitLabel } from "@/lib/i18nHelpers";
import {
  QuantityInput,
  useDebounce,
  useLocationsById,
  useOnHandOfProducts,
} from "@/module-sdk";
import type { MealPlanAddition } from "@/modules/recipes/types/mealplans";
import { findFlatUom, useFlatUoms } from "@/modules/shared/hooks/useUoms";
import { formatQuantityValue } from "@/utils/formatters";

/** The product search refuses a single letter. */
const MIN_TERM = 2;
const RESULTS_AT_MOST = 6;

/**
 * For each product found, a line saying where it is and how much of it there
 * is, or that there is none. Empty while that is unknown, and for an account
 * that may not read stock. `failed` is the read of the stock, when it failed.
 */
function useOnHandLines(products: ProductTemplate[]) {
  const { t } = useTranslation("recipes");
  const { isModuleEnabled } = useModules();
  const { data: uoms } = useFlatUoms();
  const stock = useOnHandOfProducts(products.map((product) => product.id));
  const { data, isError } = stock;
  const rows = data?.items ?? [];
  const { byId } = useLocationsById(rows.map((row) => row.location_id));
  const lines = new Map<string, string>();
  if (isError) return { lines, failed: stock };
  if (!data) return { lines, failed: null };

  const none = isModuleEnabled("shopping_lists")
    ? t("meal_planner.none_goes_shopping")
    : t("meal_planner.none_at_home");
  for (const product of products) {
    // More than one row when the product is counted in units that do not add
    // up into one.
    const held = rows.filter((row) => row.template_id === product.id);
    if (held.length === 0) {
      lines.set(product.id, none);
    } else {
      const amount = held
        .map((row) => {
          const quantity = row.packs?.quantity ?? row.quantity;
          const symbol = findFlatUom(uoms, row.uom_id)?.symbol;
          const unit = unitLabel(t, symbol, Number(quantity));
          return `${formatQuantityValue(quantity)} ${unit}`.trim();
        })
        .join(" + ");
      const places = held[0].packs?.places ?? 1;
      const place =
        held.length === 1 && places > 1
          ? t("meal_planner.in_places", { count: places })
          : byId.get(held[0].location_id)?.name;
      const line = t("meal_planner.on_hand", { amount });
      lines.set(product.id, place ? `${place} · ${line}` : line);
    }
  }
  return { lines, failed: null };
}

function ProductMatches({
  products,
  selectedId,
  onSelect,
}: {
  products: ProductTemplate[];
  selectedId: string | undefined;
  onSelect: (product: ProductTemplate) => void;
}) {
  const { lines, failed } = useOnHandLines(products);
  return (
    <ul className="flex flex-col gap-2">
      {failed && (
        <li>
          <InlineQueryError
            error={failed.error}
            onRetry={() => void failed.refetch()}
          />
        </li>
      )}
      {products.map((product) => {
        const selected = product.id === selectedId;
        const line = lines.get(product.id);
        return (
          <li key={product.id}>
            <Button
              type="button"
              variant="outline"
              size="row"
              aria-pressed={selected}
              onClick={() => onSelect(product)}
              className={
                selected
                  ? "w-full min-w-0 border-accent bg-accent/5"
                  : "w-full min-w-0 hover:border-accent"
              }
            >
              <span className="min-w-0 flex-1">
                <span className="row-name block text-sm font-medium">
                  {product.name}
                </span>
                {line && (
                  <span className="block text-xs font-normal text-on-muted">
                    {line}
                  </span>
                )}
              </span>
              {selected && (
                <Check
                  size={16}
                  aria-hidden="true"
                  className="shrink-0 text-accent"
                />
              )}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

/** How much of the picked product, in any unit that converts to its own. */
function AmountFields({
  product,
  quantity,
  uomId,
  onQuantity,
  onUnit,
}: {
  product: ProductTemplate;
  quantity: string;
  uomId: string | null;
  onQuantity: (value: string) => void;
  onUnit: (value: string) => void;
}) {
  const { t } = useTranslation("recipes");
  const { data: uoms = [], isError, error, refetch } = useFlatUoms();
  const category = findFlatUom(uoms, product.uom_id)?.category_id;
  const units = uoms.filter((uom) => uom.category_id === category);
  return (
    <div className="flex flex-wrap items-end gap-2">
      {isError && (
        <InlineQueryError
          error={error}
          onRetry={() => void refetch()}
          className="w-full"
        />
      )}
      <div className="w-28">
        <QuantityInput
          label={t("meal_planner.how_much")}
          uomId={uomId}
          unitShownBeside
          value={quantity}
          onChange={(e) => onQuantity(e.target.value)}
        />
      </div>
      {units.length > 0 && (
        <NativeSelect
          aria-label={t("meal_planner.unit")}
          value={uomId ?? ""}
          onChange={(e) => onUnit(e.target.value)}
          wrapperClassName="w-32"
        >
          {units.map((uom) => (
            <option key={uom.id} value={uom.id}>
              {unitLabel(t, uom.symbol, Number(quantity))}
            </option>
          ))}
        </NativeSelect>
      )}
    </div>
  );
}

/** A product and how much of it, for a slot. */
export function SlotProductForm({
  isAdding,
  onAdd,
}: {
  isAdding: boolean;
  onAdd: (addition: MealPlanAddition) => void;
}) {
  const { t } = useTranslation("recipes");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<ProductTemplate | null>(null);
  const [quantity, setQuantity] = useState("1");
  const [unit, setUnit] = useState<string | null>(null);
  const term = useDebounce(search.trim(), 250);
  const searched = term.length >= MIN_TERM;
  const {
    data: products = [],
    isSuccess,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.productTemplates.matches(term),
    queryFn: () => productTemplatesApi.search(term, RESULTS_AT_MOST),
    enabled: searched,
  });
  const uomId = unit ?? picked?.uom_id ?? null;
  const ready = picked !== null && Number(quantity) > 0;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready) return;
    onAdd({ template_id: picked.id, quantity, uom_id: uomId });
  }

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetBody className="flex flex-col gap-3 p-4">
        <Input
          data-search-field
          rightIcon={<Search size={16} aria-hidden="true" />}
          aria-label={t("meal_planner.search_products")}
          placeholder={t("meal_planner.search_products")}
          value={search}
          onChange={(e) => {
            // Another search is another choice: a product picked from the last
            // one would be added without being on screen.
            setSearch(e.target.value);
            setPicked(null);
            setUnit(null);
          }}
        />
        {searched && isError ? (
          <QueryFailure error={error} onRetry={() => void refetch()} />
        ) : searched && isSuccess && products.length === 0 ? (
          <p className="text-sm text-on-muted">
            {t("meal_planner.no_products")}
          </p>
        ) : (
          searched && (
            <ProductMatches
              products={products}
              selectedId={picked?.id}
              onSelect={(product) => {
                setPicked(product);
                setUnit(null);
              }}
            />
          )
        )}
        {picked && (
          <AmountFields
            product={picked}
            quantity={quantity}
            uomId={uomId}
            onQuantity={setQuantity}
            onUnit={setUnit}
          />
        )}
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button type="submit" disabled={!ready || isAdding}>
            {t("meal_planner.add_to_the_plan")}
          </Button>
        </SheetActions>
      </SheetFooter>
    </form>
  );
}

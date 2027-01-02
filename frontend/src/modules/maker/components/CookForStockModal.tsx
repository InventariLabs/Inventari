import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { toast } from "sonner";
import { ChefHat } from "lucide-react";
import { Sheet, SheetBody } from "@/components/ui/Sheet";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { StorageRequired } from "@/modules/shared/components/StorageRequired";
import {
  FIELD_LABEL_CLASS,
  LocationCombobox,
  readJson,
  roundHalfUp,
  useHasPermission,
  useLocationOffer,
  useOfferedLocations,
  writeJson,
} from "@/module-sdk";
import type { SlotDataMap } from "@/lib/moduleRegistry";
import type { UomCategory } from "@/types";
import { ProductSearchInput } from "./ProductSearchInput";
import { ShortageModal } from "./ShortageModal";
import { CookForStockReview } from "./CookForStockReview";
import { OUTPUT_LOCATION_SCOPE } from "../lib/outputLocationScope";
import { QueryFailure } from "@/components/ui/QueryResult";
import { unitLabel } from "@/lib/i18nHelpers";
import { queryKeys } from "@/hooks/queries/keys";
import { findUom, isCountedUom, useUoms } from "@/modules/shared/hooks/useUoms";
import { useBatchPlan, type BatchRequest } from "../hooks/useBatchPlan";
import { findBridgedRecipe } from "../api/recipeBridge";
import { newProductOf, stageProduct } from "../lib/stagedProduct";

interface CookForStockModalProps {
  open: boolean;
  onClose: () => void;
  recipe: SlotDataMap["recipe_cook_for_stock"]["recipe"];
}

interface SelectedProduct {
  product_template_id: string;
  name: string;
  uom_id: string | null;
  uom_symbol: string | null;
}

/** The product the batch makes: a saved one, or one to create with it. */
function bridgeOutput(
  product: SelectedProduct,
): Pick<BatchRequest, "output_template_id" | "new_output"> {
  const created = newProductOf(product);
  return created
    ? { new_output: created }
    : { output_template_id: product.product_template_id };
}

/**
 * Where the last batch was sent. The location is required, but at home the
 * answer is the same every time, so it is remembered. An id that is gone
 * matches nothing and the field falls back to empty.
 */
const LAST_OUTPUT_LOCATION_KEY = "inventari:cookForStock:outputLocation";

function readLastOutputLocation(): string {
  // readJson guards corrupt or unavailable storage, but its type parameter
  // checks nothing, so the shape is checked here.
  const stored = readJson<unknown>(LAST_OUTPUT_LOCATION_KEY, "");
  return typeof stored === "string" ? stored : "";
}

/**
 * The output product's unit as this sheet needs it.
 *
 * Servings stand for the batch's yield only where the product is counted (a
 * piece, a pack) or has no unit yet: twelve servings are not twelve kilograms.
 * Until the unit catalogue has loaded, a product with a unit is asked. The
 * product search does not always carry the symbol; the catalogue names it by
 * id.
 */
function outputUnit(
  categories: UomCategory[] | undefined,
  product: SelectedProduct | null,
) {
  return {
    servingsFit: !product?.uom_id || isCountedUom(categories, product.uom_id),
    unitSymbol:
      findUom(categories, product?.uom_id)?.symbol ?? product?.uom_symbol,
  };
}

/**
 * The unit the yield is written in: pieces for a product with no unit, so the
 * figure never stands bare.
 */
function yieldUnit(
  t: TFunction<"recipes">,
  symbol: string | null | undefined,
  servingsFit: boolean,
): string {
  return unitLabel(t, symbol) || (servingsFit ? unitLabel(t, "pcs") : "");
}

function withUnit(amount: number | string, unit: string): string {
  return unit ? `${amount} ${unit}` : String(amount);
}

/**
 * What the yield field starts from: the yield the pair's BOM stores (the bridge
 * refuses another one), else the servings where they fit the product's unit,
 * else nothing. A stored weight or volume equal to the servings is doubtful, so
 * it is not offered; the line under the field names it.
 */
function startingYield(
  storedYield: number | null,
  servingsFit: boolean,
  servings: number,
): string {
  if (storedYield !== null) {
    return !servingsFit && storedYield === servings ? "" : String(storedYield);
  }
  return servingsFit ? String(servings) : "";
}

/**
 * The yield and unit the sheet offers. Both are empty until a product is
 * chosen.
 */
function offeredYield(
  t: TFunction<"recipes">,
  from: {
    chosen: boolean;
    storedYield: number | null;
    symbol: string | null | undefined;
    servingsFit: boolean;
    servings: number;
  },
): { yieldText: string; unit: string } {
  if (!from.chosen) return { yieldText: "", unit: "" };
  return {
    yieldText: startingYield(from.storedYield, from.servingsFit, from.servings),
    unit: yieldUnit(t, from.symbol, from.servingsFit),
  };
}

/**
 * The yield of one batch times the number of batches, or null while either is
 * missing. Rounded to the three places a run's quantity has, which also hides
 * binary noise (1.1 × 3); null too when that leaves nothing to plan.
 */
function planBatch(yieldText: string, scale: string) {
  // A yield is kept to four places, so the number sent is the number planned
  // with.
  const yieldNum =
    yieldText.trim() === ""
      ? NaN
      : Math.round(Number(yieldText) * 10000) / 10000;
  const validYield = Number.isFinite(yieldNum) && yieldNum > 0;
  const scaleNum = Number(scale);
  const validScale = Number.isFinite(scaleNum) && scaleNum >= 1;
  const qty =
    validYield && validScale ? roundHalfUp(yieldNum * scaleNum, 3) : 0;
  const plannedQty = qty > 0 ? String(qty) : null;
  return { yieldNum, validYield, scaleNum, validScale, plannedQty };
}

function rememberOutputLocation(id: string): void {
  writeJson(LAST_OUTPUT_LOCATION_KEY, id);
}

/** The batch to plan, or null while something in it is not chosen yet. */
function batchRequest(
  recipe: CookForStockModalProps["recipe"],
  product: SelectedProduct | null,
  storageId: string,
  { yieldNum, plannedQty }: ReturnType<typeof planBatch>,
): BatchRequest | null {
  if (!product || !storageId || plannedQty === null) return null;
  return {
    source_recipe_id: recipe.id,
    ...bridgeOutput(product),
    name: recipe.name,
    // One batch = one culinary cook; the order's planned_qty scales it.
    batch_yield_qty: String(yieldNum),
    run: { planned_qty: plannedQty, output_location_id: storageId },
  };
}

/**
 * "Cook a batch for stock": snapshots the culinary recipe into a maker recipe
 * (frozen: later edits never propagate) and creates a DRAFT production order,
 * in one request. Everything typed stays in the sheet until that request plans
 * the batch.
 * The snapshot is reused when the same (product, culinary recipe) pair already
 * has one.
 */
export function CookForStockModal({
  open,
  onClose,
  recipe,
}: CookForStockModalProps) {
  // The sheet opens on the recipe page and speaks in its words;
  // bomTerminology.test.ts keeps the kitchen word out of this module's
  // catalogue.
  const { t } = useTranslation("recipes");
  const navigate = useNavigate();
  // Only what may hold stock, never a place a module owns. Scoped at the query,
  // so the remembered and single-location defaults below cannot land on one
  // either. No keepId: the modal opens holding nothing.
  const {
    total: storageCount,
    first: storages,
    isError: storagesFailed,
    error: storagesError,
    refetch: refetchStorages,
  } = useLocationOffer(OUTPUT_LOCATION_SCOPE);
  // The remembered place may have been archived or given to a module since, so
  // it is asked of the same scope.
  const remembered = readLastOutputLocation();
  const rememberedOffered = useOfferedLocations(open ? [remembered] : [], {
    excludeHeldBack: true,
  });

  const [product, setProduct] = useState<SelectedProduct | null>(null);
  const staged = !!product && newProductOf(product) !== null;
  const [scale, setScale] = useState("1");
  // What one batch makes, in the product's unit. `null` is "not typed yet": the
  // servings then stand in when they fit the product.
  const [batchYield, setBatchYield] = useState<string | null>(null);
  const [storageId, setStorageId] = useState("");
  const mayCreateProduct = useHasPermission("items:write");

  // Default to the last batch's location, or to the only one there is.
  useEffect(() => {
    if (!open || storageId || !storageCount) return;
    if (rememberedOffered.isLoading) return;
    if (remembered && rememberedOffered.data?.includes(remembered)) {
      setStorageId(remembered);
      return;
    }
    if (storageCount === 1) setStorageId(storages[0].id);
  }, [
    open,
    storageId,
    storageCount,
    storages,
    remembered,
    rememberedOffered.isLoading,
    rememberedOffered.data,
  ]);

  const { data: uomCategories } = useUoms();

  const { servingsFit, unitSymbol } = outputUnit(uomCategories, product);
  // The bridge refuses a yield other than the one the pair's BOM stores, so the
  // field starts from it, in its unit.
  const { data: bridged } = useQuery({
    queryKey: queryKeys.maker.bridgedRecipe(
      product?.product_template_id ?? "",
      recipe.id,
    ),
    queryFn: () => findBridgedRecipe(product!.product_template_id, recipe.id),
    enabled: open && !!product && !staged,
  });
  const storedYield = bridged ? Number(bridged.batch_yield_qty) : null;
  const offered = offeredYield(t, {
    chosen: !!product,
    storedYield,
    symbol: bridged?.batch_yield_uom_symbol ?? unitSymbol,
    servingsFit,
    servings: recipe.servings,
  });
  const yieldText = batchYield ?? offered.yieldText;
  const { unit } = offered;

  const planned = planBatch(yieldText, scale);
  const { yieldNum, validYield, scaleNum, validScale, plannedQty } = planned;
  const batch = batchRequest(recipe, product, storageId, planned);
  const {
    ready,
    submitting,
    review,
    shortage,
    plan,
    answer,
    clear,
    dismissShortage,
  } = useBatchPlan(batch, (orderId) => {
    rememberOutputLocation(storageId);
    toast.success(t("cookForStock.success"));
    reset();
    navigate(`/maker/production/${orderId}`);
  });

  const reset = () => {
    if (staged) {
      setProduct(null);
      setBatchYield(null);
      setScale("1");
    }
    clear();
    onClose();
  };

  return (
    <>
      <Sheet
        open={open}
        onClose={reset}
        maxWidth="md"
        aria-label={t("cookForStock.title")}
      >
        <SheetBody className="p-5 space-y-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-accent/10 text-accent">
              <ChefHat size={20} />
            </div>
            <div>
              <h2 className="text-base md:text-lg font-semibold text-on">
                {t("cookForStock.title")}
              </h2>
              <p className="text-sm text-on-muted">
                {t("cookForStock.subtitle", { name: recipe.name })}
              </p>
            </div>
          </div>

          {review && product ? (
            <CookForStockReview
              missing={review.missing}
              output={product}
              answered={review.answers.length > 0}
              submitting={submitting}
              onAnswer={answer}
              onCancel={reset}
              onContinue={() => void plan()}
            />
          ) : (
            <>
              <div className="space-y-1.5">
                {product ? (
                  <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-surface-raised/60 border border-border/60">
                    <span className="flex-1 min-w-0 truncate text-sm text-on">
                      {product.name}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setProduct(null)}
                      aria-label={t("cookForStock.changeProduct")}
                    >
                      {t("cookForStock.changeProduct")}
                    </Button>
                  </div>
                ) : (
                  <ProductSearchInput
                    onSelect={(p) => {
                      setBatchYield(null);
                      setProduct({
                        product_template_id: p.product_template_id,
                        name: p.name,
                        uom_id: p.uom_id ?? null,
                        uom_symbol: p.uom_symbol ?? null,
                      });
                    }}
                    // A recipe makes portions, so a product created here is
                    // counted in pieces.
                    defaultUomSymbol="pcs"
                    createProduct={mayCreateProduct ? stageProduct : null}
                    label={t("cookForStock.productLabel")}
                    placeholder={t("cookForStock.productPlaceholder")}
                    testId="cook-for-stock-product-search"
                  />
                )}
              </div>

              <Input
                id="cook-for-stock-yield"
                label={t("cookForStock.yieldLabel")}
                description={yieldDescription(
                  t,
                  storedYield,
                  servingsFit,
                  recipe.servings,
                  unit,
                )}
                type="number"
                min="0"
                step="any"
                suffix={unit || undefined}
                value={yieldText}
                onChange={(e) => setBatchYield(e.target.value)}
                data-testid="cook-for-stock-yield-input"
              />

              <div className="grid grid-cols-2 gap-3">
                <Input
                  id="cook-for-stock-scale"
                  label={t("cookForStock.scaleLabel")}
                  description={t("cookForStock.scaleHint")}
                  type="number"
                  min="1"
                  step="1"
                  value={scale}
                  onChange={(e) => setScale(e.target.value)}
                  data-testid="cook-for-stock-scale-input"
                />
                {/* A result, so no box and no border: it must not look like a
                    second number to fill in. */}
                <div className="space-y-1.5">
                  <span className={FIELD_LABEL_CLASS}>
                    {t("cookForStock.plannedQty")}
                  </span>
                  <p
                    className="h-control md:h-10 flex items-center text-base md:text-lg font-semibold text-on tabular-nums"
                    data-testid="cook-for-stock-planned-qty"
                  >
                    {plannedQty === null ? "—" : withUnit(plannedQty, unit)}
                  </p>
                  <p className="text-xs text-on-muted">
                    {t("cookForStock.plannedQtyFormula", {
                      qty: validYield ? withUnit(yieldNum, unit) : "—",
                      batches: validScale ? scaleNum : "—",
                    })}
                  </p>
                </div>
              </div>

              {/* The production sheet's picker: it tells two shelves of the
                  same name apart and can create a location where the
                  organization has none. */}
              {storagesFailed ? (
                <QueryFailure
                  error={storagesError}
                  onRetry={() => refetchStorages()}
                />
              ) : storageCount === 0 ? (
                <StorageRequired
                  variant="banner"
                  purpose="stock"
                  onCreated={(storage) => setStorageId(storage.id)}
                />
              ) : (
                <LocationCombobox
                  id="cook-for-stock-storage"
                  label={t("cookForStock.storageLabel")}
                  title={t("cookForStock.storageLabel")}
                  scope={OUTPUT_LOCATION_SCOPE}
                  creatable
                  value={storageId}
                  onChange={setStorageId}
                  placeholder={t("cookForStock.storagePlaceholder")}
                  searchPlaceholder={t("cookForStock.storageSearchPlaceholder")}
                  emptyMessage={t("cookForStock.storageEmpty")}
                />
              )}

              <div className="bar-controls flex justify-end gap-2 pt-2">
                <Button variant="ghost" onClick={reset}>
                  {t("common:actions.cancel")}
                </Button>
                <Button
                  onClick={() => void plan()}
                  disabled={!ready}
                  data-testid="cook-for-stock-submit"
                >
                  <ChefHat size={16} />
                  {submitting
                    ? t("cookForStock.submitting")
                    : t("cookForStock.submit")}
                </Button>
              </div>
            </>
          )}
        </SheetBody>
      </Sheet>

      {shortage && (
        <ShortageModal
          open
          variant={shortage.error === "shortage_blocked" ? "danger" : "warning"}
          shortages={shortage.shortages}
          canConfirm={shortage.error === "shortage_warning"}
          onConfirm={() => void plan(true)}
          onCancel={dismissShortage}
        />
      )}
    </>
  );
}

/**
 * Fills the recipe page's `recipe_cook_for_stock` slot; that page owns when it
 * is open.
 */
export default function CookForStockSlot({
  data,
}: {
  data: SlotDataMap["recipe_cook_for_stock"];
}) {
  return (
    <CookForStockModal
      open={data.open}
      onClose={data.onClose}
      recipe={data.recipe}
    />
  );
}

/**
 * The line under the yield field. Kept below the component: the key scan reads
 * a `t(` call in the namespace of the hook above it. A stored measured yield
 * equal to the servings is named as doubtful, not recommended.
 */
function yieldDescription(
  t: TFunction<"recipes">,
  storedYield: number | null,
  servingsFit: boolean,
  servings: number,
  unit: string,
): string {
  if (storedYield !== null) {
    const amount = withUnit(storedYield, unit);
    // The sentence brings its own full stop, so an abbreviated unit ("pcs.",
    // "szt.") drops its.
    return !servingsFit && storedYield === servings
      ? t("cookForStock.yieldStoredDoubtful", { amount })
      : t("cookForStock.yieldStored", { amount: amount.replace(/\.$/, "") });
  }
  return servingsFit
    ? t("cookForStock.yieldHint", { servings })
    : t("cookForStock.yieldAsk", { servings });
}

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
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
import { parseShortageError } from "../lib/shortageError";
import { OUTPUT_LOCATION_SCOPE } from "../lib/outputLocationScope";
import { extractApiError } from "@/lib/errors";
import { QueryFailure } from "@/components/ui/QueryResult";
import { unitLabel } from "@/lib/i18nHelpers";
import { queryKeys } from "@/hooks/queries/keys";
import type { ProductOption } from "../api/products";
import { findUom, isCountedUom, useUoms } from "@/modules/shared/hooks/useUoms";
import {
  createMakerRecipeFromCulinary,
  createProductionOrderFromBridge,
  discardBridgeRecipe,
  findBridgedRecipe,
  type MakerRecipeFromCulinary,
} from "../api/recipeBridge";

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

interface StagedProduct {
  name: string;
  uomId: string;
}

function bridgeLookupEnabled(
  open: boolean,
  product: SelectedProduct | null,
  staged: StagedProduct | null,
): boolean {
  return open && !!product && !staged;
}

/**
 * The output the bridge is asked for. A typed product goes with its run, so the
 * server saves the product, the recipe and the run together or none of them.
 */
function bridgeOutput(
  product: SelectedProduct,
  staged: StagedProduct | null,
  run: NonNullable<MakerRecipeFromCulinary["run"]>,
): Pick<MakerRecipeFromCulinary, "output_template_id" | "new_output" | "run"> {
  return staged
    ? { new_output: { name: staged.name, uom_id: staged.uomId }, run }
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
 * missing. Rounded to the four places the backend keeps, which also hides
 * binary noise (1.1 × 3).
 */
function planBatch(yieldText: string, scale: string) {
  // The backend accepts four places for a yield too, so the number sent is the
  // number planned with.
  const yieldNum =
    yieldText.trim() === ""
      ? NaN
      : Math.round(Number(yieldText) * 10000) / 10000;
  const validYield = Number.isFinite(yieldNum) && yieldNum > 0;
  const scaleNum = Number(scale);
  const validScale = Number.isFinite(scaleNum) && scaleNum >= 1;
  const plannedQty =
    validYield && validScale
      ? String(Math.round(yieldNum * scaleNum * 10000) / 10000)
      : null;
  return { yieldNum, validYield, scaleNum, validScale, plannedQty };
}

function rememberOutputLocation(id: string): void {
  writeJson(LAST_OUTPUT_LOCATION_KEY, id);
}

/**
 * "Cook a batch for stock": snapshots the culinary recipe into a maker recipe
 * (frozen: later edits never propagate) and creates a DRAFT production order.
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
  const queryClient = useQueryClient();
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
  // A product typed into the search is staged until the sheet submits, so
  // abandoning the sheet leaves no product behind.
  const [stagedProduct, setStagedProduct] = useState<StagedProduct | null>(
    null,
  );
  const [scale, setScale] = useState("1");
  // What one batch makes, in the product's unit. `null` is "not typed yet": the
  // servings then stand in when they fit the product.
  const [batchYield, setBatchYield] = useState<string | null>(null);
  const [storageId, setStorageId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [shortage, setShortage] = useState<ReturnType<
    typeof parseShortageError
  > | null>(null);
  // What this attempt saved without a run: the recipe, and whether its product
  // was new. Left that way, both are deleted, or the catalogues keep entries
  // nobody asked for.
  const stranded = useRef<{ recipeId: string; withOutput: boolean } | null>(
    null,
  );
  const mayCreateProduct = useHasPermission("items:write");
  // The recipe whose missing ingredients were already shown: a recipe that
  // could not carry every ingredient is reviewed before a batch is planned from
  // it.
  const [reviewedRecipeId, setReviewedRecipeId] = useState<string | null>(null);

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
    enabled: bridgeLookupEnabled(open, product, stagedProduct),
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

  const { yieldNum, validYield, scaleNum, validScale, plannedQty } = planBatch(
    yieldText,
    scale,
  );
  const canSubmit =
    !!product && validYield && validScale && !!storageId && !submitting;

  const handleSubmit = async (confirmShortage = false) => {
    if (!product || !storageId || plannedQty === null) return;
    setSubmitting(true);
    try {
      const run = {
        planned_qty: plannedQty,
        output_location_id: storageId,
        confirm_shortage: confirmShortage,
      };
      const makerRecipe = await createMakerRecipeFromCulinary({
        source_recipe_id: recipe.id,
        ...bridgeOutput(product, stagedProduct, run),
        name: recipe.name,
        // One batch = one culinary cook; the order's planned_qty scales it.
        batch_yield_qty: String(yieldNum),
      });
      const outputTemplateId = makerRecipe.output_template_id;
      let orderId = makerRecipe.order_id;
      if (makerRecipe.created && !orderId) {
        stranded.current = {
          recipeId: makerRecipe.id,
          withOutput: !!stagedProduct,
        };
      }
      if (stagedProduct) {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.productTemplates.count,
        });
        setProduct({ ...product, product_template_id: outputTemplateId });
        setStagedProduct(null);
      }
      // The pair has a BOM now, so a cached "no BOM yet" must not answer the
      // next sheet.
      void queryClient.invalidateQueries({
        queryKey: queryKeys.maker.recipesAll,
      });
      if (!orderId) {
        if (
          makerRecipe.missing_ingredients?.length &&
          makerRecipe.id !== reviewedRecipeId
        ) {
          setReviewedRecipeId(makerRecipe.id);
          return;
        }
        const order = await createProductionOrderFromBridge({
          ...run,
          output_template_id: outputTemplateId,
          recipe_id: makerRecipe.id,
        });
        orderId = order.id;
      }
      rememberOutputLocation(storageId);
      // The order adopted the snapshot: nothing to clean up.
      stranded.current = null;
      toast.success(t("cookForStock.success"));
      setReviewedRecipeId(null);
      onClose();
      navigate(`/maker/production/${orderId}`);
    } catch (err) {
      const shortageError = parseShortageError(err);
      if (shortageError) {
        setShortage(shortageError);
      } else {
        toast.error(extractApiError(err, t("cookForStock.error")));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleClose = () => {
    const left = stranded.current;
    stranded.current = null;
    // Fire and forget: a refusal means the snapshot is in use, so keeping it is
    // right. Once it is discarded the lookup is known to be empty, so the next
    // sheet does not start from the snapshot's yield while the lookup asks
    // again.
    if (left && product) {
      const lookup = queryKeys.maker.bridgedRecipe(
        product.product_template_id,
        recipe.id,
      );
      void discardBridgeRecipe(left.recipeId, left.withOutput)
        .then(() => queryClient.setQueryData(lookup, null))
        .catch(() => undefined)
        .then(() => {
          if (left.withOutput) {
            void queryClient.invalidateQueries({
              queryKey: queryKeys.productTemplates.count,
            });
          }
          return queryClient.invalidateQueries({
            queryKey: queryKeys.maker.recipesAll,
          });
        });
    }
    if (stagedProduct || left?.withOutput) {
      setProduct(null);
      setStagedProduct(null);
      setBatchYield(null);
      setScale("1");
    }
    setShortage(null);
    setReviewedRecipeId(null);
    onClose();
  };

  const stageProduct = async (
    name: string,
    uomId: string,
  ): Promise<ProductOption> => ({
    product_template_id: `pending:${uomId}`,
    name,
    sku: null,
    barcode: null,
    brand: null,
    uom_id: uomId,
    uom_symbol: null,
    image_url: null,
    is_stub: false,
  });

  return (
    <>
      <Sheet
        open={open}
        onClose={handleClose}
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

          {reviewedRecipeId ? (
            <CookForStockReview
              recipeId={reviewedRecipeId}
              submitting={submitting}
              // Work done on the recipe: closing the sheet keeps it.
              onAnswered={() => {
                stranded.current = null;
              }}
              onCancel={handleClose}
              onContinue={() => void handleSubmit(false)}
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
                      onClick={() => {
                        setProduct(null);
                        setStagedProduct(null);
                      }}
                      aria-label={t("cookForStock.changeProduct")}
                    >
                      {t("cookForStock.changeProduct")}
                    </Button>
                  </div>
                ) : (
                  <ProductSearchInput
                    onSelect={(p) => {
                      setBatchYield(null);
                      const staged =
                        p.product_template_id.startsWith("pending:");
                      setStagedProduct(
                        staged && p.uom_id
                          ? { name: p.name, uomId: p.uom_id }
                          : null,
                      );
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
                    {plannedQty === null
                      ? "—"
                      : unit
                        ? `${plannedQty} ${unit}`
                        : plannedQty}
                  </p>
                  <p className="text-xs text-on-muted">
                    {t("cookForStock.plannedQtyFormula", {
                      qty: validYield
                        ? unit
                          ? `${yieldNum} ${unit}`
                          : yieldNum
                        : "—",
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
                <Button variant="ghost" onClick={handleClose}>
                  {t("common:actions.cancel")}
                </Button>
                <Button
                  onClick={() => handleSubmit(false)}
                  disabled={!canSubmit}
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
          onConfirm={() => {
            setShortage(null);
            void handleSubmit(true);
          }}
          onCancel={() => setShortage(null)}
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
    const amount = unit ? `${storedYield} ${unit}` : String(storedYield);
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

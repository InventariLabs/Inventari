import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { DateInput } from "@/components/ui/DateInput";
import { Input } from "@/components/ui/Input";
import {
  ProductCombobox,
  type ProductComboboxOption,
} from "@/components/ui/ProductCombobox";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";
import { LocationCombobox, keepsUntil, useLocationsById } from "@/module-sdk";
import { useFormGuard } from "@/hooks/useFormGuard";
import { useFlatUoms } from "@/modules/shared/hooks/useUoms";
import { productTemplatesApi } from "@/lib/api/productTemplates";
import type { ProductTemplate } from "@/lib/api/productTemplates";
import { useAppMutation } from "@/lib/api/mutationFactory";
import { invalidation } from "@/lib/api/invalidation";
import { queryKeys } from "@/hooks/queries/keys";
import { unitLabel } from "@/lib/i18nHelpers";
import { useRecipe } from "../hooks/useRecipes";
import { recipesApi } from "../api/recipes";
import type { LeftoversResponse } from "../types/core";

/** The dish's product as the sheet holds it: one from the catalogue, or a
 *  name the server is asked to create. */
interface DishProduct extends ProductComboboxOption {
  template?: ProductTemplate;
}

const asDishProduct = (template: ProductTemplate): DishProduct => ({
  product_template_id: template.id,
  name: template.name,
  brand: template.brand,
  sku: template.sku,
  barcode: template.barcode,
  template,
});

const searchProducts = async (query: string) =>
  (await productTemplatesApi.search(query)).map(asDishProduct);

/** The product the recipe remembers, until the cook picks another one. */
function useDishProduct(recipeId: string) {
  const recipe = useRecipe(recipeId);
  const rememberedId = recipe.data?.dish_template_id ?? undefined;
  const remembered = useQuery({
    queryKey: queryKeys.productTemplates.detail(rememberedId ?? ""),
    queryFn: () => productTemplatesApi.get(rememberedId!),
    enabled: !!rememberedId,
  });
  // `undefined` follows the recipe; `null` is a field the cook emptied.
  const [chosen, setChosen] = useState<DishProduct | null | undefined>(
    undefined,
  );
  const product =
    chosen !== undefined
      ? chosen
      : remembered.data
        ? asDishProduct(remembered.data)
        : null;
  return {
    product,
    setProduct: setChosen,
    // Whether the cook has made the product their own choice — picked one,
    // created one, or cleared the recipe's — rather than the recipe's answer.
    touched: chosen !== undefined,
    recipeName: recipe.data?.name,
    // The search opens on the recipe's name only once it is known that no
    // product is remembered, or the box would flash it over the answer.
    ready: recipe.isSuccess && (!rememberedId || !remembered.isPending),
  };
}

/** The unit's symbol when the product is kept in something other than pieces:
 *  then the cook has to say how much a portion count comes to. */
function useMeasuredUnit(product: DishProduct | null): string | null {
  const { data: uoms } = useFlatUoms();
  const uomId = product?.template?.uom_id;
  const symbol = uoms?.find((u) => u.id === uomId)?.symbol;
  return symbol && symbol !== "pcs" ? symbol : null;
}

/**
 * The record's date: the product's shelf life from today — the frozen one in a
 * freezer — until the cook types another.
 */
function useLeftoverDate(product: DishProduct | null, locationId: string) {
  const { byId } = useLocationsById(locationId ? [locationId] : []);
  const freezes =
    byId.get(locationId)?.location_type?.behavior_mode === "FREEZING";
  const proposal = keepsUntil(
    freezes
      ? product?.template?.frozen_shelf_life_days
      : product?.template?.shelf_life_days,
  );
  const [typed, setTyped] = useState<string | null>(null);
  return { value: typed ?? proposal, set: setTyped, typed };
}

interface LeftoversSheetProps {
  recipeId: string;
  /** The finished cook the leftovers come from, asked for when they are saved. */
  getSessionId: () => Promise<string>;
  /** How many of the cooked portions are not put away yet, when known. */
  portionsLeft?: number;
  onClose: () => void;
  onSaved?: (saved: LeftoversResponse) => void;
}

/** Puts what nobody ate into stock, as portions of the dish. */
export function LeftoversSheet({
  recipeId,
  getSessionId,
  portionsLeft,
  onClose,
  onSaved,
}: LeftoversSheetProps) {
  const { t } = useTranslation(["recipes", "common"]);
  const { product, setProduct, touched, recipeName, ready } =
    useDishProduct(recipeId);
  const unit = useMeasuredUnit(product);
  const [portions, setPortions] = useState("1");
  const [amount, setAmount] = useState("");
  const [locationId, setLocationId] = useState("");
  const date = useLeftoverDate(product, locationId);

  // What the cook typed, against the state the sheet opens with: one portion,
  // no amount or place, the recipe's product and the date its shelf life
  // proposes. Picking a product or a place, or typing over any field, is work
  // a navigation started from the palette would throw away with no word.
  const dirty =
    touched ||
    portions !== "1" ||
    amount.trim() !== "" ||
    locationId !== "" ||
    date.typed !== null;
  useFormGuard(dirty, t("leftovers.guardName"));

  const portionCount = Number(portions);
  const tooMany = portionsLeft !== undefined && portionCount > portionsLeft;
  const valid =
    !!product &&
    !!locationId &&
    portionCount > 0 &&
    !tooMany &&
    (!unit || Number(amount) > 0);

  const save = useAppMutation(
    async (dish: DishProduct) =>
      recipesApi.putLeftoversAway(recipeId, await getSessionId(), {
        portions,
        location_id: locationId,
        product_template_id: dish.product_template_id || null,
        new_product_name: dish.product_template_id ? null : dish.name,
        quantity: unit ? amount : null,
        expiry_date: date.typed || null,
      }),
    (queryClient) => {
      invalidation.picking(queryClient, recipeId);
      // The recipe now remembers the product.
      queryClient.invalidateQueries({
        queryKey: queryKeys.recipes.detail(recipeId),
      });
    },
  );

  const submit = () => {
    if (!valid || save.isPending) return;
    save.mutate(product, {
      onSuccess: (saved) => {
        toast.success(t("leftovers.saved", { product: saved.product_name }));
        onSaved?.(saved);
        onClose();
      },
    });
  };

  return (
    <Sheet
      open
      onClose={onClose}
      zIndex="modal"
      maxWidth="md"
      aria-label={t("leftovers.title")}
    >
      <SheetHeader title={t("leftovers.title")} onClose={onClose} />
      <SheetBody className="p-5 space-y-4">
        {ready && (
          <ProductCombobox
            label={t("leftovers.product")}
            placeholder={t("leftovers.product_placeholder")}
            testId="leftovers-product"
            required
            value={product}
            onSelect={setProduct}
            onClear={() => setProduct(null)}
            search={searchProducts}
            initialQuery={product ? undefined : recipeName}
            maxLength={255}
            renderNoResults={(query, select) => (
              <div className="p-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  leftIcon={<Plus size={16} />}
                  onClick={() =>
                    select({ product_template_id: "", name: query.trim() })
                  }
                >
                  {t("leftovers.create_product", { name: query.trim() })}
                </Button>
              </div>
            )}
          />
        )}
        <Input
          type="number"
          inputMode="decimal"
          step="any"
          min={0}
          label={t("leftovers.portions")}
          value={portions}
          onChange={(e) => setPortions(e.target.value)}
          error={
            tooMany
              ? t("leftovers.too_many", { count: portionsLeft })
              : undefined
          }
        />
        {unit && (
          <Input
            type="number"
            inputMode="decimal"
            step="any"
            min={0}
            label={t("leftovers.amount", { uom: unitLabel(t, unit) })}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            required
          />
        )}
        <LocationCombobox
          scope={{ purpose: "stock" }}
          creatable
          value={locationId}
          onChange={setLocationId}
          label={t("leftovers.location")}
          placeholder={t("leftovers.location_placeholder")}
          searchPlaceholder={t("common:search")}
          emptyMessage={t("common:noResults")}
        />
        <div className="space-y-1">
          <DateInput
            label={t("leftovers.date")}
            value={date.value}
            onChange={date.set}
            presets={["plus1Week", "plus1Month", "plus3Months"]}
          />
          <p className="text-xs text-on-muted">{t("leftovers.date_hint")}</p>
        </div>
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button variant="outline" onClick={onClose}>
            {t("common:form.cancel")}
          </Button>
          <Button onClick={submit} disabled={!valid} isLoading={save.isPending}>
            {t("leftovers.save")}
          </Button>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}

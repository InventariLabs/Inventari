/**
 * What a new recipe may also say about the product it makes: how long it keeps
 * and which allergens it holds. Both are the product's own, saved once the
 * recipe is, and only when the reader changed them.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/hooks/queries/keys";
import { productTemplatesApi, useHasPermission } from "@/module-sdk";
import { labellingApi } from "@/modules/maker/api/labelling";
import { useLabelFacts } from "@/modules/maker/hooks/useLabelling";
import type { AllergenKey } from "@/modules/maker/lib/allergens";
import { typedDecimal } from "@/utils/formatters";

export interface MoreDraft {
  /** As typed; null until the reader changes what the product says. */
  days: string | null;
  price: string;
  /** Null until the reader ticks or clears one. */
  allergens: AllergenKey[] | null;
}

export const EMPTY_MORE: MoreDraft = {
  days: null,
  price: "",
  allergens: null,
};

/** The columns' own bounds. */
const MOST_DAYS = 36_500;
const PRICE = /^\d+(?:\.\d{1,4})?$/;

export function validPrice(price: string): boolean {
  return price.trim() === "" || PRICE.test(typedDecimal(price));
}

export function validDays(days: string | null): boolean {
  if (days === null || days.trim() === "") return true;
  const n = Number(days.trim());
  return Number.isInteger(n) && n >= 1 && n <= MOST_DAYS;
}

export function moreChanged(draft: MoreDraft): boolean {
  return (
    draft.price.trim() !== "" || draft.days !== null || draft.allergens !== null
  );
}

/** Which part of the product did not save. */
export type ProductPart = "days" | "allergens";

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((key) => b.includes(key));

export function useNewRecipeMore(
  templateId: string | null,
  draft: MoreDraft,
  opened: boolean,
) {
  const queryClient = useQueryClient();
  const canEditItems = useHasPermission("items:write");
  const canReadLabels = useHasPermission("maker:read");
  // Once something is changed it is saved, so what it is compared with stays
  // read after the section is closed again.
  const touched = draft.days !== null || draft.allergens !== null;
  const wanted = opened || touched ? templateId : null;
  const template = useQuery({
    queryKey: queryKeys.productTemplates.detail(wanted ?? ""),
    queryFn: () => productTemplatesApi.get(wanted as string),
    enabled: !!wanted,
  });
  const stock = useQuery({
    queryKey: queryKeys.productTemplates.stock(wanted ?? ""),
    queryFn: () => productTemplatesApi.getStock(wanted as string),
    enabled: !!wanted,
  });
  const facts = useLabelFacts(canReadLabels ? wanted : null);

  const storedDays = template.data?.shelf_life_days ?? null;
  // A product with records, or one of the shared catalogue, is changed on its
  // own screens, or not at all.
  const hasRecords = stock.data?.has_records === true;
  const canEditDays =
    canEditItems &&
    Boolean(template.data?.organization_id) &&
    stock.data?.has_records === false;

  /** Saves what was changed; answers with what could not be saved. */
  async function save(): Promise<ProductPart[]> {
    const failed: ProductPart[] = [];
    if (!templateId) return failed;
    const days = draft.days?.trim();
    const nextDays = days ? Number(days) : null;
    if (days !== undefined && canEditDays && nextDays !== storedDays) {
      try {
        await productTemplatesApi.update(templateId, {
          shelf_life_days: nextDays,
        });
        void queryClient.invalidateQueries({
          queryKey: queryKeys.productTemplates.all,
        });
      } catch {
        failed.push("days");
      }
    }
    const next = draft.allergens;
    const known = facts.data;
    if (
      next &&
      known &&
      // Nothing ticked on a product nobody checked says nothing, not "none".
      !(known.allergens === null && next.length === 0) &&
      !(known.allergens !== null && sameSet(known.allergens, next))
    ) {
      try {
        // The whole record is replaced, so what is not asked here goes back.
        await labellingApi.setFacts(templateId, {
          label_name: known.label_name,
          allergens: next,
          may_contain: known.may_contain,
        });
        void queryClient.invalidateQueries({
          queryKey: queryKeys.maker.labelAll,
        });
      } catch {
        failed.push("allergens");
      }
    }
    return failed;
  }

  return {
    template,
    stock,
    facts,
    storedDays,
    hasRecords,
    canEditDays,
    save,
  };
}

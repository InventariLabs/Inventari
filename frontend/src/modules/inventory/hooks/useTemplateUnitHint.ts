import { useQuery } from "@tanstack/react-query";
import { useDebounce } from "@/module-sdk";
import { queryKeys } from "@/hooks/queries/keys";
import { lookupProduct } from "@/modules/shared/lib/productLookup";

/** How long the form waits after the last keystroke before asking. */
const TEMPLATE_HINT_DELAY_MS = 400;

/**
 * The product template the name or barcode would land on, if the catalogue has one,
 * with the unit it keeps.
 */
export interface TemplateUnitHint {
  templateId: string;
  /** The matched product's name, which is not always the typed one. */
  productName: string;
  uomId: string;
  /** The unit's symbol (`kg`), and its name (`Kilogram`). */
  uomSymbol: string;
  uomName: string;
  /** Unit categories besides its own that the product converts an amount from. */
  bridgedCategoryIds: string[];
  /**
   * Days the product keeps sealed and frozen, when its card says: the form proposes the
   * new record's dates from them.
   */
  shelfLifeDays: number | null;
  frozenShelfLifeDays: number | null;
}

/**
 * Which unit the catalogue will count this product in. It asks the endpoint the create
 * path resolves the template through, with the same fields, so the hint and the saved
 * unit agree; it comes from the backend, not from the picker.
 */
export function useTemplateUnitHint(
  name: string | undefined,
  barcode: string | undefined,
): {
  hint: TemplateUnitHint | null;
  /** The catalogue could not be asked: no hint is not "no template". */
  failed: boolean;
  retry: () => void;
} {
  const debouncedName = useDebounce(
    (name ?? "").trim(),
    TEMPLATE_HINT_DELAY_MS,
  );
  const trimmedBarcode = (barcode ?? "").trim();
  const enabled = trimmedBarcode.length > 0 || debouncedName.length >= 2;

  const { data, isError, refetch } = useQuery({
    queryKey: queryKeys.inventory.templateUnitHint(
      trimmedBarcode,
      debouncedName,
    ),
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      const result = await lookupProduct({
        ...(trimmedBarcode ? { barcode: trimmedBarcode } : {}),
        ...(debouncedName ? { name: debouncedName } : {}),
      });
      // An OFF answer describes the packaging, not a catalogue row of this
      // organization: no template unit, nothing to hint.
      if (
        !result?.product_template_id ||
        !result.uom_id ||
        !result.uom_symbol
      ) {
        return null;
      }
      return {
        templateId: result.product_template_id,
        productName: result.name,
        uomId: result.uom_id,
        uomSymbol: result.uom_symbol,
        uomName: result.uom_name ?? result.uom_symbol,
        bridgedCategoryIds: result.bridged_uom_category_ids ?? [],
        shelfLifeDays: result.shelf_life_days ?? null,
        frozenShelfLifeDays: result.frozen_shelf_life_days ?? null,
      } satisfies TemplateUnitHint;
    },
  });

  return { hint: data ?? null, failed: isError, retry: () => void refetch() };
}

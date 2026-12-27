import { useMemo } from "react";
import {
  useActiveProfile,
  useIsWarehouseWorkspace,
  useIsHomeProfile,
} from "@/module-sdk";
import { useShowInventoryValue } from "@/modules/shared/hooks/useShowInventoryValue";
import type {
  CategoryDTO,
  FieldDefinition,
  StorageLocationSummary,
} from "@/types";
import { computeFieldDefinitions } from "./computeFieldDefinitions";

interface UseFieldDefinitionsProps {
  // CategoryDTO's field_definitions are open dicts on the wire; computeFieldDefinitions
  // narrows them.
  selectedCategory: CategoryDTO | undefined;
  selectedStorage: StorageLocationSummary | undefined;
  uomCategoryName: string | null;
  scannedAsFood?: boolean;
  /** Whether the form creates a product; its quantity may start empty. */
  isCreate?: boolean;
}

/**
 * The context a profile gives a user-made category, which has none of its own: a cable
 * in an equipment and warehouse profile has no freeze date. A one-module warehouse
 * keeps the neutral profile, so its categories keep every field.
 */
export function useProfileContext(): string | undefined {
  return useActiveProfile()?.seed_profile === "equipment_wms"
    ? "equipment"
    : undefined;
}

/**
 * What the item form draws for the selection. computeFieldDefinitions owns the rules;
 * "Show inventory value" is one input: when off, the price field appears only where the
 * location tracks Price.
 */
export function useFieldDefinitions({
  selectedCategory,
  selectedStorage,
  uomCategoryName,
  scannedAsFood,
  isCreate = false,
}: UseFieldDefinitionsProps): FieldDefinition[] {
  const showInventoryValue = useShowInventoryValue();
  const profileContext = useProfileContext();
  // Only the new-product quantity rule follows a one-module warehouse's focus.
  const warehouseWorkspace = useIsWarehouseWorkspace();
  const asksPrice = useIsHomeProfile() && isCreate;

  return useMemo(
    () =>
      computeFieldDefinitions({
        selectedCategory,
        selectedStorage,
        uomCategoryName,
        showInventoryValue,
        scannedAsFood,
        profileContext,
        warehouseWorkspace,
        isCreate,
        asksPrice,
      }),
    [
      selectedCategory,
      selectedStorage,
      uomCategoryName,
      showInventoryValue,
      scannedAsFood,
      profileContext,
      warehouseWorkspace,
      isCreate,
      asksPrice,
    ],
  );
}

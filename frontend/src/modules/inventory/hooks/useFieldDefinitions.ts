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
  // The categories endpoints answer CategoryDTO; its field_definitions are
  // typed as open dicts on the wire, so the renderer narrows them once,
  // inside computeFieldDefinitions.
  selectedCategory: CategoryDTO | undefined;
  selectedStorage: StorageLocationSummary | undefined;
  uomCategoryName: string | null;
  scannedAsFood?: boolean;
  /** Whether the form creates a product; its quantity may start empty. */
  isCreate?: boolean;
}

/**
 * What the item form draws, given what is selected and whether the
 * organization shows stock value.
 *
 * computeFieldDefinitions owns the rules; the "Show inventory value" switch
 * is one of their inputs — where it is off, the purchase-price field is
 * offered only where the location tracks Price. Read here so the form hook
 * just consumes the list.
 */
export function useFieldDefinitions({
  selectedCategory,
  selectedStorage,
  uomCategoryName,
  scannedAsFood,
  isCreate = false,
}: UseFieldDefinitionsProps): FieldDefinition[] {
  const showInventoryValue = useShowInventoryValue();
  // A category the user made carries no context, so the profile speaks for
  // it: a cable in an equipment and warehouse profile has no freeze date. A
  // one-module warehouse keeps the neutral profile, so its own categories
  // keep every field; only the new-product quantity rule follows the focus.
  const profileContext =
    useActiveProfile()?.seed_profile === "equipment_wms"
      ? "equipment"
      : undefined;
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

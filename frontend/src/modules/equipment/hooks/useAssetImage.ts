import { useMemo } from "react";
import { useEquipmentModels } from "@/modules/equipment/hooks/useEquipment";
import { getEquipmentMeta } from "@/modules/equipment/components/assetUtils";
import type { Item } from "@/types";

export interface AssetImage {
  url: string;
  /** True when the picture belongs to the model, not to this one unit. */
  fromModel: boolean;
}

/**
 * The asset's picture, else its model's: a batch is created with no way to
 * upload one photo per unit.
 */
export function useAssetImage(): (item: Item) => AssetImage | null {
  // No empty default: a failed list leaves units on the placeholder, claiming
  // nothing.
  const { data: models } = useEquipmentModels();

  const imageByModel = useMemo(() => {
    const map = new Map<string, string>();
    models?.forEach((model) => {
      if (model.image_url) map.set(model.id, model.image_url);
    });
    return map;
  }, [models]);

  return useMemo(
    () => (item: Item) => {
      if (item.image_url) return { url: item.image_url, fromModel: false };

      const modelId = getEquipmentMeta(item).model_id;
      if (typeof modelId !== "string") return null;

      const url = imageByModel.get(modelId);
      return url ? { url, fromModel: true } : null;
    },
    [imageByModel],
  );
}

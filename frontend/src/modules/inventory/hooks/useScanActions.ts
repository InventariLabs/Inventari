import { useAppMutation } from "@/lib/api/mutationFactory";
import { itemsApi } from "@/lib/api/items";
import { labelsApi } from "@/lib/api/labels";
import type { LabelScanView } from "@/types";
import type { LeftAmount } from "../components/PartlyUsedSheet";
import { api } from "@/module-sdk";
import { invalidation } from "@/lib/api/invalidation";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

/**
 * "Use partially" from a scan: open the package or say what is left, then rescan, since
 * the split changes which records the product has.
 */
export function useScanUsePartially(
  scanned: LabelScanView | null,
  onRescanned: (data: LabelScanView) => void,
) {
  const mutation = useAppMutation(
    ({
      itemId,
      left,
      leftUomId,
      useBy,
    }: {
      itemId: string;
      left?: number;
      leftUomId?: string;
      useBy?: string | null;
    }) =>
      itemsApi.openPartly(itemId, {
        left,
        left_uom_id: leftUomId,
        use_by: useBy,
      }),
    (qc) => {
      invalidation.items(qc);
    },
  );
  return async (itemId: string, amount: LeftAmount) => {
    await mutation.mutateAsync({ itemId, ...amount });
    if (scanned) onRescanned(await labelsApi.scan(scanned.label_code));
  };
}

export function useScanAddQuantity() {
  const { t } = useTranslation("labels");

  return useAppMutation(
    ({ itemId, quantity }: { itemId: string; quantity: number }) =>
      itemsApi.addQuantity(itemId, quantity),
    (qc) => {
      invalidation.items(qc);
      toast.success(t("quickAdd.success"));
    },
  );
}

/**
 * Puts the scanned product on the newest active shopping list, making one if none. The
 * optional shopping-lists module is written over HTTP with this module's client.
 */
export function useScanAddToShoppingList() {
  const { t: tScan } = useTranslation("scan");

  return useAppMutation(
    async ({ templateName }: { templateName: string }) => {
      const { data: active } = await api.get<{ items: { id: string }[] }>(
        "/shopping-lists",
        { params: { status: "active", limit: 1 } },
      );
      let listId = active.items[0]?.id;
      if (!listId) {
        const { data: created } = await api.post<{ id: string }>(
          "/shopping-lists",
          { name: tScan("defaultShoppingListName") },
        );
        listId = created.id;
      }
      await api.post(`/shopping-lists/${listId}/items`, {
        name: templateName,
        quantity: 1,
      });
      return templateName;
    },
    (qc, templateName) => {
      invalidation.items(qc);
      toast.success(tScan("addedToShoppingList", { name: templateName }));
    },
  );
}

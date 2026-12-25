import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { itemsApi } from "@/lib/api/items";
import { extractApiError } from "@/lib/errors";
import { queryKeys } from "@/hooks/queries/keys";
import { useItem } from "./useItems";

/**
 * The record tapped in the stock window, which lists too little of it to draw
 * its card from. It is read before the card opens, so a refusal is said over
 * the window and no empty card stands there.
 */
export function useScanPickedRecord() {
  const { t } = useTranslation("common");
  const queryClient = useQueryClient();
  const [pickedId, setPickedId] = useState<string | null>(null);
  const { data } = useItem(pickedId ?? "");

  const pick = useCallback(
    async (itemId: string) => {
      try {
        await queryClient.fetchQuery({
          queryKey: queryKeys.items.detail(itemId),
          queryFn: () => itemsApi.getById(itemId),
        });
        setPickedId(itemId);
      } catch (error: unknown) {
        toast.error(extractApiError(error, t("productDefinition.loadFailed")));
      }
    },
    [queryClient, t],
  );
  const drop = useCallback(() => setPickedId(null), []);

  return { picked: pickedId ? data : undefined, pick, drop };
}

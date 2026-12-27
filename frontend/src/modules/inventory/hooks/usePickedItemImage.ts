import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { itemsApi } from "@/lib/api/items";
import { invalidation } from "@/lib/api/invalidation";
import { queryKeys } from "@/hooks/queries/keys";
import { extractApiError } from "@/lib/errors";

/**
 * The photo picked in the edit sheet, held until Save and stored after the item: the
 * update carries the old picture and would overwrite a photo stored at pick time.
 * Closing the sheet drops it.
 */
export function usePickedItemImage(
  itemId: string,
  item: { image_url?: string | null } | undefined,
) {
  const savedUrl = item?.image_url;
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  /**
   * Save stays busy until the sheet closes, so a second click cannot send an update
   * whose stale picture lands after the photo.
   */
  const [isStoring, setIsStoring] = useState(false);

  // A record reloaded while a picked photo waits keeps showing the pick.
  useEffect(() => {
    if (savedUrl && !picked) setPreview(savedUrl);
  }, [savedUrl, picked]);

  // The preview is an object URL, revoked when the preview changes or the sheet closes.
  useEffect(
    () => () => {
      if (preview?.startsWith("blob:")) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  const pick = (file: File) => {
    setPicked(file);
    setPreview(URL.createObjectURL(file));
  };

  /**
   * Stores the picked photo, if any, then calls `done`. On refusal `refused` gets the
   * sentence instead and the preview reverts, so the same file can be picked again.
   */
  const store = async (
    fallback: string,
    refused: (message: string) => void,
    done: () => void,
  ) => {
    if (picked) {
      setIsStoring(true);
      try {
        await itemsApi.uploadImage(itemId, picked);
      } catch (error) {
        setPicked(null);
        setPreview(savedUrl ?? null);
        setIsStoring(false);
        refused(extractApiError(error, fallback));
        return;
      }
      queryClient.invalidateQueries({
        queryKey: queryKeys.items.detail(itemId),
      });
      invalidation.items(queryClient);
    }
    done();
  };

  return {
    preview,
    setPreview,
    hasPicked: picked !== null,
    /** Busy while the update, or the photo that follows it, is on its way. */
    isBusy: (updating: boolean) => updating || isStoring,
    pick,
    store,
  };
}

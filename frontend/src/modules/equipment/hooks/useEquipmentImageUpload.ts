import { useState } from "react";
import { itemsApi } from "@/lib/api/items";

/** The form's image state; pending changes run after the item is saved. */
export function useEquipmentImageUpload() {
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [deleteImageFlag, setDeleteImageFlag] = useState(false);
  const [currentImageUrl, setCurrentImageUrl] = useState<string | null>(null);

  // Kept apart: the form words a refusal by the step refused.
  const removeImage = (itemId: string) => itemsApi.deleteImage(itemId);
  const uploadImage = (itemId: string, file: File) =>
    itemsApi.uploadImage(itemId, file);

  return {
    imageFile,
    setImageFile,
    deleteImageFlag,
    setDeleteImageFlag,
    currentImageUrl,
    setCurrentImageUrl,
    removeImage,
    uploadImage,
  };
}

import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { followUpError } from "@/lib/errors";
import {
  useCreateRecipe,
  useUploadRecipeImage,
} from "@/modules/recipes/hooks/useRecipes";
import type { RecipeCreateInput } from "@/modules/recipes/types/core";

/**
 * Creates a recipe, then uploads the picked photo, which needs the recipe's id.
 * The recipe exists by then, so a refused photo is said as that alone.
 */
export function useCreateRecipeWithPhoto() {
  const { t } = useTranslation("recipes");
  const createMutation = useCreateRecipe();
  const uploadMutation = useUploadRecipeImage();
  return {
    isPending: createMutation.isPending || uploadMutation.isPending,
    mutateAsync: async (data: RecipeCreateInput, photo: File | null) => {
      const recipe = await createMutation.mutateAsync(data);
      if (photo) {
        await uploadMutation
          .mutateAsync({ id: recipe.id, file: photo })
          .catch((e: unknown) =>
            toast.error(followUpError(e, t("errors.image_failed"))),
          );
      }
      return recipe;
    },
  };
}

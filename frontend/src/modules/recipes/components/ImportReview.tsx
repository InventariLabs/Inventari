import { useState } from "react";
import RecipeForm from "./RecipeForm";
import { previewToRow } from "./importReviewUtils";
import type { RecipeCreateInput } from "@/modules/recipes/types/core";
import type { RecipeImportPreview } from "@/modules/recipes/types/nutrition";

interface ImportReviewProps {
  preview: RecipeImportPreview;
  onSave: (data: RecipeCreateInput, photo: File | null) => void;
  onBack: () => void;
  isSaving: boolean;
  /** Why the save failed. It stays on screen, unlike a toast. */
  saveError?: string | null;
}

/** An imported recipe on the recipe's page, looked over before it is saved. */
export default function ImportReview({
  preview,
  onSave,
  onBack,
  isSaving,
  saveError,
}: ImportReviewProps) {
  // Drafted once: the page owns what is typed from here on.
  const [rows] = useState(() => preview.ingredients.map(previewToRow));
  const [initial] = useState(() => ({
    name: preview.name,
    description: preview.description,
    instructions: preview.instructions,
    servings: preview.servings,
    prep_time_minutes: preview.prep_time_minutes,
    tags: preview.tags,
  }));
  return (
    <RecipeForm
      initial={initial}
      initialRows={rows}
      review={{
        sourceUrl: preview.source_url ?? null,
        hasPagePhoto: !!preview.image_source_url,
        converted: preview.ingredients.some(
          (i) => i.original_quantity != null && i.original_unit_text != null,
        ),
        parseWarning: preview.parse_warning === "llm_fallback",
        saveError,
      }}
      isLoading={isSaving}
      onCancel={onBack}
      onSubmit={(data, photo, photoRemoved) =>
        onSave(
          {
            ...data,
            source_url: preview.source_url ?? undefined,
            // A picked or removed photo stands in place of the page's.
            image_source_url:
              photo || photoRemoved
                ? undefined
                : (preview.image_source_url ?? undefined),
          },
          photo,
        )
      }
    />
  );
}

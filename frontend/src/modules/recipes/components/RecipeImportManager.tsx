import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { extractApiError, extractApiErrorCode } from "@/lib/errors";
import { RECIPES_PURPOSE_KEY } from "@/modules/recipes/components/RecipesAiSettings";
import { useCreateRecipeWithPhoto } from "@/modules/recipes/hooks/useCreateRecipeWithPhoto";
import { usePreviewImport } from "@/modules/recipes/hooks/useRecipes";
import { useAiPurposes } from "@/modules/settings/hooks/useAiConnections";
import { ImportModal } from "./ImportModal";
import ImportReview from "./ImportReview";
import type { TFunction } from "i18next";
import type { Recipe, RecipeCreateInput } from "@/modules/recipes/types/core";
import type { RecipeImportPreview } from "@/modules/recipes/types/nutrition";

type ImportMode = "url" | "json";

/** A recipe is one JSON object; a list or a bare value is not one. */
const isJsonObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

interface RecipeImportManagerProps {
  t: TFunction;
  onClose: () => void;
  onImported: (recipe: Recipe) => void;
  /** Said as the review opens and closes: it is a page, not a sheet, and the
   * parent clears its own content out of the way. */
  onReviewingChange: (reviewing: boolean) => void;
}

/**
 * Owns the recipe import flow: the URL/JSON preview, then the review page. The
 * parent mounts it while the import is open and navigates away via
 * `onImported`.
 */
export function RecipeImportManager({
  t,
  onClose,
  onImported,
  onReviewingChange,
}: RecipeImportManagerProps) {
  // Null until the reader picks a tab or edits a field: until then the
  // registry's answer decides the tab, and a late answer moves the sheet off a
  // URL tab that cannot import.
  const [chosenMode, setChosenMode] = useState<ImportMode | null>(null);
  const [importUrl, setImportUrl] = useState("");
  const [importJson, setImportJson] = useState("");
  const [importPreview, setImportPreview] =
    useState<RecipeImportPreview | null>(null);
  const [modalOpen, setModalOpen] = useState(true);
  // A failure is about what one tab held, also when it arrives after the reader
  // has moved to the other.
  const [importError, setImportError] = useState<{
    mode: ImportMode;
    text: string;
  } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [askReplaceWithExample, setAskReplaceWithExample] = useState(false);

  const previewMutation = usePreviewImport();
  const creation = useCreateRecipeWithPhoto();

  // The AI purpose registry knows before any click whether URL import can work.
  // Read `usable`, not the raw binding, which can name a connection the rules
  // refuse. Only a registry that answered and refused blocks the tab. A failed
  // read leaves it open without an error row: the import's own 503 gives the
  // same verdict and is shown below.
  const { data: purposes } = useAiPurposes();
  const recipesPurpose = purposes?.find((p) => p.key === RECIPES_PURPOSE_KEY);
  const urlNeedsAi = recipesPurpose ? !recipesPurpose.usable : false;
  // The URL tab is where the sheet opens only when a page can be read.
  const importMode: ImportMode = chosenMode ?? (urlNeedsAi ? "json" : "url");

  const purposeLabel = () =>
    recipesPurpose
      ? t(recipesPurpose.label_key, {
          defaultValue: recipesPurpose.key,
        })
      : t("recipes:ai.purposeLabel");

  const handleImport = async () => {
    setImportError(null);
    const fail = (text: string) => setImportError({ mode: importMode, text });
    try {
      let preview: RecipeImportPreview;
      if (importMode === "url") {
        const trimmedUrl = importUrl.trim();
        if (!trimmedUrl) return;
        if (!/^https?:\/\//i.test(trimmedUrl)) {
          fail(t("recipes:import_export.invalid_url"));
          return;
        }
        preview = await previewMutation.mutateAsync({
          format: "url",
          url: trimmedUrl,
        });
      } else {
        if (!importJson.trim()) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(importJson);
        } catch {
          fail(t("recipes:import_export.invalid_json"));
          return;
        }
        if (!isJsonObject(parsed)) {
          fail(t("recipes:import_export.json_not_a_recipe"));
          return;
        }
        preview = await previewMutation.mutateAsync({
          format: "json",
          data: parsed,
        });
      }
      setImportPreview(preview);
      setModalOpen(false);
      onReviewingChange(true);
    } catch (err) {
      if (extractApiErrorCode(err) === "LLM_PURPOSE_UNBOUND") {
        // Race fallback: the binding vanished after the modal opened. The
        // purpose is named by its registry label, not its key.
        fail(
          t("recipes:import_export.import_error_ai_not_configured", {
            purpose: purposeLabel(),
          }),
        );
        return;
      }
      const reason = extractApiError(
        err,
        t("recipes:import_export.import_error_unknown"),
      );
      fail(t("recipes:import_export.import_error", { error: reason }));
    }
  };

  const handleReviewSave = async (
    data: RecipeCreateInput,
    photo: File | null,
  ) => {
    setSaveError(null);
    try {
      const recipe = await creation.mutateAsync(data, photo);
      toast.success(
        t("recipes:import_export.import_success", { name: recipe.name }),
      );
      setImportPreview(null);
      setImportUrl("");
      setImportJson("");
      onImported(recipe);
    } catch (err) {
      setSaveError(extractApiError(err, t("recipes:errors.save_failed")));
    }
  };

  // Pasted text may be the reader's only copy, so the example goes in unasked
  // only over an empty field.
  const handleShowImportExample = () => {
    if (importJson.trim()) {
      setAskReplaceWithExample(true);
      return;
    }
    insertImportExample();
  };

  // An edit proves which tab the reader is on, so a registry answer that
  // arrives while they type cannot hide the field under their hands.
  const handleUrlChange = (url: string) => {
    setImportUrl(url);
    setImportError(null);
    setChosenMode("url");
  };

  const handleJsonChange = (json: string) => {
    setImportJson(json);
    setImportError(null);
    setChosenMode("json");
  };

  const insertImportExample = () => {
    setImportError(null);
    setImportJson(
      JSON.stringify(
        {
          name: t("recipes:import_export.example.name"),
          description: t("recipes:import_export.example.description"),
          instructions: t("recipes:import_export.example.instructions"),
          servings: 4,
          prep_time_minutes: 30,
          tags: [t("recipes:import_export.example.tag")],
          ingredients: [
            {
              name: t("recipes:import_export.example.flour"),
              quantity: 300,
              uom: "g",
            },
            {
              name: t("recipes:import_export.example.eggs"),
              quantity: 2,
              uom: "pcs",
            },
            {
              name: t("recipes:import_export.example.milk"),
              quantity: 0.5,
              uom: "l",
            },
          ],
        },
        null,
        2,
      ),
    );
  };

  return (
    <>
      <ConfirmDialog
        open={askReplaceWithExample}
        title={t("recipes:import_export.example_replace_title")}
        message={t("recipes:import_export.example_replace_message")}
        confirmLabel={t("recipes:import_export.example_replace_confirm")}
        cancelLabel={t("common:form.cancel")}
        onConfirm={() => {
          insertImportExample();
          setAskReplaceWithExample(false);
        }}
        onCancel={() => setAskReplaceWithExample(false)}
      />
      <ImportModal
        isOpen={modalOpen}
        importMode={importMode}
        importUrl={importUrl}
        importJson={importJson}
        isPreviewPending={previewMutation.isPending}
        onModeChange={setChosenMode}
        onUrlChange={handleUrlChange}
        onJsonChange={handleJsonChange}
        onShowExample={handleShowImportExample}
        onImport={handleImport}
        onClose={() => {
          setModalOpen(false);
          onClose();
        }}
        titleText={t("recipes:import_export.import_title")}
        urlTabText={t("recipes:import_export.import_from_url")}
        jsonTabText={t("recipes:import_export.import_from_json")}
        urlLabel={t("recipes:import_export.import_url_label")}
        jsonLabel={t("recipes:import_export.import_json_label")}
        urlPlaceholder={t("recipes:import_export.import_url_placeholder")}
        jsonPlaceholder={t("recipes:import_export.import_json_placeholder")}
        urlDescription={t("recipes:import_export.import_url_translation")}
        showExampleText={t("recipes:import_export.show_example")}
        cancelText={t("common:form.cancel")}
        submitText={t("recipes:import_export.import_submit")}
        parsingText={t("recipes:import_export.review_parsing")}
        errorText={importError?.mode === importMode ? importError.text : null}
        urlNeedsAi={urlNeedsAi}
        urlNeedsAiNotice={t("recipes:import_export.ai_connection_required")}
        urlNeedsAiCtaText={t("recipes:import_export.set_up_ai_connection")}
      />

      {importPreview && (
        <ImportReview
          preview={importPreview}
          onSave={handleReviewSave}
          onBack={() => {
            setImportPreview(null);
            setModalOpen(true);
            onReviewingChange(false);
          }}
          isSaving={creation.isPending}
          saveError={saveError}
        />
      )}
    </>
  );
}

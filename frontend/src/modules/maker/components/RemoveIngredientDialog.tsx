import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  openDraftsSentence,
  useOpenDraftsOfRecipe,
} from "@/modules/maker/hooks/useOpenDraftsOfRecipe";
import type { BomLine, MakerRecipe } from "@/modules/maker/types/maker";

/**
 * The question before an ingredient leaves a BOM. It names how many open
 * drafts take the BOM when they close, because removing the line changes
 * what every one of them takes.
 */
export function RemoveIngredientDialog({
  recipe,
  line,
  onConfirm,
  onCancel,
}: {
  recipe: MakerRecipe;
  line: BomLine | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation("maker");
  const openDrafts = useOpenDraftsOfRecipe(recipe, line !== null);
  const question = t("composition.removeConfirm.description", {
    name: line?.child_template_name ?? line?.child_template_id ?? "",
  });
  const drafts = openDraftsSentence(t, openDrafts, "change");
  return (
    <ConfirmDialog
      open={line !== null}
      title={t("composition.removeConfirm.title")}
      message={drafts ? `${question} ${drafts}` : question}
      variant="danger"
      confirmLabel={t("composition.removeIngredient")}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

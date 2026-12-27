import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ClipboardList } from "lucide-react";
import { useBomSummary } from "@/modules/maker/hooks/useBom";

/**
 * Badge in the items table for products with BoM lines, linking to the default
 * recipe card. The lines can sit on a non-default formula; then it opens the
 * catalog.
 *
 * An icon with an accessible name and no word: a noun like "Formula" beside a
 * product name reads as naming the row.
 *
 * The table is virtualized and the summary query cached (staleTime 60s), so
 * repeat renders are cheap.
 */
export function HasBoMBadge({ templateId }: { templateId: string }) {
  const { t } = useTranslation("maker");
  const { data } = useBomSummary(templateId);
  const entry = data?.items.find((i) => i.template_id === templateId);
  if (!entry) return null;

  const to = entry.default_recipe_id
    ? `/maker/recipes/${entry.default_recipe_id}`
    : "/maker";

  return (
    <Link
      to={to}
      className="inline-flex items-center text-accent-700 bg-accent-50 rounded p-1 hover:bg-accent-100 transition-colors"
      aria-label={t("bomEntry.openRecipe")}
      title={t("bomEntry.openRecipe")}
      data-testid="maker-has-bom-badge"
    >
      <ClipboardList size={14} aria-hidden="true" />
    </Link>
  );
}

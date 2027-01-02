import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Checkbox } from "@/module-sdk";
import { extractApiError } from "@/lib/errors";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { useUpdateBomLine } from "@/modules/maker/hooks/useRecipes";
import { heldText } from "@/modules/maker/lib/heldText";
import type { BomLine } from "@/modules/maker/types/maker";

/**
 * For an ingredient with a recipe of its own: a run takes what stock covers
 * from the shelf and makes the rest, unless the line says it is made fresh
 * every time.
 */
export function MakeFreshToggle({
  line,
  canManage,
}: {
  line: BomLine;
  canManage: boolean;
}) {
  const { t } = useTranslation("maker");
  const update = useUpdateBomLine();
  const held = heldText(t, { held: line.stock_held, uom_symbol: line.unit });

  return (
    <span className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-on-muted">
      {!line.make_fresh && line.stock_on_hand != null && (
        <span data-testid="maker-tree-on-hand">
          {t("tree.onHand", {
            qty: formatQuantityLocalized(t, line.stock_on_hand, line.unit),
          })}
          {held && ` · ${held}`}
        </span>
      )}
      <Checkbox
        touchTarget
        label={t("tree.makeFresh")}
        title={t("tree.makeFreshHint")}
        checked={line.make_fresh}
        disabled={!canManage || update.isPending}
        onChange={(e) =>
          update.mutate(
            {
              recipeId: line.recipe_id,
              lineId: line.id,
              data: { make_fresh: e.target.checked },
            },
            {
              onError: (err) =>
                toast.error(extractApiError(err, t("tree.makeFreshFailed"))),
            },
          )
        }
        data-testid={`maker-tree-make-fresh-${line.id}`}
      />
    </span>
  );
}

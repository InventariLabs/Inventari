import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { extractApiError } from "@/lib/errors";
import { Card } from "@/components/ui/Card";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { useUpdateMakerRecipe } from "@/modules/maker/hooks/useRecipes";
import type { ConsumptionRule, MakerRecipe } from "@/modules/maker/types/maker";

interface ConsumptionRuleCardProps {
  recipe: MakerRecipe;
  canManage: boolean;
}

/**
 * What closing a run of this BOM with other ingredient quantities does:
 * allowed, allowed once the differences are confirmed (the default), or
 * refused. Saved as soon as it is chosen; a change goes into the BOM's
 * history like any other.
 */
export function ConsumptionRuleCard({
  recipe,
  canManage,
}: ConsumptionRuleCardProps) {
  const { t } = useTranslation("maker");
  const update = useUpdateMakerRecipe();
  const labels: Record<ConsumptionRule, string> = {
    ALLOW: t("consumptionRule.allow"),
    WARN: t("consumptionRule.warn"),
    BLOCK: t("consumptionRule.block"),
  };

  async function choose(rule: ConsumptionRule) {
    try {
      await update.mutateAsync({
        recipeId: recipe.id,
        data: { consumption_rule: rule },
      });
      toast.success(t("consumptionRule.saved"));
    } catch (err) {
      toast.error(extractApiError(err, t("consumptionRule.saveFailed")));
    }
  }

  return (
    <Card className="p-4 space-y-2" data-testid="maker-consumption-rule">
      {canManage ? (
        <NativeSelect
          label={t("consumptionRule.label")}
          value={recipe.consumption_rule}
          disabled={update.isPending}
          onChange={(e) => void choose(e.target.value as ConsumptionRule)}
          data-testid="maker-consumption-rule-select"
        >
          {(Object.keys(labels) as ConsumptionRule[]).map((rule) => (
            <option key={rule} value={rule}>
              {labels[rule]}
            </option>
          ))}
        </NativeSelect>
      ) : (
        <div>
          <h3 className="text-sm font-semibold text-on">
            {t("consumptionRule.label")}
          </h3>
          <p className="text-sm text-on-secondary">
            {labels[recipe.consumption_rule]}
          </p>
        </div>
      )}
      <p className="text-xs text-on-muted">{t("consumptionRule.hint")}</p>
    </Card>
  );
}

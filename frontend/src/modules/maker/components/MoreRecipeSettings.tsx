import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { FoldRow, PHONE_QUERY, RecordFrame, useMediaQuery } from "@/module-sdk";
import { QueryFailure } from "@/components/ui/QueryResult";
import { cn } from "@/lib/utils";
import { Disclosure } from "@/modules/shared/components/Disclosure";
import { BatchYieldEditor } from "@/modules/maker/components/BatchYieldEditor";
import { BomTreeEditor } from "@/modules/maker/components/BomTreeEditor";
import { ConsumptionRuleCard } from "@/modules/maker/components/ConsumptionRuleCard";
import { useTemplateIdsWithBom } from "@/modules/maker/hooks/useBom";
import type { MakerRecipe } from "@/modules/maker/types/maker";

/**
 * What a recipe is set up with once and read rarely: what one batch makes,
 * what closing a batch with other amounts does, and — for a recipe with an
 * ingredient made from a recipe of its own — the nested view.
 */
export function MoreRecipeSettings({
  recipe,
  canManage,
}: {
  recipe: MakerRecipe;
  canManage: boolean;
}) {
  const { t } = useTranslation("maker");
  const isPhone = useMediaQuery(PHONE_QUERY);
  const settings = (
    <>
      {canManage && <BatchYieldEditor recipe={recipe} />}
      <ConsumptionRuleCard recipe={recipe} canManage={canManage} />
      {canManage && <NestedRecipes recipe={recipe} />}
    </>
  );
  const heading = {
    title: t("composition.moreSettings"),
    hint: t("composition.moreSettingsHint"),
    "data-testid": "maker-recipe-settings",
  };
  if (isPhone) {
    return (
      <RecordFrame>
        <FoldRow {...heading}>{settings}</FoldRow>
      </RecordFrame>
    );
  }
  return <Disclosure {...heading}>{settings}</Disclosure>;
}

/**
 * Recipes inside recipes: the only view that shows one nested in another, and
 * the only place a line can be re-parented, which writes the recipe — so it
 * is the manager's.
 */
function NestedRecipes({ recipe }: { recipe: MakerRecipe }) {
  const { t } = useTranslation("maker");
  const templates = useTemplateIdsWithBom();
  const [open, setOpen] = useState(false);
  if (templates.isError) {
    return (
      <QueryFailure
        error={templates.error}
        onRetry={() => void templates.refetch()}
      />
    );
  }
  const nested = (recipe.lines ?? []).some((line) =>
    templates.data?.includes(line.child_template_id),
  );
  if (!nested) return null;
  return (
    <div>
      <Button
        size="content"
        type="button"
        variant="ghost"
        onClick={() => setOpen((v) => !v)}
        className="px-1 min-h-11 md:min-h-0 gap-1 text-sm text-on hover:bg-transparent active:bg-transparent"
        aria-expanded={open}
        aria-describedby="maker-composition-tree-hint"
        data-testid="maker-composition-tree-toggle"
      >
        <ChevronDown
          size={18}
          aria-hidden="true"
          className={cn("text-on-muted", open && "rotate-180")}
        />
        {t("bom.treeToggle")}
      </Button>
      <p
        id="maker-composition-tree-hint"
        className="px-1 mt-1 text-xs text-on-muted max-w-prose"
        data-testid="maker-composition-tree-hint"
      >
        {t("bom.treeHint")}
      </p>
      {open && (
        <div className="mt-3">
          <BomTreeEditor
            templateId={recipe.output_template_id}
            recipeId={recipe.id}
          />
        </div>
      )}
    </div>
  );
}

import { useState } from "react";
import { extractApiError } from "@/lib/errors";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { copyTextOrExplain } from "@/lib/clipboard";
import {
  CalendarPlus,
  CheckCircle2,
  ChefHat,
  Copy,
  Download,
  Edit2,
  Factory,
  FileJson,
  PackageOpen,
  Printer,
  Star,
  Trash2,
} from "lucide-react";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/Button";
import { useModules } from "@/contexts/ModulesContext";
import { downloadBlob } from "@/utils/helpers";
import {
  PageActions,
  PHONE_QUERY,
  TypedSlot,
  useMediaQuery,
  type PageAction,
} from "@/module-sdk";
import { CookForStockButton } from "./CookForStockButton";
import {
  AddToMealPlanButton,
  MealPlanPickerModal,
} from "./MealPlanPickerModal";
import { useExportRecipe } from "../hooks/useRecipes";
import type { Recipe } from "../types/core";

interface RecipeDetailActionsProps {
  recipe: Recipe & { picking_open?: boolean };
  justCompleted: boolean;
  hasInstructions: boolean;
  onToggleFavorite: () => void;
  onDuplicate: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onStartPicking: () => void;
  onStartCooking: () => void;
  /** Whether the account may change the recipe (`recipes:write`). */
  canWrite?: boolean;
  /**
   * Whether it may finish a picking or cooking session (`recipes:consume`).
   *
   * Separate from the first: starting a session is an ordinary write, but
   * the endpoint that takes the stock off the shelf asks for its own key.
   * Offering the session to an account that cannot finish it is the same
   * defect one step later — the refusal would arrive at the last screen.
   */
  canConsume?: boolean;
}

export function RecipeDetailActions(props: RecipeDetailActionsProps) {
  return useMediaQuery(PHONE_QUERY) ? (
    <PhoneRecipeActions {...props} />
  ) : (
    <WideRecipeActions {...props} />
  );
}

/**
 * Header actions of the recipe detail page (rendered by the shell via
 * useModulePageHeader). hierarchy:
 *
 * - "Cook step by step" is the primary action — the reason a recipe is open.
 *   It reads the recipe and touches no shelf by itself; its final screen asks
 *   whether the ingredients come off the stock.
 * - "Take from stock" is secondary — it moves stock right now, and the name
 *   says so before anyone clicks.
 * - Delete, Duplicate and Print sit behind an overflow menu — the destructive
 *   action is not one misclick away from Edit.
 * - The two production/planning actions stay grouped, each describing its
 *   consequence via a native tooltip.
 */
function FavoriteStar({ recipe }: { recipe: Recipe }) {
  return (
    <Star
      size={16}
      aria-hidden="true"
      className={
        recipe.is_favorite ? "text-amber-500 fill-amber-500" : undefined
      }
    />
  );
}

function WideRecipeActions({
  recipe,
  justCompleted,
  hasInstructions,
  onToggleFavorite,
  onDuplicate,
  onEdit,
  onDelete,
  onStartPicking,
  onStartCooking,
  canWrite = true,
  canConsume = true,
}: RecipeDetailActionsProps) {
  const { t } = useTranslation(["recipes", "common"]);
  return (
    <div className="flex items-center gap-1 flex-wrap justify-end">
      {canWrite && (
        <Button
          variant="ghost"
          size="icon"
          onClick={onToggleFavorite}
          aria-label={t("common:a11y.favorite")}
          title={t("common:a11y.favorite")}
          className="text-on-muted hover:text-on-warning hover:bg-amber-50"
        >
          <FavoriteStar recipe={recipe} />
        </Button>
      )}
      {canWrite && (
        <Button
          variant="ghost"
          size="icon"
          onClick={onEdit}
          aria-label={t("common:a11y.edit")}
          title={t("common:a11y.edit")}
          className="text-on-muted hover:text-on hover:bg-primary-50"
        >
          <Edit2 size={16} />
        </Button>
      )}

      <OverflowMenu
        recipe={recipe}
        onDuplicate={onDuplicate}
        onDelete={onDelete}
        canWrite={canWrite}
      />

      {/* Production/planning pair — grouped; each action names its effect. The
          frame is a ring, not a border: a bordered box with vertical padding
          stands 6 px taller than the 40 px buttons beside it. */}
      {canWrite && (
        <div className="flex items-center gap-1 rounded-lg px-1 bg-surface-card/60 ring-1 ring-inset ring-border">
          <span title={t("recipes:actions.cook_for_stock_hint")}>
            <CookForStockButton recipe={recipe} className="border-0" />
          </span>
          <span title={t("recipes:actions.add_to_meal_plan_hint")}>
            <AddToMealPlanButton recipe={recipe} className="border-0" />
          </span>
        </div>
      )}

      {/* Secondary: pulls ingredients from stock right now — the one of the
          pair whose name owns up to it */}
      {canWrite && canConsume && (
        <Button
          variant="secondary"
          onClick={onStartPicking}
          disabled={justCompleted}
          className="gap-2"
        >
          {justCompleted ? (
            <>
              <CheckCircle2 size={16} />
              {t("picking.just_completed")}
            </>
          ) : (
            <>
              <PackageOpen size={16} />
              {recipe.picking_open
                ? t("picking.resume")
                : t("actions.start_picking")}
            </>
          )}
        </Button>
      )}

      {/* Primary: cook step by step */}
      {hasInstructions && canWrite && canConsume && (
        <Button onClick={onStartCooking} className="gap-2">
          <ChefHat size={16} />
          {t("cooking_mode.start_cooking")}
        </Button>
      )}
    </div>
  );
}

/** The recipe's two exports: a JSON file, and Schema.org to the clipboard. */
function useRecipeExports(recipe: Recipe) {
  const { t } = useTranslation(["recipes", "common"]);
  const exportMutation = useExportRecipe();

  const exportJson = async () => {
    try {
      const data = await exportMutation.mutateAsync({
        id: recipe.id,
        format: "json",
      });
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: "application/json",
      });
      downloadBlob(blob, `recipe-${recipe.id}.json`);
    } catch (error) {
      toast.error(extractApiError(error, t("recipes:errors.export_failed")));
    }
  };

  const exportSchemaOrg = async () => {
    try {
      const data = await exportMutation.mutateAsync({
        id: recipe.id,
        format: "schema_org",
      });
      const copied = await copyTextOrExplain(
        JSON.stringify(data, null, 2),
        t("common:copy.failed"),
      );
      if (copied) toast.success(t("recipes:import_export.export_copied"));
    } catch (error) {
      toast.error(extractApiError(error, t("recipes:errors.export_failed")));
    }
  };

  return { exportJson, exportSchemaOrg, exporting: exportMutation.isPending };
}

/** Overflow "⋯" menu: Delete, Duplicate, Print and the two exports. */
function OverflowMenu({
  recipe,
  onDuplicate,
  onDelete,
  canWrite,
}: {
  recipe: Recipe;
  onDuplicate: () => void;
  onDelete: () => void;
  /** Print and the two exports are reads and stay; the rest are writes. */
  canWrite: boolean;
}) {
  const { t } = useTranslation(["recipes", "common"]);
  const { exportJson, exportSchemaOrg, exporting } = useRecipeExports(recipe);

  return (
    <ActionMenu
      label={t("recipes:meal_planner.more_actions")}
      align="start"
      triggerClassName="hover:bg-primary-50"
      actions={[
        ...(canWrite
          ? [
              {
                id: "duplicate",
                label: t("recipes:actions.duplicate"),
                icon: <Copy size={16} />,
                onSelect: onDuplicate,
              },
            ]
          : []),
        {
          id: "print",
          label: t("recipes:print.print"),
          icon: <Printer size={16} />,
          onSelect: () => window.print(),
        },
        {
          id: "export-json",
          label: t("recipes:import_export.export_json"),
          icon: <Download size={16} />,
          disabled: exporting,
          onSelect: () => void exportJson(),
        },
        {
          id: "export-schema-org",
          label: t("recipes:import_export.export_schema_org"),
          icon: <FileJson size={16} />,
          disabled: exporting,
          onSelect: () => void exportSchemaOrg(),
        },
        ...(canWrite
          ? [
              {
                id: "delete",
                label: t("common:a11y.delete"),
                icon: <Trash2 size={16} />,
                destructive: true,
                onSelect: onDelete,
              },
            ]
          : []),
      ]}
    />
  );
}

/**
 * The same recipe on a phone: cooking it in the bar with taking from stock
 * beside it, and everything else behind the three dots. A picking already
 * open is the step due.
 */
function PhoneRecipeActions({
  recipe,
  justCompleted,
  hasInstructions,
  onToggleFavorite,
  onDuplicate,
  onEdit,
  onDelete,
  onStartPicking,
  onStartCooking,
  canWrite = true,
  canConsume = true,
}: RecipeDetailActionsProps) {
  const { t } = useTranslation(["recipes", "common"]);
  const { isModuleEnabled } = useModules();
  const { exportJson, exportSchemaOrg, exporting } = useRecipeExports(recipe);
  // The sheets live beside the menu: inside it, closing it would unmount them.
  const [sheet, setSheet] = useState<"cook" | "plan" | null>(null);
  const cookForStock = canWrite && isModuleEnabled("maker");
  const consumes = canWrite && canConsume;
  const cooks = consumes && hasInstructions;
  const resumes = Boolean(recipe.picking_open);
  const takesFirst = !justCompleted && (resumes || !cooks);
  const takingRole = takesFirst ? "next" : "second";

  const offered: (PageAction | false)[] = [
    cooks && {
      id: "cook",
      label: t("cooking_mode.start_cooking"),
      icon: <ChefHat size={16} aria-hidden="true" />,
      role: takesFirst ? "second" : "next",
      onSelect: onStartCooking,
    },
    consumes && {
      id: "take",
      label: justCompleted
        ? t("picking.just_completed")
        : resumes
          ? t("picking.resume")
          : t("actions.start_picking"),
      icon: justCompleted ? (
        <CheckCircle2 size={16} aria-hidden="true" />
      ) : (
        <PackageOpen size={16} aria-hidden="true" />
      ),
      role: justCompleted ? undefined : takingRole,
      disabled: justCompleted,
      onSelect: onStartPicking,
    },
    canWrite && {
      id: "favorite",
      label: t("common:a11y.favorite"),
      icon: <FavoriteStar recipe={recipe} />,
      onSelect: onToggleFavorite,
    },
    canWrite && {
      id: "edit",
      label: t("common:a11y.edit"),
      icon: <Edit2 size={16} aria-hidden="true" />,
      onSelect: onEdit,
    },
    cookForStock && {
      id: "cook-for-stock",
      label: t("recipes:cookForStock.button"),
      icon: <Factory size={16} aria-hidden="true" />,
      onSelect: () => setSheet("cook"),
    },
    canWrite && {
      id: "add-to-meal-plan",
      label: t("recipes:meal_planner.add_to_plan"),
      icon: <CalendarPlus size={16} aria-hidden="true" />,
      onSelect: () => setSheet("plan"),
    },
    canWrite && {
      id: "duplicate",
      label: t("recipes:actions.duplicate"),
      icon: <Copy size={16} aria-hidden="true" />,
      onSelect: onDuplicate,
    },
    {
      id: "print",
      label: t("recipes:print.print"),
      icon: <Printer size={16} aria-hidden="true" />,
      onSelect: () => window.print(),
    },
    {
      id: "export-json",
      label: t("recipes:import_export.export_json"),
      icon: <Download size={16} aria-hidden="true" />,
      disabled: exporting,
      onSelect: () => void exportJson(),
    },
    {
      id: "export-schema-org",
      label: t("recipes:import_export.export_schema_org"),
      icon: <FileJson size={16} aria-hidden="true" />,
      disabled: exporting,
      onSelect: () => void exportSchemaOrg(),
    },
    canWrite && {
      id: "delete",
      label: t("common:a11y.delete"),
      icon: <Trash2 size={16} aria-hidden="true" />,
      destructive: true,
      onSelect: onDelete,
    },
  ];

  return (
    <>
      <PageActions actions={offered.filter((action) => action !== false)} />
      {cookForStock && (
        <TypedSlot
          name="recipe_cook_for_stock"
          data={{
            open: sheet === "cook",
            onClose: () => setSheet(null),
            recipe,
          }}
        />
      )}
      {canWrite && (
        <MealPlanPickerModal
          open={sheet === "plan"}
          onClose={() => setSheet(null)}
          recipe={recipe}
        />
      )}
    </>
  );
}

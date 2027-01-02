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
  ShoppingCart,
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
  useHasPermission,
  useMediaQuery,
  type PageAction,
} from "@/module-sdk";
import { MealPlanPickerModal } from "./MealPlanPickerModal";
import { AddMissingToList } from "./AddMissingToList";
import { useAddMissing } from "../hooks/useAddMissing";
import { useExportRecipe } from "../hooks/useRecipes";
import type { TranslateFn } from "@/types/i18n";
import type { Recipe } from "../types/core";

/** What the button that takes the ingredients from stock says right now. */
function takeFace(
  t: TranslateFn,
  justCompleted: boolean,
  resumes: boolean,
  inBar = false,
) {
  if (justCompleted) {
    return {
      label: t("picking.just_completed"),
      icon: <CheckCircle2 size={16} aria-hidden="true" />,
    };
  }
  const start = inBar
    ? t("actions.start_picking_short")
    : t("actions.start_picking");
  const resume = inBar ? t("picking.resume_short") : t("picking.resume");
  return {
    label: resumes ? resume : start,
    icon: <PackageOpen size={16} aria-hidden="true" />,
  };
}

/** What a press on the page's cooking buttons needs to know. */
interface CookingProps {
  recipe: Recipe & { picking_open?: boolean };
  activeServings: number;
  justCompleted: boolean;
  hasInstructions: boolean;
  onStartPicking: () => void;
  onStartCooking: () => void;
  /** Whether the account may change the recipe (`recipes:write`). */
  canWrite?: boolean;
  /**
   * Whether it may finish a picking or cooking session (`recipes:consume`).
   * Starting one is an ordinary write, but taking the stock asks for its own
   * key, and an account without it would be refused at the last screen.
   */
  canConsume?: boolean;
}

export type RecipeSheet = "cook" | "plan";

interface RecipeDetailActionsProps extends CookingProps {
  onToggleFavorite: () => void;
  onDuplicate: () => void;
  onEdit: () => void;
  onDelete: () => void;
  /** The open sheet, held by the page: its buttons open one too. */
  sheet: RecipeSheet | null;
  onSheetChange: (sheet: RecipeSheet | null) => void;
}

export function RecipeDetailActions(props: RecipeDetailActionsProps) {
  const { recipe, canWrite = true, sheet, onSheetChange } = props;
  const { isModuleEnabled } = useModules();
  const isPhone = useMediaQuery(PHONE_QUERY);
  // The sheet writes a production recipe, which asks for both of maker's keys.
  const writesRuns = useHasPermission("maker:write");
  const writesFormulas = useHasPermission("maker:manage");
  const cookForStock =
    canWrite && writesRuns && writesFormulas && isModuleEnabled("maker");

  // The sheets stand beside both layouts, so a window that changes width keeps
  // the open one and what was typed in it.
  return (
    <>
      {isPhone ? (
        <PhoneRecipeActions {...props} cookForStock={cookForStock} />
      ) : (
        <WideRecipeActions {...props} cookForStock={cookForStock} />
      )}
      {cookForStock && (
        <TypedSlot
          name="recipe_cook_for_stock"
          data={{
            open: sheet === "cook",
            onClose: () => onSheetChange(null),
            recipe,
          }}
        />
      )}
      {canWrite && (
        <MealPlanPickerModal
          open={sheet === "plan"}
          onClose={() => onSheetChange(null)}
          recipe={recipe}
        />
      )}
    </>
  );
}

/** What each layout is told about the sheets it opens. */
interface LayoutProps extends RecipeDetailActionsProps {
  cookForStock: boolean;
}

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

/**
 * The header's actions from `md` up, rendered by the shell via
 * useModulePageHeader: the favourite star, Edit, and everything rarer behind an
 * overflow menu, so Delete is not one misclick from Edit. Cooking has its own
 * buttons beside the recipe, {@link RecipeCookButtons}.
 */
function WideRecipeActions({
  recipe,
  onToggleFavorite,
  onDuplicate,
  onEdit,
  onDelete,
  onSheetChange,
  canWrite = true,
  cookForStock,
}: LayoutProps) {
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
        onCookForStock={cookForStock ? () => onSheetChange("cook") : undefined}
        onDuplicate={onDuplicate}
        onDelete={onDelete}
        canWrite={canWrite}
      />
    </div>
  );
}

/**
 * The buttons beside the recipe from `md` up.
 *
 * - "Cook step by step" is primary. It touches no shelf by itself; its final
 *   screen asks whether the ingredients come off the stock.
 * - "Take from stock" is secondary: it moves stock right now, and its name says
 *   so.
 */
export function RecipeCookButtons({
  recipe,
  activeServings,
  justCompleted,
  hasInstructions,
  onStartPicking,
  onStartCooking,
  onPlan,
  canWrite = true,
  canConsume = true,
}: CookingProps & { onPlan: () => void }) {
  const { t } = useTranslation(["recipes", "common"]);
  if (!canWrite) return null;
  const take = takeFace(t, justCompleted, Boolean(recipe.picking_open));
  return (
    <div className="mt-4 flex flex-col gap-2">
      {hasInstructions && canConsume && (
        <Button onClick={onStartCooking} className="w-full gap-2">
          <ChefHat size={16} />
          {t("cooking_mode.start_cooking")}
        </Button>
      )}

      {canConsume && (
        <Button
          variant="secondary"
          onClick={onStartPicking}
          disabled={justCompleted}
          className="w-full gap-2"
        >
          {take.icon}
          {take.label}
        </Button>
      )}

      <Button
        variant="outline"
        onClick={onPlan}
        className="w-full gap-2"
        title={t("recipes:actions.add_to_meal_plan_hint")}
        data-testid="add-to-meal-plan-button"
      >
        <CalendarPlus size={16} />
        {t("recipes:meal_planner.add_to_plan")}
      </Button>

      <AddMissingToList recipeId={recipe.id} activeServings={activeServings} />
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

/** Overflow "⋯" menu: cooking a batch, Delete, Duplicate, Print and the two
 * exports. */
function OverflowMenu({
  recipe,
  onCookForStock,
  onDuplicate,
  onDelete,
  canWrite,
}: {
  recipe: Recipe;
  /** Absent where the account or the instance cannot cook for stock. */
  onCookForStock?: () => void;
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
        ...(onCookForStock
          ? [
              {
                id: "cook-for-stock",
                label: t("recipes:cookForStock.button"),
                description: t("recipes:actions.cook_for_stock_hint"),
                icon: <Factory size={16} />,
                testId: "cook-for-stock-button",
                onSelect: onCookForStock,
              },
            ]
          : []),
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
 * Cooking, taking from stock and buying what is missing, on a phone. The bar
 * holds the first two that apply and the rest wait in the menu; a picking
 * already open is the step due.
 */
function usePhoneCookingActions({
  recipe,
  activeServings,
  justCompleted,
  hasInstructions,
  onStartPicking,
  onStartCooking,
  canWrite = true,
  canConsume = true,
}: CookingProps): (PageAction | false)[] {
  const { t } = useTranslation("recipes");
  const buy = useAddMissing(recipe.id, activeServings);
  const consumes = canWrite && canConsume;
  const cooks = consumes && hasInstructions;
  const resumes = Boolean(recipe.picking_open);
  const takesFirst = !justCompleted && (resumes || !cooks);
  const bar = [
    takesFirst && consumes && "take",
    cooks && "cook",
    buy.offered && buy.count > 0 && "buy",
    !takesFirst && !justCompleted && consumes && "take",
  ].filter(Boolean);
  const roleOf = (id: string): PageAction["role"] =>
    bar[0] === id ? "next" : bar[1] === id ? "second" : undefined;

  return [
    cooks && {
      id: "cook",
      // Always one of the bar's two, where the words have half a phone.
      label: t("cooking_mode.start_cooking_short"),
      icon: <ChefHat size={16} aria-hidden="true" />,
      role: roleOf("cook"),
      onSelect: onStartCooking,
    },
    consumes && {
      id: "take",
      ...takeFace(t, justCompleted, resumes, Boolean(roleOf("take"))),
      role: roleOf("take"),
      disabled: justCompleted,
      onSelect: onStartPicking,
    },
    buy.offered && {
      id: "buy",
      label: roleOf("buy")
        ? t("shopping.add_missing_short")
        : t("shopping.add_missing_button"),
      icon: <ShoppingCart size={16} aria-hidden="true" />,
      role: roleOf("buy"),
      disabled: buy.disabled,
      isLoading: buy.pending,
      onSelect: () => void buy.add(),
    },
  ];
}

/**
 * The same recipe on a phone: what cooking it asks for in the bar, everything
 * else behind the three dots.
 */
function PhoneRecipeActions(props: LayoutProps) {
  const {
    recipe,
    onToggleFavorite,
    onDuplicate,
    onEdit,
    onDelete,
    canWrite = true,
    cookForStock,
    onSheetChange,
  } = props;
  const { t } = useTranslation(["recipes", "common"]);
  const { exportJson, exportSchemaOrg, exporting } = useRecipeExports(recipe);
  const cooking = usePhoneCookingActions(props);

  const offered: (PageAction | false)[] = [
    ...cooking,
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
      onSelect: () => onSheetChange("cook"),
    },
    canWrite && {
      id: "add-to-meal-plan",
      label: t("recipes:meal_planner.add_to_plan"),
      icon: <CalendarPlus size={16} aria-hidden="true" />,
      onSelect: () => onSheetChange("plan"),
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

  return <PageActions actions={offered.filter((action) => action !== false)} />;
}

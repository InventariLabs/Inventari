import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import type { TFunction } from "i18next";
import {
  BookOpen,
  FlaskConical,
  Hammer,
  Star,
  Tag,
  Trash2,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import {
  TypedSlot,
  StaleRecordNotice,
  PageActions,
  type PageAction,
} from "@/module-sdk";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { extractApiError, isNotFoundError } from "@/lib/errors";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useProductionOrders } from "@/modules/maker/hooks/useProduction";
import { useCanManage, useCanWrite } from "@/hooks/useCanWrite";
import { useModules } from "@/contexts/ModulesContext";
import { QueryError, QueryFailure } from "@/components/ui/QueryResult";
import { RecordNotFound } from "@/components/ui/RecordNotFound";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import {
  useDeleteMakerRecipe,
  useMakerRecipe,
  useMakerRecipeAvailability,
  useUpdateMakerRecipe,
} from "@/modules/maker/hooks/useRecipes";
import { AvailabilityBadge } from "@/modules/maker/components/AvailabilityBadge";
import { MissingIngredients } from "@/modules/maker/components/MissingIngredients";
import { RecipeShortageNotice } from "@/modules/maker/components/RecipeShortageNotice";
import { RecipeYieldsCard } from "@/modules/maker/components/RecipeYieldsCard";
import { CompositionTab } from "@/modules/maker/pages/tabs/CompositionTab";
import { CostResultTab } from "@/modules/maker/pages/tabs/CostResultTab";
import { HistoryTab } from "@/modules/maker/pages/tabs/HistoryTab";
import { LabelTab } from "@/modules/maker/pages/tabs/LabelTab";
import { ProductionCreateSheet } from "@/modules/maker/components/ProductionCreateSheet";
import { productUnderName } from "@/modules/maker/lib/productUnderName";
import { recipeSummary } from "@/modules/maker/lib/recipeSummary";
import { formatDate } from "@/utils/helpers";

type TabKey = "composition" | "cost" | "label" | "history";

/** What the recipe's header offers, each where the account may do it. */
function recipeActions(
  t: TFunction<"maker">,
  {
    onSetDefault,
    onDelete,
    onMake,
  }: {
    onSetDefault?: () => void;
    onDelete?: () => void;
    onMake?: () => void;
  },
): PageAction[] {
  const actions: (PageAction | undefined)[] = [
    onSetDefault && {
      id: "set-default",
      label: t("detail.setAsDefault"),
      icon: <Star size={16} aria-hidden="true" />,
      variant: "outline",
      testId: "maker-recipe-set-default",
      onSelect: onSetDefault,
    },
    onDelete && {
      id: "delete",
      label: t("detail.deleteRecipe"),
      icon: <Trash2 size={16} aria-hidden="true" />,
      variant: "ghostDanger",
      destructive: true,
      // A divider keeps it apart from the safe action beside it, and the
      // variant carries the warning at rest (UI_GUIDELINES §2.13a).
      separated: onSetDefault !== undefined,
      testId: "maker-recipe-delete",
      onSelect: onDelete,
    },
    onMake && {
      id: "make-batch",
      label: t("detail.makeBatch"),
      icon: <Hammer size={16} aria-hidden="true" />,
      role: "next",
      variant: "primary",
      testId: "maker-recipe-make-batch",
      onSelect: onMake,
    },
  ];
  return actions.filter((action) => action !== undefined);
}

export default function RecipeDetailPage() {
  const { recipeId } = useParams<{ recipeId: string }>();
  const { t } = useTranslation("maker");
  const navigate = useNavigate();
  const { setHeader } = useModulePageHeader();
  // A formula decides what production takes from stock, so writing it —
  // including deleting it — belongs to maker:manage, not to the floor.
  const canManage = useCanManage("maker");
  // Starting a batch is the floor's write, as in the catalog.
  const canWrite = useCanWrite("maker");
  // Two ways out of a missing ingredient, each gated by the door it uses:
  // a stock record needs items:write, and an order needs purchasing on and
  // its own write right.
  const canAddStock = useCanWrite("items");
  const canOrderPurchases = useCanWrite("purchase_orders");
  const { isModuleEnabled } = useModules();
  const canOrder = isModuleEnabled("purchase_orders") && canOrderPurchases;
  // One batch: the notice names what a run of this formula would lack. The
  // endpoint asks for no batches unless told, and zero of them needs nothing.
  const { data: availability } = useMakerRecipeAvailability(recipeId, "1");
  const [activeTab, setActiveTab] = useState<TabKey>("composition");
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [making, setMaking] = useState(false);

  const { data: recipe, isLoading, error, refetch } = useMakerRecipe(recipeId);
  // One batch of the product is enough to know the recipe is in use.
  const batches = useProductionOrders(
    { output_template_id: recipe?.output_template_id, limit: 1 },
    { enabled: Boolean(recipe) },
  );
  const used = (batches.data?.items.length ?? 0) > 0;

  // Deleting a formula lived on the removed /maker/bom screen, where it
  // deleted "the recipe of this product" — meaningless once a product can
  // have several. Here it deletes the one on screen.
  const deleteRecipe = useDeleteMakerRecipe();
  // The first formula of a product is born default and stays that way until
  // someone names another one — the flip lives on the update path, under the
  // same lock that creation takes, so the demotion and the election are one
  // transaction. This is the door to it; `mutate` is referentially stable
  // (mutationFactory), which is what lets it sit in this effect.
  const { mutate: setDefaultMutate } = useUpdateMakerRecipe();

  useEffect(() => {
    if (!recipe) return;
    setHeader({
      title: recipe.name,
      subtitle: [productUnderName(recipe), recipeSummary(t, recipe)]
        .filter(Boolean)
        .join(" · "),
      backTo: "/maker",
      actions: (
        <PageActions
          size="default"
          actions={recipeActions(t, {
            // Naming this formula the default demotes the previous one —
            // the backend does both under one lock. The toast says the
            // choice landed, because the badge is the only visible
            // consequence.
            onSetDefault:
              canManage && !recipe.is_default
                ? () =>
                    setDefaultMutate(
                      { recipeId: recipe.id, data: { is_default: true } },
                      {
                        onSuccess: () =>
                          toast.success(t("detail.setDefaultSuccess")),
                        onError: (err) => {
                          toast.error(
                            extractApiError(err, t("detail.setDefaultFailed")),
                          );
                        },
                      },
                    )
                : undefined,
            onDelete: canManage ? () => setShowDeleteConfirm(true) : undefined,
            onMake: canWrite ? () => setMaking(true) : undefined,
          })}
        />
      ),
    });
  }, [recipe, setHeader, t, canManage, canWrite, setDefaultMutate]);

  // One object per recipe: the sheet takes a new one as a new choice and
  // would drop what was typed on every refetch of this page.
  const batchOf = useMemo(
    () =>
      recipe && {
        output_template_id: recipe.output_template_id,
        name: recipe.output_template_name ?? recipe.name,
        recipe_id: recipe.id,
      },
    [recipe],
  );

  function handleDelete() {
    if (!recipe) return;
    deleteRecipe.mutate(recipe.id, {
      onSuccess: () => {
        toast.success(t("detail.recipeDeleted"));
        navigate("/maker");
      },
      onError: (err) => {
        toast.error(extractApiError(err, t("detail.recipeDeleteFailed")));
      },
    });
  }

  if (isLoading) {
    return (
      <div className="text-center py-12 text-on-muted">
        {t("bomDetail.loading")}
      </div>
    );
  }

  // A recipe that was deleted is not a failed request: one of the two is worth
  // asking about again, and the other never will be.
  if (error && !isNotFoundError(error) && !recipe) {
    return (
      <QueryError
        error={error}
        title={t("bomDetail.loadFailed")}
        message={extractApiError(error, t("bomDetail.loadFailedDesc"))}
        onRetry={() => void refetch()}
        backTo="/maker"
        backLabel={t("bomDetail.back")}
      />
    );
  }

  if (!recipe) {
    return (
      <RecordNotFound
        title={t("bomDetail.notFound")}
        pageTitle={t("catalog.title")}
        backTo="/maker"
        backLabel={t("bomDetail.back")}
      />
    );
  }

  return (
    <div className="space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <StaleRecordNotice error={error} onRetry={() => void refetch()} />
      {/* The header drops its subtitle on a phone. */}
      <p
        className="sm:hidden text-sm text-on-muted"
        data-testid="maker-recipe-summary"
      >
        {recipeSummary(t, recipe)}
      </p>

      {/* Before the first batch the quiet line below says what is at hand; a
          red count of missing ingredients would repeat it. */}
      {used && <AvailabilityBadge recipeId={recipe.id} />}
      {recipe.source_recipe_id && (
        <p className="text-xs text-on-muted flex items-center gap-1">
          <BookOpen size={12} />
          {t("detail.sourceRecipe", {
            date: formatDate(recipe.source_snapshot_at),
          })}
        </p>
      )}

      {/* At the top, before the tabs: a formula whose ingredients the
          records do not hold says so on arrival, and the two answers —
          enter the stock, or order it — are on the same notice. */}
      {batches.isError && (
        <QueryFailure
          error={batches.error}
          message={t("productionList.error")}
          onRetry={() => void batches.refetch()}
        />
      )}
      {/* Which notice is right depends on whether a batch was ever made, so
          none is drawn until that is known. */}
      {batches.data && (
        <RecipeShortageNotice
          recipeId={recipe.id}
          availability={availability}
          canAddStock={canAddStock}
          canOrder={canOrder}
          used={used}
        />
      )}

      <ReadOnlyNotice module="maker" />

      {/* Above the tabs: the cost and the label both lack these. */}
      <MissingIngredients recipe={recipe} canManage={canManage} />

      <RecipeYieldsCard recipeId={recipe.id} canManage={canManage} />

      <Tabs
        defaultValue="composition"
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as TabKey)}
      >
        {/* Four tabs with their icons do not fit a 390 px phone, and the last
            reads as cut off: there the words go alone. */}
        <TabsList className="w-full sm:w-auto [&_[role=tab]_svg]:hidden sm:[&_[role=tab]_svg]:block">
          <TabsTrigger value="composition" icon={<FlaskConical size={16} />}>
            {t("detail.tabs.composition")}
          </TabsTrigger>
          <TabsTrigger value="cost" icon={<Wallet size={16} />}>
            {t("detail.tabs.cost")}
          </TabsTrigger>
          <TabsTrigger value="label" icon={<Tag size={16} />}>
            {t("detail.tabs.label")}
          </TabsTrigger>
          <TabsTrigger value="history" icon={<BookOpen size={16} />}>
            {t("detail.tabs.history")}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="composition">
          <CompositionTab recipe={recipe} />
        </TabsContent>
        <TabsContent value="cost">
          <CostResultTab
            recipe={recipe}
            onAddPrices={() => setActiveTab("composition")}
          />
        </TabsContent>
        <TabsContent value="label">
          <LabelTab recipe={recipe} />
        </TabsContent>
        <TabsContent value="history">
          <HistoryTab recipe={recipe} />
        </TabsContent>
      </Tabs>

      {/* A trade add-on's calculator, beside the tabs it extends. */}
      <TypedSlot name="maker_recipe_extra" data={{ recipe }} />

      {making && (
        <ProductionCreateSheet
          open
          onClose={() => setMaking(false)}
          preselectedProduct={batchOf}
        />
      )}

      <ConfirmDialog
        open={showDeleteConfirm}
        title={t("detail.deleteConfirm.title")}
        message={t("detail.deleteConfirm.description")}
        confirmLabel={t("detail.deleteRecipe")}
        variant="danger"
        onConfirm={() => {
          setShowDeleteConfirm(false);
          handleDelete();
        }}
        onCancel={() => setShowDeleteConfirm(false)}
      />
    </div>
  );
}

import { useState, useEffect, useCallback, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ChefHat } from "lucide-react";
import { toast } from "sonner";

import { extractApiError } from "@/lib/errors";
import {
  useRecipe,
  useUpdateRecipe,
  useDeleteRecipe,
  useDuplicateRecipe,
  useUploadRecipeImage,
  useDeleteRecipeImage,
  useRecipeNutrition,
  useRecipeCost,
} from "../hooks/useRecipes";
import RecipeForm from "../components/RecipeForm";
import { RecipeDeleteConfirm } from "../components/RecipeDeleteConfirm";
import {
  RecipeCookButtons,
  RecipeDetailActions,
  type RecipeSheet,
} from "../components/RecipeDetailActions";
import { NUTRITION_COMPLETE_COVERAGE } from "../components/NutritionCard";
import RecipeNutritionSection from "../components/RecipeNutritionSection";
import RecipeCookingHistory from "../components/RecipeCookingHistory";
import RecipeAvailabilityChecker from "../components/RecipeAvailabilityChecker";
import RecipeCostSection from "../components/RecipeCostSection";
import { RecipeCookingFlow } from "../components/RecipeCookingFlow";
import { RecipePrintView } from "../components/RecipePrintView";
import { Badge } from "@/components/ui/Badge";
import { isNotFoundError } from "@/lib/errors";
import { QueryError, StaleRecordNotice } from "@/components/ui/QueryResult";
import { RecordNotFound } from "@/components/ui/RecordNotFound";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useHasPermission } from "@/hooks/useHasPermission";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { RecordFrame, useRecordOnPhone, useRecordVisit } from "@/module-sdk";
import { RecipeHeroCard } from "./RecipeHeroCard";
import type { RecipeUpdate } from "@/modules/recipes/types/core";
import LoadingSpinner from "@/components/LoadingSpinner";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the recipe holds and costs, each folded until asked for. */
function RecipeEstimates(props: {
  recipeId: string;
  activeServings: number;
  onEditRecipe?: () => void;
}) {
  return (
    <>
      <RecipeNutritionSection {...props} />
      <RecipeCostSection {...props} />
    </>
  );
}

export default function RecipeDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useTranslation(["recipes", "common"]);
  const navigate = useNavigate();
  const isPhone = useRecordOnPhone();

  // Non-UUID ids (e.g. /recipes/meal-plans) collide with collection API routes
  // and would render garbage instead of "not found".
  const recipeId = id && UUID_RE.test(id) ? id : undefined;

  const [servings, setServings] = useState<number | null>(null);
  const [showEdit, setShowEdit] = useState(false);
  const [showPicking, setShowPicking] = useState(false);
  const [showCooking, setShowCooking] = useState(false);
  const [justCompleted, setJustCompleted] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [tagInput, setTagInput] = useState("");
  const [sheet, setSheet] = useState<RecipeSheet | null>(null);

  const recipeQuery = useRecipe(recipeId);
  const recipe = recipeQuery.data;
  useRecordVisit("recipes", recipe);

  const activeServings = servings ?? recipe?.servings ?? 1;

  // Both queries wait for the recipe, or they would ask with a guessed
  // "servings=1".
  const nutritionQuery = useRecipeNutrition(
    recipe ? recipeId : undefined,
    activeServings,
  );
  const costQuery = useRecipeCost(
    recipe ? recipeId : undefined,
    activeServings,
  );
  // The cost payload names its own currency; when it does not, the
  // organization's is used, never a hardcoded one.
  const orgCurrency = useOrganizationCurrency();

  const updateMutation = useUpdateRecipe();
  const deleteMutation = useDeleteRecipe();
  const duplicateMutation = useDuplicateRecipe();
  const uploadImageMutation = useUploadRecipeImage();
  const deleteImageMutation = useDeleteRecipeImage();

  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("recipes");
  // Finishing a picking or cooking session takes stock, and that endpoint asks
  // for its own key, not the module's write.
  const canConsume = useHasPermission("recipes:consume");

  const recipeRef = useRef(recipe);
  recipeRef.current = recipe;
  const updateMutationRef = useRef(updateMutation);
  updateMutationRef.current = updateMutation;
  const duplicateMutationRef = useRef(duplicateMutation);
  duplicateMutationRef.current = duplicateMutation;

  // `mutate` here and in `addTag`: their buttons await nothing, so the
  // factory's toast is where a refusal is read.
  const toggleFavorite = useCallback(() => {
    const current = recipeRef.current;
    if (!current || !id) return;
    updateMutationRef.current.mutate({
      id,
      data: { is_favorite: !current.is_favorite },
    });
  }, [id]);

  const handleDuplicate = useCallback(async () => {
    if (!id) return;
    try {
      const copy = await duplicateMutationRef.current.mutateAsync(id);
      toast.success(t("toasts.duplicated"));
      navigate(`/recipes/${copy.id}`);
    } catch (error) {
      toast.error(extractApiError(error, t("errors.save_failed")));
    }
  }, [id, navigate, t]);

  useEffect(() => {
    if (!recipe) return;
    setHeader({
      title: recipe.name,
      subtitle: recipe.description || undefined,
      backTo: "/recipes",
      subtitleOnPhone: true,
      statusBadge: recipe.picking_open && (
        <Badge variant="warning">{t("picking.unfinished")}</Badge>
      ),
      actions: (
        <RecipeDetailActions
          recipe={recipe}
          activeServings={activeServings}
          justCompleted={justCompleted}
          hasInstructions={Boolean(recipe.instructions)}
          sheet={sheet}
          onSheetChange={setSheet}
          onToggleFavorite={toggleFavorite}
          onDuplicate={handleDuplicate}
          onEdit={() => setShowEdit(true)}
          onDelete={() => setShowDeleteConfirm(true)}
          onStartPicking={() => setShowPicking(true)}
          onStartCooking={() => setShowCooking(true)}
          canWrite={canWrite}
          canConsume={canConsume}
        />
      ),
    });
  }, [
    recipe,
    setHeader,
    toggleFavorite,
    t,
    justCompleted,
    handleDuplicate,
    canWrite,
    canConsume,
    activeServings,
    sheet,
  ]);

  const handleUpdate = async (data: RecipeUpdate) => {
    if (!id) return;
    try {
      await updateMutation.mutateAsync({ id, data });
      toast.success(t("toasts.saved"));
      setShowEdit(false);
    } catch (error) {
      toast.error(extractApiError(error, t("errors.save_failed")));
    }
  };

  const handleDelete = async () => {
    if (!id) return;
    try {
      await deleteMutation.mutateAsync(id);
      navigate("/recipes");
    } catch (error) {
      toast.error(extractApiError(error, t("errors.delete_failed")));
    }
  };

  const addTag = (tag: string) => {
    const trimmed = tag.trim().toLowerCase();
    if (!trimmed || !recipe || !id) return;
    if (recipe.tags?.includes(trimmed)) return;
    updateMutation.mutate(
      { id, data: { tags: [...(recipe.tags ?? []), trimmed] } },
      { onSuccess: () => setTagInput("") },
    );
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !id) return;
    try {
      await uploadImageMutation.mutateAsync({ id, file });
      toast.success(t("image.upload_success"));
    } catch (error) {
      // A server sentence such as "File too large" names the fix; the generic
      // one does not.
      toast.error(extractApiError(error, t("errors.image_failed")));
    }
    e.target.value = "";
  };

  const handleDeleteImage = async () => {
    if (!id) return;
    try {
      await deleteImageMutation.mutateAsync(id);
    } catch (error) {
      toast.error(extractApiError(error, t("errors.image_failed")));
    }
  };

  if (recipeQuery.isLoading) {
    return <LoadingSpinner />;
  }

  // A failed request is worth retrying, a recipe that does not exist never is.
  // This branch takes everything except a 404; the not-found branch below
  // answers for that.
  if (recipeQuery.isError && !isNotFoundError(recipeQuery.error) && !recipe) {
    return (
      <QueryError
        error={recipeQuery.error}
        onRetry={() => recipeQuery.refetch()}
      />
    );
  }

  if (!recipe) {
    return (
      <RecordNotFound
        icon={ChefHat}
        title={t("notFound")}
        pageTitle={t("navigation.recipes")}
        backTo="/recipes"
        backLabel={t("backToList")}
      />
    );
  }

  const openEditor = canWrite ? () => setShowEdit(true) : undefined;

  return (
    <>
      {/* The screen's content, hidden when printing. */}
      {/* Sections space themselves, so a conditionally hidden card takes no
          spacing with it. */}
      <div className="flex flex-col gap-4 md:gap-6 max-md:gap-4 pb-28 print:hidden animate-in fade-in duration-300 motion-reduce:animate-none">
        <ReadOnlyNotice module="recipes" />
        <StaleRecordNotice
          error={recipeQuery.error}
          onRetry={() => void recipeQuery.refetch()}
        />
        {/* The recipe's facts on the left, its cookbook page on the right.
            Below lg they stack. */}
        <div className="space-y-4 lg:space-y-0 lg:grid lg:grid-cols-[20rem_minmax(0,1fr)] 2xl:grid-cols-[25rem_minmax(0,1fr)] lg:gap-6 lg:items-start">
          <RecipeHeroCard
            canWrite={canWrite}
            recipe={recipe}
            nutritionCalories={
              nutritionQuery.data &&
              nutritionQuery.data.coverage >= NUTRITION_COMPLETE_COVERAGE
                ? (nutritionQuery.data.per_serving.calories_kcal ?? undefined)
                : undefined
            }
            cost={costQuery.data}
            currency={orgCurrency}
            uploadImageMutation={uploadImageMutation}
            deleteImageMutation={deleteImageMutation}
            onImageUpload={handleImageUpload}
            onDeleteImage={handleDeleteImage}
            onEditRequest={() => setShowEdit(true)}
            tagInput={tagInput}
            onTagInputChange={setTagInput}
            onAddTag={addTag}
            actions={
              // A phone has these in its bar and menu.
              !isPhone && (
                <RecipeCookButtons
                  recipe={recipe}
                  activeServings={activeServings}
                  justCompleted={justCompleted}
                  hasInstructions={Boolean(recipe.instructions)}
                  onStartPicking={() => setShowPicking(true)}
                  onStartCooking={() => setShowCooking(true)}
                  onPlan={() => setSheet("plan")}
                  canWrite={canWrite}
                  canConsume={canConsume}
                />
              )
            }
            t={t}
          />

          <div className="min-w-0 space-y-4">
            <RecipeAvailabilityChecker
              recipeId={id!}
              activeServings={activeServings}
              onServingsChange={setServings}
              instructions={recipe.instructions}
            />
            {isPhone ? (
              <RecordFrame data-testid="recipe-more">
                <RecipeEstimates
                  recipeId={id!}
                  activeServings={activeServings}
                  onEditRecipe={openEditor}
                />
                <RecipeCookingHistory recipeId={id!} />
              </RecordFrame>
            ) : (
              <>
                <RecipeEstimates
                  recipeId={id!}
                  activeServings={activeServings}
                  onEditRecipe={openEditor}
                />
                <RecipeCookingHistory recipeId={id!} />
              </>
            )}
          </div>
        </div>

        {showEdit && recipe && (
          <RecipeForm
            initial={recipe}
            onSubmit={handleUpdate}
            onCancel={() => setShowEdit(false)}
            isLoading={updateMutation.isPending}
          />
        )}

        <RecipeCookingFlow
          recipeId={recipe.id}
          recipeName={recipe.name}
          instructions={recipe.instructions}
          ingredients={recipe.ingredients}
          activeServings={activeServings}
          baseServings={recipe.servings}
          picking={showPicking}
          cooking={showCooking}
          onPickingClose={(completed) => {
            setShowPicking(false);
            if (completed) {
              setJustCompleted(true);
              recipeQuery.refetch();
            }
          }}
          onCookingClose={() => setShowCooking(false)}
        />

        <RecipeDeleteConfirm
          recipeId={showDeleteConfirm ? recipe.id : null}
          name={recipe.name}
          onCancel={() => setShowDeleteConfirm(false)}
          onConfirm={handleDelete}
        />
      </div>

      {/* Must be a sibling of the print:hidden container, not a child. */}
      <RecipePrintView
        recipe={recipe}
        servings={activeServings}
        nutrition={nutritionQuery.data}
        cost={costQuery.data}
        currency={orgCurrency}
      />
    </>
  );
}

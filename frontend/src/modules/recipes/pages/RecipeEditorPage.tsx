import {
  Navigate,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ChefHat } from "lucide-react";
import { toast } from "sonner";

import LoadingSpinner from "@/components/LoadingSpinner";
import { QueryError } from "@/components/ui/QueryResult";
import { RecordNotFound } from "@/components/ui/RecordNotFound";
import { extractApiError, isNotFoundError } from "@/lib/errors";
import { hasHistoryToPop, useCanWrite } from "@/module-sdk";
import { useAuthStore } from "@/store/authStore";
import RecipeForm from "../components/RecipeForm";
import { useCreateRecipeWithPhoto } from "../hooks/useCreateRecipeWithPhoto";
import { useRecipe, useUpdateRecipe } from "../hooks/useRecipes";
import type { RecipeCreate } from "../types/core";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The page a recipe is written on: a new one, or the one the address names. */
export default function RecipeEditorPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useTranslation(["recipes", "common"]);
  const navigate = useNavigate();
  const location = useLocation();
  const canWrite = useCanWrite("recipes");
  const userLoaded = useAuthStore((s) => s.user !== null);
  const recipeQuery = useRecipe(id && UUID_RE.test(id) ? id : undefined);
  const updateMutation = useUpdateRecipe();
  const creation = useCreateRecipeWithPhoto();

  const above = id ? `/recipes/${id}` : "/recipes";
  const leave = () => {
    if (hasHistoryToPop(location)) navigate(-1);
    else navigate(above, { replace: true });
  };

  const save = async (data: RecipeCreate, photo: File | null) => {
    try {
      if (id) {
        await updateMutation.mutateAsync({ id, data });
      } else {
        await creation.mutateAsync(data, photo);
      }
      toast.success(t(id ? "toasts.saved" : "toasts.created"));
      leave();
    } catch (error) {
      toast.error(extractApiError(error, t("errors.save_failed")));
    }
  };

  // Permissions arrive with the session, so a page opened by its address waits
  // for them: a reader would fill the form in and be refused at Save.
  if (!userLoaded || recipeQuery.isLoading) return <LoadingSpinner />;
  if (!canWrite) return <Navigate to={above} replace />;

  const recipe = recipeQuery.data;
  if (id && !recipe) {
    return recipeQuery.isError && !isNotFoundError(recipeQuery.error) ? (
      <QueryError
        error={recipeQuery.error}
        onRetry={() => recipeQuery.refetch()}
      />
    ) : (
      <RecordNotFound
        icon={ChefHat}
        title={t("notFound")}
        pageTitle={t("navigation.recipes")}
        backTo="/recipes"
        backLabel={t("backToList")}
      />
    );
  }

  return (
    <RecipeForm
      key={id ?? "new"}
      initial={recipe}
      onSubmit={save}
      onCancel={leave}
      isLoading={updateMutation.isPending || creation.isPending}
    />
  );
}

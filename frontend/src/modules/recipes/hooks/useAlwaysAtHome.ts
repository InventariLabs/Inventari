import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { extractApiError, apiErrorStatus } from "@/lib/errors";
import {
  useShoppingExclusions,
  useCreateShoppingExclusion,
  useDeleteShoppingExclusion,
} from "./useMealPlans";

/** The key the exclusions are compared by, as the backend folds a name. */
function normalize(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/\s+/)
    .sort()
    .join(" ");
}

/** The "always at home" mark of an ingredient, and the way to change it. */
export function useAlwaysAtHome(name: string, templateId?: string | null) {
  const { t } = useTranslation("recipes");
  const {
    data: exclusions = [],
    isError,
    error,
    refetch,
  } = useShoppingExclusions();
  const createExclusion = useCreateShoppingExclusion();
  const deleteExclusion = useDeleteShoppingExclusion();

  const normalizedName = normalize(name);
  const matching = exclusions.find((e) => e.name_normalized === normalizedName);

  function toggle() {
    if (matching) {
      deleteExclusion.mutate(matching.id, {
        onSuccess: () => toast.success(t("meal_planner.exclusions_removed")),
        onError: (err) =>
          toast.error(extractApiError(err, t("meal_planner.exclusions_error"))),
      });
      return;
    }
    createExclusion.mutate(
      { name, template_id: templateId ?? undefined },
      {
        onSuccess: () => toast.success(t("meal_planner.exclusions_added")),
        onError: (err: unknown) => {
          if (apiErrorStatus(err) === 409) {
            toast.info(t("meal_planner.exclusions_already_exists"));
          } else {
            toast.error(
              extractApiError(err, t("meal_planner.exclusions_error")),
            );
          }
        },
      },
    );
  }

  return {
    isExcluded: !!matching,
    toggle,
    pending: createExclusion.isPending || deleteExclusion.isPending,
    /** For `ExclusionGate`, which stands in when the exclusions did not load. */
    gate: { failed: isError, error, onRetry: () => void refetch() },
  };
}

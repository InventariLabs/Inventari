import PickingView from "./PickingView";
import CookingMode from "./CookingMode";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { useRecipeAvailability } from "../hooks/useRecipes";
import type { RecipeIngredient } from "@/modules/recipes/types/core";

interface RecipeCookingFlowProps {
  recipeId: string;
  recipeName: string;
  instructions?: string | null;
  ingredients?: RecipeIngredient[];
  /** Servings the page is set to, which both screens work on. */
  activeServings: number;
  /** The recipe's own servings, for the picking screen's scale control. */
  baseServings: number;
  picking: boolean;
  cooking: boolean;
  onPickingClose: (completed?: boolean) => void;
  onCookingClose: () => void;
}

/**
 * The two screens one dinner runs through, and the thread between them. The
 * cook continues the session the picking opened, or the meal would be recorded
 * twice: a picked run left unrated and a second entry reading "nothing picked".
 */
export function RecipeCookingFlow({
  recipeId,
  recipeName,
  instructions,
  ingredients,
  activeServings,
  baseServings,
  picking,
  cooking,
  onPickingClose,
  onCookingClose,
}: RecipeCookingFlowProps) {
  const [picked, setPicked] = useState<{
    sessionId?: string;
    substitutes: Record<string, string>;
  }>();
  const { t } = useTranslation("recipes");
  const availability = useRecipeAvailability(recipeId, activeServings);
  const chosen = Object.fromEntries(
    (availability.data?.ingredients ?? []).flatMap((line) =>
      line.substitute ? [[line.ingredient_id, line.substitute.name]] : [],
    ),
  );
  // A finished picking drops the choices, so the run's are noted before it starts.
  const beforePicking = useRef(chosen);
  useEffect(() => {
    if (!picking) beforePicking.current = chosen;
  });
  // Until the read answers, a recipe's own name is not known to be what is cooked with.
  let substitutesNotice;
  if (availability.isError) {
    substitutesNotice = (
      <InlineQueryError
        error={availability.error}
        message={t("substitutes.load_failed")}
        onRetry={() => availability.refetch()}
      />
    );
  } else if (availability.isPending) {
    substitutesNotice = (
      <div
        role="status"
        aria-label={t("common:a11y.loading")}
        className="flex justify-center"
      >
        <Loader2 size={18} className="animate-spin text-on-muted" />
      </div>
    );
  }

  return (
    <>
      {picking && (
        <PickingView
          recipeId={recipeId}
          recipeName={recipeName}
          defaultServings={activeServings}
          baseServings={baseServings}
          ingredients={ingredients}
          onClose={(completed, sessionId) => {
            if (completed) {
              setPicked({ sessionId, substitutes: beforePicking.current });
            }
            onPickingClose(completed);
          }}
        />
      )}

      {cooking && instructions && (
        <CookingMode
          recipeId={recipeId}
          recipeName={recipeName}
          instructions={instructions}
          ingredients={ingredients}
          servings={activeServings}
          substitutes={{ ...picked?.substitutes, ...chosen }}
          substitutesNotice={substitutesNotice}
          pickingSessionId={picked?.sessionId}
          onSessionConsumed={() => setPicked(undefined)}
          onClose={onCookingClose}
        />
      )}
    </>
  );
}

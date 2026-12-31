import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { useCanWrite } from "@/hooks/useCanWrite";
import {
  createProductTemplate,
  searchProductTemplates,
} from "@/lib/api/productTemplateOptions";
import { extractApiError } from "@/lib/errors";
import type {
  IngredientAvailability,
  IngredientSubstitute,
} from "@/modules/recipes/types/core";
import { ProductQuickCreateSearch } from "@/modules/shared/components/ProductQuickCreateSearch";
import { needsBuying, useAddMissing } from "../hooks/useAddMissing";
import { useSubstituteActions } from "../hooks/useRecipes";
import { recipeAmount } from "../utils";

interface LineProps {
  ingredient: IngredientAvailability;
  recipeId: string;
}

/** A product with what there is to know of it, and the one press it offers. */
function ProductCard({
  name,
  note,
  action,
}: {
  name: string;
  note?: string;
  action?: (describedBy: string) => React.ReactNode;
}) {
  const nameId = useId();
  return (
    <li className="flex items-center gap-3 rounded-xl border border-border p-3">
      <div className="min-w-0 flex-1">
        <p id={nameId} className="row-name text-sm text-on">
          {name}
        </p>
        {note && <p className="text-xs text-on-muted">{note}</p>}
      </div>
      {action && <div className="shrink-0">{action(nameId)}</div>}
    </li>
  );
}

function CardList({
  title,
  children,
}: {
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      {title && <h3 className="text-xs font-medium text-on-muted">{title}</h3>}
      <ul className="flex flex-col gap-2">{children}</ul>
    </section>
  );
}

/** The substitute the line is cooked with, and the way back. */
function Chosen({ ingredient, recipeId }: LineProps) {
  const { t } = useTranslation("recipes");
  const canWrite = useCanWrite("recipes");
  const { drop } = useSubstituteActions(recipeId);

  const undo = async () => {
    try {
      await drop.mutateAsync(ingredient.ingredient_id);
    } catch (error) {
      toast.error(extractApiError(error, t("substitutes.failed")));
    }
  };

  return (
    <CardList>
      <ProductCard
        name={ingredient.substitute?.name ?? ""}
        note={t("substitutes.instead_of", { name: ingredient.name })}
        action={
          canWrite
            ? (describedBy) => (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void undo()}
                  isLoading={drop.isPending}
                  aria-describedby={describedBy}
                >
                  {t("common:actions.undo")}
                </Button>
              )
            : undefined
        }
      />
    </CardList>
  );
}

/** Substitutes on a shelf, each with how much of it and where. */
function AtHome({
  ingredient,
  recipeId,
  products,
  onUsed,
}: LineProps & { products: IngredientSubstitute[]; onUsed: () => void }) {
  const { t, i18n } = useTranslation("recipes");
  const canWrite = useCanWrite("recipes");
  const { choose } = useSubstituteActions(recipeId);

  const use = async (templateId: string) => {
    try {
      await choose.mutateAsync({
        ingredientId: ingredient.ingredient_id,
        templateId,
      });
      onUsed();
    } catch (error) {
      toast.error(extractApiError(error, t("substitutes.failed")));
    }
  };

  return (
    <CardList title={t("substitutes.at_home")}>
      {products.map((product, index) => {
        const amount = recipeAmount(
          i18n,
          product.available_quantity ?? 0,
          product.uom_symbol ?? null,
        );
        return (
          <ProductCard
            key={product.template_id}
            name={product.name}
            note={[t("substitutes.you_have", { amount }), product.location]
              .filter(Boolean)
              .join(" · ")}
            action={
              canWrite
                ? (describedBy) => (
                    <Button
                      type="button"
                      variant={index === 0 ? "primary" : "outline"}
                      onClick={() => void use(product.template_id)}
                      disabled={choose.isPending}
                      aria-describedby={describedBy}
                    >
                      {t("substitutes.use")}
                    </Button>
                  )
                : undefined
            }
          />
        );
      })}
    </CardList>
  );
}

/** Substitutes there is none of, to be bought in place of the ingredient. */
function NotAtHome({
  ingredient,
  recipeId,
  activeServings,
  products,
}: LineProps & { activeServings: number; products: IngredientSubstitute[] }) {
  const { t } = useTranslation("recipes");
  const shopping = useAddMissing(recipeId, activeServings);
  // The list buys what the recipe is short of, so a covered line has nothing.
  const offered = shopping.offered && needsBuying(ingredient);

  return (
    <CardList title={t("substitutes.not_at_home")}>
      {products.map((product) => (
        <ProductCard
          key={product.template_id}
          name={product.name}
          action={
            offered
              ? (describedBy) => (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      void shopping.add(
                        ingredient.ingredient_id,
                        product.template_id,
                      )
                    }
                    disabled={shopping.busy}
                    aria-describedby={describedBy}
                  >
                    {t("substitutes.buy")}
                  </Button>
                )
              : undefined
          }
        />
      ))}
    </CardList>
  );
}

/** What was named as standing in for the line, what is at home first. */
export function IngredientSubstitutes({
  ingredient,
  recipeId,
  activeServings,
  onUsed,
}: LineProps & { activeServings: number; onUsed: () => void }) {
  // Once the line is covered there is nothing left to stand in for.
  const others = needsBuying(ingredient)
    ? (ingredient.substitutes ?? []).filter(
        (other) => other.template_id !== ingredient.substitute?.template_id,
      )
    : [];
  const atHome = others.filter((other) => other.at_home);
  const notAtHome = others.filter((other) => !other.at_home);
  return (
    <>
      {ingredient.substitute && (
        <Chosen ingredient={ingredient} recipeId={recipeId} />
      )}
      {atHome.length > 0 && (
        <AtHome
          ingredient={ingredient}
          recipeId={recipeId}
          products={atHome}
          onUsed={onUsed}
        />
      )}
      {notAtHome.length > 0 && (
        <NotAtHome
          ingredient={ingredient}
          recipeId={recipeId}
          activeServings={activeServings}
          products={notAtHome}
        />
      )}
    </>
  );
}

/** Names one more product that can stand in for the line, in every recipe. */
export function NameSubstitute({ ingredient, recipeId }: LineProps) {
  const { t } = useTranslation("recipes");
  const [naming, setNaming] = useState(false);
  const { name } = useSubstituteActions(recipeId);

  const remember = async (templateId: string) => {
    setNaming(false);
    try {
      await name.mutateAsync({
        ingredientId: ingredient.ingredient_id,
        templateId,
      });
      toast.success(t("substitutes.named"));
    } catch (error) {
      toast.error(extractApiError(error, t("substitutes.failed")));
    }
  };

  if (naming) {
    return (
      <ProductQuickCreateSearch
        search={searchProductTemplates}
        createProduct={createProductTemplate}
        onSelect={(product) => void remember(product.product_template_id)}
        placeholder={t("substitutes.search_placeholder")}
        testId="ingredient-substitute-search"
        defaultUomSymbol={ingredient.required_uom}
        focusOnMount
      />
    );
  }
  return (
    <Button
      type="button"
      variant="outline"
      className="w-full"
      leftIcon={<Plus size={16} aria-hidden="true" />}
      onClick={() => setNaming(true)}
      disabled={name.isPending}
    >
      {ingredient.substitutes?.length
        ? t("substitutes.name_another")
        : t("substitutes.name")}
    </Button>
  );
}

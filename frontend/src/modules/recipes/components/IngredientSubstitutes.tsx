import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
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
  action?: React.ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 rounded-xl border border-border p-3">
      <div className="min-w-0 flex-1">
        <p className="row-name text-sm text-on">{name}</p>
        {note && <p className="text-xs text-on-muted">{note}</p>}
      </div>
      {action && (
        <div className="flex shrink-0 items-center gap-2">{action}</div>
      )}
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

/** Forgets a substitute named by mistake, after saying how far that reaches. */
function RemoveSubstitute({
  ingredient,
  recipeId,
  product,
}: LineProps & { product: IngredientSubstitute }) {
  const { t } = useTranslation("recipes");
  const [asking, setAsking] = useState(false);
  const { remove } = useSubstituteActions(recipeId);
  const label = t("substitutes.remove_named", { name: product.name });

  return (
    <>
      <Button
        type="button"
        variant="ghostDanger"
        size="icon"
        onClick={() => setAsking(true)}
        aria-label={label}
        title={label}
      >
        <Trash2 size={16} aria-hidden="true" />
      </Button>
      <ConfirmDialog
        open={asking}
        variant="danger"
        title={t("substitutes.remove_title")}
        message={t("substitutes.remove_message", {
          name: product.name,
          ingredient: ingredient.name,
        })}
        confirmLabel={t("common:actions.remove")}
        errorFallback={t("substitutes.remove_failed")}
        onCancel={() => setAsking(false)}
        onConfirm={async () => {
          await remove.mutateAsync({
            ingredientId: ingredient.ingredient_id,
            templateId: product.template_id,
          });
          setAsking(false);
        }}
      />
    </>
  );
}

/** Between the press a card is for and the one that takes it away. */
function Divider() {
  return <span aria-hidden="true" className="h-5 w-px bg-border" />;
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
          canWrite && (
            <Button
              type="button"
              variant="outline"
              onClick={() => void undo()}
              isLoading={drop.isPending}
            >
              {t("common:actions.undo")}
            </Button>
          )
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
              canWrite && (
                <>
                  <Button
                    type="button"
                    variant={index === 0 ? "primary" : "outline"}
                    onClick={() => void use(product.template_id)}
                    disabled={choose.isPending}
                    aria-label={t("substitutes.use_named", {
                      name: product.name,
                    })}
                  >
                    {t("substitutes.use")}
                  </Button>
                  <Divider />
                  <RemoveSubstitute
                    ingredient={ingredient}
                    recipeId={recipeId}
                    product={product}
                  />
                </>
              )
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
  const canWrite = useCanWrite("recipes");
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
            canWrite && (
              <>
                {offered && (
                  <>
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
                      aria-label={t("substitutes.buy_named", {
                        name: product.name,
                      })}
                    >
                      {t("substitutes.buy")}
                    </Button>
                    <Divider />
                  </>
                )}
                <RemoveSubstitute
                  ingredient={ingredient}
                  recipeId={recipeId}
                  product={product}
                />
              </>
            )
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

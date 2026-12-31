import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { WRITING_LINE } from "@/module-sdk";
import { ProductSearchInput } from "@/modules/maker/components/ProductSearchInput";
import type { ProductOption } from "@/modules/maker/api/products";

interface NewRecipeHeadingProps {
  product: ProductOption | null;
  onPick: (product: ProductOption | null) => void;
  /** What stands in the product field while nothing is picked from its list. */
  typed: string;
  onTyped: (text: string) => void;
  formulaBadge: boolean;
  productError?: string;
  /** A second recipe of a product needs a name of its own. */
  askName: boolean;
  name: string;
  onName: (name: string) => void;
  nameError?: string;
}

/**
 * The top of the card: the product the recipe makes, picked from the list and
 * then standing as the card's title.
 */
export function NewRecipeHeading({
  product,
  onPick,
  typed,
  onTyped,
  formulaBadge,
  productError,
  askName,
  name,
  onName,
  nameError,
}: NewRecipeHeadingProps) {
  const { t } = useTranslation("maker");
  return (
    <div className="space-y-3">
      {product ? (
        <h2>
          <Button
            variant="ghost"
            size="content"
            className="min-h-touch max-w-full px-0 text-left text-lg font-semibold text-on md:min-h-0"
            onClick={() => onPick(null)}
            aria-label={t("newRecipe.changeProduct", { name: product.name })}
            data-testid="maker-new-recipe-change-product"
          >
            <span
              className={`${WRITING_LINE} min-w-0 break-words`}
              data-testid="maker-new-recipe-product"
            >
              {product.name}
            </span>
          </Button>
        </h2>
      ) : (
        <div>
          {/* Above the field, not under it: Save reopens the field's list,
              which covers whatever stands below. */}
          <ProductFieldNote error={productError} typed={typed !== ""} />
          <ProductSearchInput
            label={t("newRecipe.making")}
            onSelect={onPick}
            onQueryChange={onTyped}
            placeholder={t("newRecipe.makingPlaceholder")}
            testId="maker-new-recipe-product-search"
            formulaBadge={formulaBadge}
          />
        </div>
      )}
      {askName && (
        <Input
          label={t("createRecipe.nameLabel")}
          value={name}
          onChange={(e) => onName(e.target.value)}
          error={nameError}
          description={t("newRecipe.secondRecipe", { name: product?.name })}
          data-testid="maker-new-recipe-name"
        />
      )}
    </div>
  );
}

/**
 * What stands above the product field: the refusal after a save or, while a
 * name is being typed, the same instruction as a warning, since typing a name
 * does not pick it.
 */
function ProductFieldNote({
  error,
  typed,
}: {
  error: string | undefined;
  typed: boolean;
}) {
  const { t } = useTranslation("maker");
  if (error) {
    return (
      <p
        className="mb-1 text-xs text-red-600"
        role="alert"
        data-testid="maker-new-recipe-product-error"
      >
        {error}
      </p>
    );
  }
  if (!typed) return null;
  return (
    <p
      className="mb-1 text-xs text-on-warning"
      role="status"
      data-testid="maker-new-recipe-product-unpicked"
    >
      {t("newRecipe.errors.product")}
    </p>
  );
}

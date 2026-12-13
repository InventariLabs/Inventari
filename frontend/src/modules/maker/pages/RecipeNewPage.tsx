import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import axios from "axios";
import { Save } from "lucide-react";
import { toast } from "sonner";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useFormGuard } from "@/module-sdk";
import { useCanManage } from "@/hooks/useCanWrite";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { QueryFailure } from "@/components/ui/QueryResult";
import { extractApiError, extractApiErrorCode } from "@/lib/errors";
import { unitLabel } from "@/lib/i18nHelpers";
import { formatQuantityLocale, typedDecimal } from "@/utils/formatters";
import {
  getUomCategoryName,
  useFlatUoms,
  useUoms,
} from "@/modules/shared/hooks/useUoms";
import { ProductSearchInput } from "@/modules/maker/components/ProductSearchInput";
import {
  NewRecipeIngredients,
  type DraftIngredient,
  type DraftIngredientError,
} from "@/modules/maker/components/NewRecipeIngredients";
import {
  EMPTY_STEP,
  NewRecipeSteps,
  type DraftStep,
} from "@/modules/maker/components/NewRecipeSteps";
import { useCreateMakerRecipe } from "@/modules/maker/hooks/useRecipes";
import { useTemplateIdsWithBom } from "@/modules/maker/hooks/useBom";
import type { ProductOption } from "@/modules/maker/api/products";
import type { RecipeCatalogLocationState } from "@/modules/maker/types/maker";

/** What the reader is told is missing, each under the field it is about. */
interface FormErrors {
  product?: string;
  name?: string;
  loss?: string;
  made?: string;
  ingredients: DraftIngredientError[];
}

/**
 * The refusals of a batch the server cannot weigh: how much it makes is then
 * asked outright, under the field that asks it.
 */
const ASK_WHAT_IT_MAKES = new Set([
  "RECIPE_YIELD_UNKNOWN",
  "RECIPE_LOSS_UNWEIGHED",
  "RECIPE_LOSS_OUTPUT_UNWEIGHED",
]);

const NO_ERRORS: FormErrors = { ingredients: [] };

function positive(text: string): boolean {
  const n = Number(typedDecimal(text));
  return text.trim() !== "" && Number.isFinite(n) && n > 0;
}

/** A typed time as a step stores it: none when left empty. */
function stored(minutes: string): string | null {
  return minutes.trim() === "" ? null : minutes.trim();
}

interface Draft {
  product: ProductOption | null;
  askName: boolean;
  name: string;
  loss: string;
  /** How much a batch makes, when it is asked outright; null when not. */
  made: string | null;
  rows: DraftIngredient[];
}

function validLoss(loss: string): boolean {
  if (loss.trim() === "") return true;
  const n = Number(typedDecimal(loss));
  return n >= 0 && n < 100;
}

/** Why one ingredient row cannot be saved, each sentence under its field. */
function ingredientIssues(
  t: TFunction<"maker">,
  row: DraftIngredient,
): DraftIngredientError {
  return {
    qty: positive(row.qty) ? undefined : t("newRecipe.errors.qty"),
    unit: row.uomId ? undefined : t("newRecipe.errors.unit"),
  };
}

/** Every field the draft cannot be saved with, each with its sentence. */
function validateDraft(t: TFunction<"maker">, draft: Draft): FormErrors {
  return {
    product: draft.product ? undefined : t("newRecipe.errors.product"),
    name:
      draft.askName && !draft.name.trim()
        ? t("newRecipe.errors.name")
        : undefined,
    loss: validLoss(draft.loss) ? undefined : t("expectedLoss.invalid"),
    made:
      draft.made === null || positive(draft.made)
        ? undefined
        : t("newRecipe.errors.made"),
    ingredients: draft.rows.map((row) => ingredientIssues(t, row)),
  };
}

/** What a typed loss means for one unit going in, or what the field is for. */
function lossDescription(
  t: TFunction<"maker">,
  loss: string,
  unitSymbol: string,
): string {
  const out = 1 - Number(typedDecimal(loss)) / 100;
  if (loss.trim() === "" || !unitSymbol || !(out > 0 && out <= 1)) {
    return t("newRecipe.lossHint");
  }
  return t("newRecipe.lossOut", {
    unit: unitLabel(t, unitSymbol),
    out: formatQuantityLocale(out, 3),
  });
}

function hasErrors(found: FormErrors): boolean {
  return Boolean(
    found.product ||
    found.name ||
    found.loss ||
    found.made ||
    found.ingredients.some((row) => row.qty || row.unit),
  );
}

interface YieldCardProps {
  asksLoss: boolean;
  loss: string;
  onLoss: (value: string) => void;
  made: string;
  onMade: (value: string) => void;
  errors: FormErrors;
  unitSymbol: string;
}

/**
 * How much a batch makes, last on the page: the loss a weighed batch is
 * expected to have, optional; or how much a batch makes, asked outright.
 */
function YieldCard({
  asksLoss,
  loss,
  onLoss,
  made,
  onMade,
  errors,
  unitSymbol,
}: YieldCardProps) {
  const { t } = useTranslation("maker");
  return (
    <Card className="p-4 space-y-3">
      <h3 className="text-sm font-semibold text-on">
        {t("newRecipe.yieldTitle")}{" "}
        {asksLoss && (
          <span className="text-xs font-normal text-on-muted">
            {t("newRecipe.optional")}
          </span>
        )}
      </h3>
      {asksLoss ? (
        <Input
          inputMode="decimal"
          label={t("processingLoss.label")}
          value={loss}
          onChange={(e) => onLoss(e.target.value)}
          error={errors.loss}
          suffix="%"
          description={lossDescription(t, loss, unitSymbol)}
          wrapperClassName="max-w-xs"
          data-testid="maker-new-recipe-loss"
        />
      ) : (
        <Input
          inputMode="decimal"
          label={t("newRecipe.piecesLabel")}
          value={made}
          onChange={(e) => onMade(e.target.value)}
          error={errors.made}
          suffix={unitLabel(t, unitSymbol)}
          description={t("newRecipe.piecesHint")}
          wrapperClassName="max-w-xs"
          data-testid="maker-new-recipe-pieces"
        />
      )}
    </Card>
  );
}

/**
 * What the product field says above itself: the refusal after a save, or,
 * while a name is being typed, the same instruction as a warning, since typing
 * a name has not picked it yet.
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

/**
 * A new recipe, written the way a cook writes one: what it makes, what goes
 * in, how it is done, and — only at the end, and only if known — how much it
 * loses. Nothing is saved until the reader saves the whole recipe, and the
 * save button is never off: a field that is missing says so under itself.
 *
 * A weighed product is asked its expected loss, from which the yield follows
 * once the ingredients are known; left empty, a batch makes what goes in.
 * A counted product is asked how many pieces a batch makes, and so is a
 * weighed one whose batch the server cannot weigh: nothing stands in for a
 * quantity nobody gave.
 */
export default function RecipeNewPage() {
  const { t } = useTranslation("maker");
  const navigate = useNavigate();
  const location = useLocation();
  const { setHeader } = useModulePageHeader();
  const canManage = useCanManage("maker");
  const createMutation = useCreateMakerRecipe();
  const flatUoms = useFlatUoms();
  const uoms = flatUoms.data ?? [];
  const { data: categories } = useUoms();
  const recipeProducts = useTemplateIdsWithBom(true);
  const withRecipe = recipeProducts.data ?? [];

  const [product, setProduct] = useState<ProductOption | null>(
    () =>
      (location.state as RecipeCatalogLocationState | null)?.createRecipeFor ??
      null,
  );
  const [name, setName] = useState("");
  // What stands in the product field while nothing is picked from its list.
  const [typedProduct, setTypedProduct] = useState("");
  const [nameTaken, setNameTaken] = useState(false);
  const [rows, setRows] = useState<DraftIngredient[]>([]);
  const [steps, setSteps] = useState<DraftStep[]>([EMPTY_STEP]);
  const [loss, setLoss] = useState("");
  const [made, setMade] = useState("");
  // A weighed batch the server could not weigh: how much it makes is asked.
  const [madeAsked, setMadeAsked] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const [saveError, setSaveError] = useState<string | null>(null);
  const productField = useRef<HTMLDivElement>(null);
  // A save's row messages follow the rows as typed: choosing a unit takes
  // "Pick a unit." away at once, not at the next save.
  const ingredientErrors =
    errors.ingredients.length > 0
      ? rows.map((row) => ingredientIssues(t, row))
      : [];

  useEffect(() => {
    setHeader({
      title: t("newRecipe.title"),
      subtitle: t("newRecipe.subtitle"),
      backTo: "/maker",
    });
  }, [t, setHeader]);

  const dirty =
    product !== null ||
    rows.length > 0 ||
    steps.some((step) => step.text.trim() !== "");
  useFormGuard(dirty && !createMutation.isSuccess, t("newRecipe.title"));

  // A second recipe for the same product needs a name of its own: two
  // recipes of one product cannot share one.
  const askName =
    product !== null &&
    (nameTaken || withRecipe.includes(product.product_template_id));
  const unitSymbol =
    uoms.find((uom) => uom.id === product?.uom_id)?.symbol ?? "";
  const weighed = getUomCategoryName(categories, product?.uom_id) === "Weight";
  const asksLoss = (weighed || !product) && !madeAsked;

  function pick(next: ProductOption | null) {
    setProduct(next);
    setName(next?.name ?? "");
    setTypedProduct("");
    setNameTaken(false);
    setMadeAsked(false);
    setErrors((prev) => ({ ...prev, product: undefined, name: undefined }));
  }

  function save() {
    const found = validateDraft(t, {
      product,
      askName,
      name,
      loss: asksLoss ? loss : "",
      made: asksLoss ? null : made,
      rows,
    });
    setErrors(found);
    setSaveError(null);
    // A typed name is not a product until its row in the list is picked; back
    // in the field, the list comes back with that row in it. The field and the
    // message above it are brought into view first: a phone's Save stands far
    // below them, and the focus must not depend on the browser's own scroll.
    if (!product) {
      productField.current?.scrollIntoView({ block: "center" });
      productField.current
        ?.querySelector("input")
        ?.focus({ preventScroll: true });
    }
    if (hasErrors(found) || !product) return;
    createMutation.mutate(
      {
        output_template_id: product.product_template_id,
        name: (askName ? name : product.name).trim(),
        process_steps: steps
          .filter((step) => step.text.trim() !== "")
          .map((step) => ({
            text: step.text.trim(),
            minutes: stored(step.minutes),
            wait_minutes: stored(step.wait),
          })),
        expected_loss_pct:
          asksLoss && loss.trim() !== "" ? typedDecimal(loss) : undefined,
        batch_yield_qty: asksLoss ? undefined : typedDecimal(made),
        lines: rows.map((row) => ({
          child_template_id: row.product.product_template_id,
          qty_per_batch: typedDecimal(row.qty),
          unit: uoms.find((uom) => uom.id === row.uomId)?.symbol ?? "",
          uom_id: row.uomId,
        })),
      },
      {
        onSuccess: (recipe) => {
          toast.success(t("createRecipe.success"));
          navigate(`/maker/recipes/${recipe.id}`);
        },
        onError: (err) => {
          if (axios.isAxiosError(err) && err.response?.status === 409) {
            setNameTaken(true);
            setErrors((prev) => ({
              ...prev,
              name: t("newRecipe.errors.nameTaken"),
            }));
            return;
          }
          const message = extractApiError(err, t("createRecipe.errors.create"));
          if (ASK_WHAT_IT_MAKES.has(extractApiErrorCode(err) ?? "")) {
            setMadeAsked(true);
            setErrors((prev) => ({ ...prev, made: message }));
            return;
          }
          setSaveError(message);
        },
      },
    );
  }

  // Writing a recipe is maker:manage work; anyone else would fill the page
  // in for a save that is refused.
  if (!canManage) return <Navigate to="/maker" replace />;

  return (
    <div className="space-y-6 max-w-3xl">
      {(flatUoms.isError || recipeProducts.isError) && (
        <QueryFailure
          error={flatUoms.error ?? recipeProducts.error}
          onRetry={() => {
            void flatUoms.refetch();
            void recipeProducts.refetch();
          }}
        />
      )}
      <Card className="p-4 space-y-3">
        <h3 className="text-sm font-semibold text-on">
          {t("newRecipe.making")}
        </h3>
        {product ? (
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p
                className="truncate font-medium text-on"
                data-testid="maker-new-recipe-product"
              >
                {product.name}
              </p>
              {unitSymbol && (
                <p className="text-xs text-on-muted">
                  {t("newRecipe.countedIn", {
                    unit: unitLabel(t, unitSymbol),
                  })}
                </p>
              )}
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => pick(null)}
              data-testid="maker-new-recipe-change-product"
            >
              {t("create.change")}
            </Button>
          </div>
        ) : (
          <div ref={productField}>
            {/* Above the field, not under it: Save brings the field's list
              back, and the list opens below the field, over whatever stands
              there. */}
            <ProductFieldNote
              error={errors.product}
              typed={typedProduct !== ""}
            />
            <ProductSearchInput
              onSelect={pick}
              onQueryChange={setTypedProduct}
              placeholder={t("newRecipe.makingPlaceholder")}
              testId="maker-new-recipe-product-search"
              formulaBadge
            />
          </div>
        )}
        {askName && (
          <Input
            label={t("createRecipe.nameLabel")}
            value={name}
            onChange={(e) => setName(e.target.value)}
            error={errors.name}
            description={t("newRecipe.secondRecipe", { name: product?.name })}
            data-testid="maker-new-recipe-name"
          />
        )}
      </Card>

      <Card className="p-4 space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-on">
            {t("composition.ingredientsTitle")}
          </h3>
          <p className="text-xs text-on-muted">
            {t("newRecipe.ingredientsHint")}
          </p>
        </div>
        <NewRecipeIngredients
          rows={rows}
          onChange={setRows}
          errors={ingredientErrors}
          outputTemplateId={product?.product_template_id ?? null}
        />
      </Card>

      <Card className="p-4 space-y-3">
        <h3 className="text-sm font-semibold text-on">
          {t("newRecipe.method")}
        </h3>
        <NewRecipeSteps steps={steps} onChange={setSteps} />
      </Card>

      <YieldCard
        asksLoss={asksLoss}
        loss={loss}
        onLoss={setLoss}
        made={made}
        onMade={setMade}
        errors={errors}
        unitSymbol={unitSymbol}
      />

      {saveError && (
        <p
          role="alert"
          className="text-sm font-medium text-red-600"
          data-testid="maker-new-recipe-error"
        >
          {saveError}
        </p>
      )}

      <div className="flex items-center justify-end gap-3">
        <Button variant="ghost" onClick={() => navigate("/maker")}>
          {t("create.cancel")}
        </Button>
        <Button
          onClick={save}
          isLoading={createMutation.isPending}
          leftIcon={<Save size={16} />}
          data-testid="maker-new-recipe-save"
        >
          {t("newRecipe.save")}
        </Button>
      </div>
    </div>
  );
}

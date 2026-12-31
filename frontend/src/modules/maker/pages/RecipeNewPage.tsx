import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Save } from "lucide-react";
import { toast } from "sonner";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import {
  AccessRefused,
  ConfirmDialog,
  hasHistoryToPop,
  PageActions,
  PHONE_QUERY,
  useFormGuard,
  useHasPermission,
  useMediaQuery,
  useNavLeaveGuard,
} from "@/module-sdk";
import { useCanManage, useCanWrite } from "@/hooks/useCanWrite";
import { queryKeys } from "@/hooks/queries/keys";
import { Card } from "@/components/ui/Card";
import { QueryFailure } from "@/components/ui/QueryResult";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import {
  extractApiError,
  extractApiErrorCode,
  apiErrorStatus,
} from "@/lib/errors";
import { typedDecimal } from "@/utils/formatters";
import {
  getUomCategoryName,
  useFlatUoms,
  useUoms,
} from "@/modules/shared/hooks/useUoms";
import { NewRecipeHeading } from "@/modules/maker/components/NewRecipeHeading";
import {
  NewRecipeIngredients,
  type IngredientDraft,
} from "@/modules/maker/components/NewRecipeIngredients";
import { NewRecipeMore } from "@/modules/maker/components/NewRecipeMore";
import {
  EMPTY_STEP,
  NewRecipeSteps,
  type DraftStep,
} from "@/modules/maker/components/NewRecipeSteps";
import { NewRecipeYield } from "@/modules/maker/components/NewRecipeYield";
import { useCreateMakerRecipe } from "@/modules/maker/hooks/useRecipes";
import { useTemplateIdsWithBom } from "@/modules/maker/hooks/useBom";
import {
  EMPTY_MORE,
  moreChanged,
  useNewRecipeMore,
  validDays,
  validPrice,
  type MoreDraft,
} from "@/modules/maker/hooks/useNewRecipeMore";
import {
  makerProductsApi,
  type ProductOption,
} from "@/modules/maker/api/products";
import {
  batchGrams,
  isStaged,
  lineRefusal,
  type DraftIngredient,
} from "@/modules/maker/lib/draftIngredient";
import type { RecipeCatalogLocationState } from "@/modules/maker/types/maker";
import type { Uom } from "@/types";

/** What the last save refused, each sentence kept until its field is fixed. */
interface FormErrors {
  product?: string;
  name?: string;
  loss?: string;
  made?: string;
  price?: string;
  days?: string;
  /** A line still standing in an ingredient field. */
  pending?: string;
}

/**
 * The refusals of a batch the server cannot weigh: how much it makes is then
 * asked outright, and the refusal shows under that field.
 */
const ASK_WHAT_IT_MAKES = new Set([
  "RECIPE_YIELD_UNKNOWN",
  "RECIPE_LOSS_UNWEIGHED",
  "RECIPE_LOSS_OUTPUT_UNWEIGHED",
]);

const NO_ERRORS: FormErrors = {};

const NO_INGREDIENTS: IngredientDraft = { rows: [], line: "", edit: null };

function positive(text: string): boolean {
  const n = Number(typedDecimal(text));
  return text.trim() !== "" && Number.isFinite(n) && n > 0;
}

/** A typed time as a step stores it: none when left empty. */
function stored(minutes: string): string | null {
  return minutes.trim() === "" ? null : minutes.trim();
}

/** A line typed or changed that Enter has not written yet. */
function unwritten({ line, edit }: IngredientDraft): boolean {
  return line.trim() !== "" || (!!edit && edit.text !== edit.original);
}

interface Draft {
  product: ProductOption | null;
  askName: boolean;
  name: string;
  loss: string;
  /** How much a batch makes, when it is asked outright; null when not. */
  made: string | null;
  more: MoreDraft;
  canEditDays: boolean;
  ingredients: IngredientDraft;
}

function validLoss(loss: string): boolean {
  if (loss.trim() === "") return true;
  const n = Number(typedDecimal(loss));
  return n >= 0 && n < 100;
}

/** Every field the draft cannot be saved with, each with its sentence. */
function validateDraft(t: TFunction<"maker">, draft: Draft): FormErrors {
  const when = (broken: boolean, sentence: string) =>
    broken ? sentence : undefined;
  return {
    product: when(!draft.product, t("newRecipe.errors.product")),
    name: when(draft.askName && !draft.name.trim(), t("newRecipe.errors.name")),
    loss: when(!validLoss(draft.loss), t("expectedLoss.invalid")),
    made: when(
      draft.made !== null && !positive(draft.made),
      t("newRecipe.errors.made"),
    ),
    price: when(!validPrice(draft.more.price), t("newRecipe.errors.price")),
    days: when(
      draft.canEditDays && !validDays(draft.more.days),
      t("newRecipe.errors.days"),
    ),
    pending: when(
      unwritten(draft.ingredients),
      t("newRecipe.errors.pendingLine"),
    ),
  };
}

/** Whether a row may not be saved; it says why under itself. */
function refusedRows(
  t: TFunction<"maker">,
  uoms: Uom[],
  rows: DraftIngredient[],
  output: ProductOption | null,
): boolean {
  return rows.some((row) => {
    const others = rows.filter((other) => other !== row);
    return !!lineRefusal({ t, uoms, others, output }, row.product, row.uomId);
  });
}

interface ShownErrorsInput {
  errors: FormErrors;
  askName: boolean;
  name: string;
  /**
   * What the name field held when a name was refused as taken; null when it
   * refused none.
   */
  refusedName: string | null;
  asksLoss: boolean;
  loss: string;
  made: string;
  more: MoreDraft;
  ingredients: IngredientDraft;
}

/** The messages of the last save that still apply to the draft as typed. */
function shownErrors(draft: ShownErrorsInput): FormErrors {
  const { errors, more } = draft;
  const nameStands =
    draft.refusedName !== null
      ? draft.name.trim() === draft.refusedName
      : draft.askName && !draft.name.trim();
  const still = (sentence: string | undefined, stands: boolean) =>
    stands ? sentence : undefined;
  return {
    product: errors.product,
    name: still(errors.name, nameStands),
    loss: still(errors.loss, draft.asksLoss && !validLoss(draft.loss)),
    made: still(errors.made, !positive(draft.made)),
    price: still(errors.price, !validPrice(more.price)),
    days: still(errors.days, !validDays(more.days)),
    pending: still(errors.pending, unwritten(draft.ingredients)),
  };
}

/** Saving a new recipe asks for the module's write and its manage right. */
function useCanSaveRecipe(): boolean {
  const canWrite = useCanWrite("maker");
  const canManage = useCanManage("maker");
  return canWrite && canManage;
}

/**
 * The page is only a form: whoever lacks the manage right is told so and
 * offered the recipes to read; a manager without the write right is told that.
 */
function CannotSaveRecipe() {
  const { t } = useTranslation("maker");
  const canManage = useCanManage("maker");
  if (canManage) return <AccessRefused permission="maker:write" />;
  return (
    <ReadOnlyNotice
      module="maker"
      right="manage"
      instead={{ to: "/maker", label: t("navigation.catalog") }}
    />
  );
}

/**
 * The ways out of the form. A role that may not read recipes would be refused
 * on all their screens, so it returns to the one it came from.
 */
function useWayOut(canRead: boolean) {
  const navigate = useNavigate();
  const location = useLocation();
  return {
    backTo: canRead ? "/maker" : "/",
    leaveFor: (recipes: string) => {
      if (canRead) navigate(recipes);
      else if (hasHistoryToPop(location)) navigate(-1);
      else navigate("/", { replace: true });
    },
  };
}

/**
 * Creates the products the lines name that nobody had yet, one at a time, and
 * tells the draft of each, so a second try does not create it again.
 */
function useCreateStaged() {
  const queryClient = useQueryClient();
  return async (
    rows: DraftIngredient[],
    created: (rows: DraftIngredient[]) => void,
  ): Promise<DraftIngredient[]> => {
    const done = [...rows];
    for (const [index, row] of done.entries()) {
      if (!isStaged(row.product)) continue;
      const product = await makerProductsApi.create(
        row.product.name,
        row.product.uom_id as string,
      );
      done[index] = { ...row, product };
      created([...done]);
      void queryClient.invalidateQueries({
        queryKey: queryKeys.productTemplates.count,
      });
    }
    return done;
  };
}

interface LoadFailureProps {
  unitsFailed: boolean;
  recipeProductsFailed: boolean;
  error: unknown;
  onRetry: () => void;
}

/** What the page could not load, with one retry for both. */
function LoadFailure({
  unitsFailed,
  recipeProductsFailed,
  error,
  onRetry,
}: LoadFailureProps) {
  const { t } = useTranslation("maker");
  if (!unitsFailed && !recipeProductsFailed) return null;
  return (
    <QueryFailure
      error={error}
      message={
        unitsFailed
          ? t("newRecipe.unitsLoadFailed")
          : t("newRecipe.recipeProductsLoadFailed")
      }
      onRetry={onRetry}
    />
  );
}

/** Cancel and Save, in the header or, on a phone, in the bar at the bottom. */
function useRecipeHeader(
  backTo: string,
  saving: boolean,
  shown: boolean,
  onCancel: () => void,
  onSave: () => void,
) {
  const { t } = useTranslation(["maker", "common"]);
  const { setHeader } = useModulePageHeader();
  const phone = useMediaQuery(PHONE_QUERY);
  // The header is set once; the presses reach the draft as it is now.
  const press = useRef({ onCancel, onSave });
  press.current = { onCancel, onSave };

  useEffect(() => {
    setHeader({
      title: t("newRecipe.title"),
      backTo,
      actions: shown ? (
        <PageActions
          actions={[
            {
              id: "cancel",
              label: t("create.cancel"),
              role: "second",
              variant: "ghost",
              onSelect: () => press.current.onCancel(),
              testId: "maker-new-recipe-cancel",
            },
            {
              id: "save",
              label: phone ? t("common:actions.save") : t("newRecipe.save"),
              role: "next",
              variant: "primary",
              icon: <Save size={16} />,
              isLoading: saving,
              onSelect: () => press.current.onSave(),
              testId: "maker-new-recipe-save",
            },
          ]}
        />
      ) : undefined,
    });
  }, [t, setHeader, backTo, saving, shown, phone]);
}

/**
 * A new recipe written like a card: what it makes on top, what goes in beside
 * how it is done, and last how much it loses. Nothing is saved before the whole
 * recipe is. The save button is never disabled: a missing field says so under
 * itself.
 *
 * A weighed product is asked its expected loss, from which the yield follows;
 * left empty, a batch makes what goes in. A counted product is asked how many
 * pieces a batch makes, and so is a weighed one the server cannot weigh: no
 * quantity is made up.
 */
export default function RecipeNewPage() {
  const { t } = useTranslation("maker");
  const location = useLocation();
  const canSave = useCanSaveRecipe();
  // A role may write recipes without reading them. The list of products that
  // have one is then not asked for, and the server's refusal of a taken name
  // asks for another.
  const canRead = useHasPermission("maker:read");
  const { backTo, leaveFor } = useWayOut(canRead);
  const phone = useMediaQuery(PHONE_QUERY);
  const createMutation = useCreateMakerRecipe();
  const createStaged = useCreateStaged();
  const flatUoms = useFlatUoms();
  const uoms = flatUoms.data ?? [];
  const { data: categories } = useUoms();
  const recipeProducts = useTemplateIdsWithBom(canRead);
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
  const [ingredients, setIngredients] = useState(NO_INGREDIENTS);
  const [steps, setSteps] = useState<DraftStep[]>([EMPTY_STEP]);
  const [loss, setLoss] = useState("");
  const [made, setMade] = useState("");
  // A weighed batch the server could not weigh: how much it makes is asked.
  const [madeAsked, setMadeAsked] = useState(false);
  const [more, setMore] = useState<MoreDraft>(EMPTY_MORE);
  const [moreOpen, setMoreOpen] = useState(false);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  // What the name field held when the server refused a name as taken; null
  // when it refused none.
  const [refusedName, setRefusedName] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Sent under the product's name: the list of products with a recipe then
  // holds this one because of this very save.
  const [sentUnnamed, setSentUnnamed] = useState(false);
  // A second press before the page redraws must not send a second recipe.
  const sending = useRef(false);
  const productField = useRef<HTMLDivElement>(null);
  const productMore = useNewRecipeMore(
    product?.product_template_id ?? null,
    more,
    moreOpen,
  );

  const dirty =
    product !== null ||
    ingredients.rows.length > 0 ||
    unwritten(ingredients) ||
    steps.some((step) => step.text.trim() !== "") ||
    moreChanged(more);
  useFormGuard(dirty && !createMutation.isSuccess, t("newRecipe.title"));
  const { guardNavigate, confirmDialogProps } = useNavLeaveGuard();
  useRecipeHeader(
    backTo,
    saving,
    canSave,
    () => guardNavigate(() => leaveFor("/maker")),
    () => void save(),
  );

  // Two recipes of one product cannot share a name.
  const askName =
    product !== null &&
    (nameTaken ||
      (!sentUnnamed && withRecipe.includes(product.product_template_id)));
  const unitSymbol =
    uoms.find((uom) => uom.id === product?.uom_id)?.symbol ?? "";
  const weighed = getUomCategoryName(categories, product?.uom_id) === "Weight";
  const asksLoss = (weighed || !product) && !madeAsked;

  // A save's messages follow the fields as typed: each goes once its value can
  // be saved.
  const visibleErrors = shownErrors({
    errors,
    askName,
    name,
    refusedName,
    asksLoss,
    loss,
    made,
    more,
    ingredients,
  });

  function pick(next: ProductOption | null) {
    setProduct(next);
    setName(next?.name ?? "");
    setTypedProduct("");
    setNameTaken(false);
    setRefusedName(null);
    setMadeAsked(false);
    // These two belong to the product that was picked before.
    setMore((prev) => ({ ...prev, days: null, allergens: null }));
    setErrors((prev) => ({ ...prev, product: undefined, name: undefined }));
  }

  function refused(err: unknown) {
    if (apiErrorStatus(err) === 409) {
      setNameTaken(true);
      setRefusedName(name.trim());
      setErrors((prev) => ({ ...prev, name: t("newRecipe.errors.nameTaken") }));
      return;
    }
    const message = extractApiError(err, t("createRecipe.errors.create"));
    if (ASK_WHAT_IT_MAKES.has(extractApiErrorCode(err) ?? "")) {
      setMadeAsked(true);
      setErrors((prev) => ({ ...prev, made: message }));
      return;
    }
    setSaveError(message);
  }

  /** The recipe stands; what of its product did not save is said, and where. */
  async function saved(recipeId: string) {
    const failed = await productMore.save();
    if (failed.length === 0) toast.success(t("createRecipe.success"));
    const sentences = {
      days: t("newRecipe.notSaved.days"),
      allergens: t("newRecipe.notSaved.allergens"),
    };
    for (const part of failed) toast.error(sentences[part]);
    leaveFor(`/maker/recipes/${recipeId}`);
  }

  /** The draft's refusals, shown; whether it may be sent. */
  function check(): boolean {
    const found = validateDraft(t, {
      product,
      askName,
      name,
      loss: asksLoss ? loss : "",
      made: asksLoss ? null : made,
      more,
      canEditDays: productMore.canEditDays,
      ingredients,
    });
    setErrors(found);
    setSaveError(null);
    // This save's refusals replace the last save's, the taken name included: a
    // cleared name is then asked for, not called taken.
    setRefusedName(null);
    if (found.price || found.days) setMoreOpen(true);
    // A typed name is not a product until its row is picked; focusing the field
    // brings the list back with that row in it. Both are scrolled into view
    // first: a phone's Save stands far below, and focus must not depend on the
    // browser's own scroll.
    if (!product) {
      productField.current?.scrollIntoView({ block: "center" });
      productField.current
        ?.querySelector("input")
        ?.focus({ preventScroll: true });
    }
    return (
      !Object.values(found).some(Boolean) &&
      !refusedRows(t, uoms, ingredients.rows, product)
    );
  }

  async function save() {
    if (sending.current || !check() || !product) return;
    sending.current = true;
    setSaving(true);
    setSentUnnamed(!askName);
    const stop = () => {
      sending.current = false;
      setSaving(false);
      setSentUnnamed(false);
    };
    let rows: DraftIngredient[];
    try {
      rows = await createStaged(ingredients.rows, (created) =>
        setIngredients((prev) => ({ ...prev, rows: created })),
      );
    } catch (err) {
      setSaveError(extractApiError(err, t("createRecipe.errors.create")));
      stop();
      return;
    }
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
        reference_price:
          more.price.trim() !== "" ? typedDecimal(more.price) : undefined,
        expected_loss_pct:
          asksLoss && loss.trim() !== "" ? typedDecimal(loss) : undefined,
        batch_yield_qty: asksLoss ? undefined : typedDecimal(made),
        lines: rows.map((row) => ({
          child_template_id: row.product.product_template_id,
          qty_per_batch: row.qty,
          unit: uoms.find((uom) => uom.id === row.uomId)?.symbol ?? "",
          uom_id: row.uomId,
        })),
      },
      {
        onSuccess: (recipe) => void saved(recipe.id),
        onError: (err) => {
          refused(err);
          stop();
        },
      },
    );
  }

  if (!canSave) return <CannotSaveRecipe />;

  const moreSection = (
    <NewRecipeMore
      open={moreOpen}
      onOpenChange={setMoreOpen}
      draft={more}
      onChange={(patch) => setMore((prev) => ({ ...prev, ...patch }))}
      product={productMore}
      picked={product !== null}
      unitSymbol={unitSymbol}
      errors={visibleErrors}
    />
  );

  return (
    <div className="space-y-4">
      <LoadFailure
        unitsFailed={flatUoms.isError}
        recipeProductsFailed={recipeProducts.isError}
        error={flatUoms.error ?? recipeProducts.error}
        onRetry={() => {
          void flatUoms.refetch();
          void recipeProducts.refetch();
        }}
      />
      <Card className="p-0">
        <div ref={productField} className="border-b border-border p-4 md:p-6">
          <NewRecipeHeading
            product={product}
            onPick={pick}
            typed={typedProduct}
            onTyped={setTypedProduct}
            formulaBadge={canRead}
            productError={visibleErrors.product}
            askName={askName}
            name={name}
            onName={setName}
            nameError={visibleErrors.name}
          />
        </div>
        <div className="lg:grid lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <section className="space-y-3 border-b border-border p-4 md:p-6 lg:border-b-0 lg:bg-surface-raised/40">
            <h2 className="text-base font-semibold text-on">
              {t("newRecipe.ingredients")}
            </h2>
            <NewRecipeIngredients
              draft={ingredients}
              onChange={(patch) =>
                setIngredients((prev) => ({ ...prev, ...patch }))
              }
              uoms={uoms}
              output={product}
              error={visibleErrors.pending}
            />
          </section>
          <section className="space-y-3 p-4 md:p-6">
            <h2 className="text-base font-semibold text-on">
              {t("newRecipe.method")}
            </h2>
            <NewRecipeSteps steps={steps} onChange={setSteps} />
          </section>
        </div>
        <div className="border-t border-border p-4 md:p-6">
          <NewRecipeYield
            asksLoss={asksLoss}
            loss={loss}
            onLoss={setLoss}
            made={made}
            onMade={setMade}
            error={asksLoss ? visibleErrors.loss : visibleErrors.made}
            unitSymbol={unitSymbol}
            batch={batchGrams(ingredients.rows, uoms)}
          />
        </div>
        {!phone && (
          <div className="border-t border-border px-4 md:px-6">
            {moreSection}
          </div>
        )}
      </Card>
      {phone && <div className="px-4">{moreSection}</div>}

      {saveError && (
        <p
          role="alert"
          className="text-sm font-medium text-red-600"
          data-testid="maker-new-recipe-error"
        >
          {saveError}
        </p>
      )}
      <ConfirmDialog {...confirmDialogProps} />
    </div>
  );
}

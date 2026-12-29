import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useTranslation } from "react-i18next";

import { resolveLang } from "@/i18n/languages";
import { useFormGuard } from "@/hooks/useFormGuard";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Checkbox } from "@/components/ui/Checkbox";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { FIELD_LABEL_CLASS } from "@/components/ui/fieldLabel";
import LoadingSpinner from "@/components/LoadingSpinner";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";
import { useDebouncedIngredientLookup } from "@/modules/recipes/hooks/useIngredientDefaults";
import {
  useUploadRecipeImage,
  useDeleteRecipeImage,
} from "@/modules/recipes/hooks/useRecipes";
import { useIngredientRows } from "@/modules/recipes/hooks/useIngredientRows";
import { recipesApi } from "@/modules/recipes/api/recipes";
import type {
  Recipe,
  RecipeCreate,
  RecipeIngredient,
} from "@/modules/recipes/types/core";
import { MarkdownEditor } from "@/modules/shared/components/MarkdownEditor";
import type { IngredientDefaultLookupResponse } from "@/modules/recipes/types/nutrition-defaults";
import RecipeIngredientsSection, {
  type IngredientDraft,
} from "./RecipeIngredientsSection";
import { useAsksBeforeClosing } from "@/module-sdk";

interface Props {
  initial?: Partial<Recipe>;
  /** In create mode the picked photo is handed over and uploaded after the
   * recipe exists, because the image endpoint needs the id. */
  onSubmit: (data: RecipeCreate, imageFile?: File | null) => void;
  onCancel: () => void;
  isLoading?: boolean;
  /**
   * The record to edit is still on its way. The sheet stands at once with a
   * spinner and the form takes its place inside it when `initial` lands; a
   * second sheet would replay the entrance.
   */
  loading?: boolean;
}

/** The recipe's instructions: the shared Markdown editor, in the recipe's words. */
function RecipeInstructionsEditor(props: {
  value: string;
  onChange: (value: string) => void;
  /** The recipe has ingredient groups, which a heading can be named after. */
  grouped: boolean;
}) {
  const { t } = useTranslation("recipes");
  const { grouped, ...field } = props;
  return (
    <MarkdownEditor
      {...field}
      label={t("form.instructions")}
      placeholder={t("form.instructions_placeholder")}
      helper={[
        t("form.instructions_helper"),
        ...(grouped ? [t("form.instructions_group_hint")] : []),
      ].join(" ")}
    />
  );
}

/** A draft row as the wire carries it: without the editor keys and the product
 * name the row only reads. The picking override keeps its null (auto): settled
 * to false, it would pin every loaded row. */
function wireRow({
  _key: _ignored,
  _section: _ignoredSection,
  template_name: _ignoredTemplateName,
  ...rest
}: IngredientDraft) {
  return rest;
}

/** The form's contents as one string, wire-shaped: two states compare by what
 *  saving them would send. */
function formSnapshot(
  fields: Record<string, string | boolean>,
  ingredients: IngredientDraft[],
): string {
  return JSON.stringify({ ...fields, ingredients: ingredients.map(wireRow) });
}

/** A saved ingredient as the form edits it: the figures as text, the optional
 * wire fields settled, the row's tri-state still null. */
function draftRow(ing: RecipeIngredient, i: number): IngredientDraft {
  return {
    ...ing,
    _key: i,
    // The API sends the column's three places ("100.000"); the form shows the
    // amount.
    quantity: String(Number(ing.quantity)),
    price: ing.price != null ? String(Number(ing.price)) : "",
    // A price stored without a unit is per the line's unit as loaded. Pinned
    // here, so a later change of the line's unit leaves it be.
    price_uom_id:
      ing.price_uom_id ?? (ing.price != null ? (ing.uom_id ?? null) : null),
    picking_skip: ing.picking_skip ?? null,
    allergens: ing.allergens ?? [],
    calories_kcal_per_100g:
      ing.calories_kcal_per_100g != null
        ? String(ing.calories_kcal_per_100g)
        : "",
  };
}

/** A row's price as the wire carries it: the rate as text, as money crosses the
 * API (TECHNICAL_DECISIONS §18), and its unit only beside a price. */
function wirePrice(price: string, priceUomId: string | null) {
  return price === ""
    ? { price: null, price_uom_id: null }
    : { price, price_uom_id: priceUomId };
}

/** What is wrong with each named ingredient line, keyed the way the rows read it. */
function ingredientErrors(
  ingredients: IngredientDraft[],
  t: (key: string) => string,
): Record<string, string> {
  const errs: Record<string, string> = {};
  ingredients.forEach((ing, idx) => {
    if (!ing.name.trim()) return;
    if (!ing.quantity || Number(ing.quantity) <= 0)
      errs[`ing_qty_${idx}`] = t("form.errors.ingredient_qty_min");
    // An amount with no unit cannot be weighed against the shelf, and reaches
    // the shopping list as "1 —".
    if (!ing.uom_id)
      errs[`ing_uom_${idx}`] = t("form.errors.ingredient_unit_required");
  });
  return errs;
}

function emptyIngredient(key: number): IngredientDraft {
  return {
    _key: key,
    name: "",
    quantity: "1",
    uom_id: null,
    uom_symbol: null,
    template_name: null,
    is_optional: false,
    is_spice: false,
    picking_skip: null,
    sort_order: key,
    calories_kcal_per_100g: "",
    price: "",
    price_uom_id: null,
    allergens: [],
  };
}

/**
 * Auto-fill kcal and inferred allergens for the ingredients of a recipe loaded
 * for editing, looking each name up at most once per form. The effect does not
 * depend on the identity of `ingredients`, so an answer with allergens but no
 * kcal does not start the lookups again.
 *
 * The in-flight promise is held per (recipe, language, name) in a ref that
 * survives StrictMode's throwaway remount, and whichever effect pass is mounted
 * when it resolves applies it. Latching the lookup before it resolves would
 * drop the answer and never ask again.
 */
function useIngredientDefaultsAutofill(
  loaded: RecipeIngredient[] | undefined,
  recipeId: string | null,
  lang: string,
  setIngredients: React.Dispatch<React.SetStateAction<IngredientDraft[]>>,
  recordDefaults: (
    patch: (rows: IngredientDraft[]) => IngredientDraft[],
  ) => void,
) {
  const lookups = useRef(
    new Map<string, Promise<IngredientDefaultLookupResponse>>(),
  );
  useEffect(() => {
    const ingredients = loaded ?? [];
    const keyOf = (name: string) =>
      `${recipeId ?? "new"}|${lang}|${name.trim().toLowerCase()}`;
    const lookup = (name: string) => {
      const key = keyOf(name);
      let pending = lookups.current.get(key);
      if (!pending) {
        pending = recipesApi.lookupIngredientDefault(name.trim(), lang);
        lookups.current.set(key, pending);
      }
      return pending;
    };
    const missing = ingredients.filter(
      (i) => i.name.trim().length >= 2 && i.calories_kcal_per_100g == null,
    );
    if (!missing.length) return;
    let mounted = true;
    (async () => {
      for (const ing of missing) {
        try {
          const result = await lookup(ing.name);
          if (!mounted) return;
          const hasKcal = result.found && result.calories_kcal != null;
          const hasAllergens = Boolean(result.allergens?.length);
          if (!hasKcal && !hasAllergens) continue;
          const patch = (rows: IngredientDraft[]) =>
            rows.map((i) => {
              if (i.name.trim().toLowerCase() !== ing.name.trim().toLowerCase())
                return i;
              let patched = i;
              if (hasKcal && patched.calories_kcal_per_100g === "") {
                patched = {
                  ...patched,
                  calories_kcal_per_100g: String(result.calories_kcal),
                };
              }
              if (hasAllergens && !patched.allergens?.length) {
                patched = { ...patched, allergens: result.allergens };
              }
              return patched;
            });
          setIngredients(patch);
          // The same values land in the form's yardstick: a default nobody
          // chose is no change to ask about on the way out.
          recordDefaults(patch);
        } catch {
          // A failed lookup is not fatal.
        }
      }
    })();
    return () => {
      mounted = false;
    };
  }, [loaded, lang, recipeId, setIngredients, recordDefaults]);
}

/**
 * The sheet around the recipe form. It owns the `Sheet`, so one stays mounted
 * from the first frame of a slow edit until the form closes and only its
 * contents change.
 */
export default function RecipeForm({ loading, ...props }: Props) {
  const { t } = useTranslation(["recipes", "common"]);
  const { initial, onCancel } = props;
  // The form inside knows whether it holds work worth asking about; until it is
  // mounted there is nothing to lose and the sheet just closes.
  const leaveRef = useRef<(() => void) | null>(null);
  const editing = loading || !!initial;
  const title = editing ? t("form.edit_title") : t("form.create_title");
  return (
    <Sheet
      open
      onClose={() => (leaveRef.current ?? onCancel)()}
      maxWidth="3xl"
      className="overflow-hidden"
      aria-label={title}
    >
      {loading ? (
        <>
          <SheetHeader
            title={title}
            onClose={onCancel}
            closeLabel={t("common:actions.close")}
            className="px-5 py-4 shrink-0"
          />
          <SheetBody>
            <LoadingSpinner />
          </SheetBody>
        </>
      ) : (
        <RecipeFormContent {...props} leaveRef={leaveRef} />
      )}
    </Sheet>
  );
}

/**
 * What the form owes the sheet that holds it, returning the form's ref. The
 * first field takes the focus, which the loading header's close button held
 * until the form replaced it; without it the sheet's Tab trap has no end to
 * wrap at. And the sheet asks the form before it closes (`leaveRef`).
 */
function useSheetHandover(
  leaveRef: React.MutableRefObject<(() => void) | null>,
  requestLeave: () => void,
) {
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) {
      formRef.current?.querySelector<HTMLElement>("input")?.focus();
    }
  }, []);
  useEffect(() => {
    leaveRef.current = requestLeave;
    return () => {
      leaveRef.current = null;
    };
  });
  return formRef;
}

type ContentProps = Omit<Props, "loading"> & {
  leaveRef: React.MutableRefObject<(() => void) | null>;
};

/** Whether a field's value passes what Save asks of it. */
const FIELD_IS_VALID: Record<string, (value: string) => boolean> = {
  name: (v) => !!v.trim(),
  servings: (v) => Number(v) >= 1,
  prep_time_minutes: (v) => v === "" || Number(v) >= 0,
};

/** An input's change handler: it stores the value and drops the field's message
 * as soon as the value is valid, not at the next Save. */
function onField(
  setValue: (value: string) => void,
  setErrors: React.Dispatch<React.SetStateAction<Record<string, string>>>,
  key: keyof typeof FIELD_IS_VALID,
) {
  return (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setValue(value);
    if (!FIELD_IS_VALID[key]?.(value)) return;
    setErrors((prev) => {
      if (!(key in prev)) return prev;
      return Object.fromEntries(
        Object.entries(prev).filter(([k]) => k !== key),
      );
    });
  };
}

function RecipeFormContent({
  initial,
  onSubmit,
  onCancel,
  isLoading,
  leaveRef,
}: ContentProps) {
  const { t, i18n } = useTranslation(["recipes", "common"]);
  const lang = resolveLang(i18n.language);
  const lookupDefault = useDebouncedIngredientLookup(lang);

  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [instructions, setInstructions] = useState(initial?.instructions ?? "");
  const [servings, setServings] = useState<string>(
    String(initial?.servings ?? 1),
  );
  const baseServingsRef = { current: initial?.servings ?? 1 };

  function scaleIngredients(fromServings: number, toServings: number) {
    if (!fromServings || !toServings || fromServings === toServings) return;
    const ratio = toServings / fromServings;
    setIngredients((prev) =>
      prev.map((ing) => {
        const qty = parseFloat(ing.quantity);
        if (isNaN(qty)) return ing;
        const scaled = parseFloat((qty * ratio).toFixed(4));
        return { ...ing, quantity: String(parseFloat(scaled.toFixed(3))) };
      }),
    );
    baseServingsRef.current = toServings;
  }

  const [prepTime, setPrepTime] = useState<string>(
    initial?.prep_time_minutes != null ? String(initial.prep_time_minutes) : "",
  );
  const [tagsRaw, setTagsRaw] = useState((initial?.tags ?? []).join(", "));
  const [isFavorite, setIsFavorite] = useState(initial?.is_favorite ?? false);

  // Edit mode uploads straight to the recipe; create mode keeps the picked file
  // until one exists.
  const recipeId = initial?.id ?? null;
  const uploadImageMutation = useUploadRecipeImage();
  const deleteImageMutation = useDeleteRecipeImage();
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const isUploading = uploadImageMutation.isPending;

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (recipeId) {
      uploadImageMutation.mutate({ id: recipeId, file });
    } else {
      setImageFile(file);
      setImagePreview((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(file);
      });
    }
    e.target.value = "";
  };

  const handleDeleteImage = () => {
    if (recipeId) {
      deleteImageMutation.mutate(recipeId);
    } else {
      setImageFile(null);
      setImagePreview((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
    }
  };

  const {
    rows: ingredients,
    sections,
    setIngredients,
    addIngredient,
    removeIngredient,
    updateIngredient,
    addSection,
    renameSection,
    removeSection,
  } = useIngredientRows(
    () =>
      initial?.ingredients?.length
        ? initial.ingredients.map(draftRow)
        : [emptyIngredient(0)],
    emptyIngredient,
  );

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);

  // The form as it stood when it opened, the yardstick for "is there anything
  // to lose" on Escape, the cross and a click on the backdrop.
  const fields = useMemo(
    () => ({
      name,
      description,
      instructions,
      servings,
      prepTime,
      tagsRaw,
      isFavorite,
      hasPhoto: imageFile !== null,
    }),
    [
      name,
      description,
      instructions,
      servings,
      prepTime,
      tagsRaw,
      isFavorite,
      imageFile,
    ],
  );
  const written = useMemo(
    () => formSnapshot(fields, ingredients),
    [fields, ingredients],
  );
  const pristineRef = useRef({ fields, ingredients });
  // The autofill lands after the sheet is open. What it writes goes into the
  // yardstick, so a value nobody chose is not a change to ask about; what the
  // reader writes never does.
  const recordDefaults = useCallback(
    (patch: (rows: IngredientDraft[]) => IngredientDraft[]) => {
      const baseline = pristineRef.current;
      pristineRef.current = {
        fields: baseline.fields,
        ingredients: patch(baseline.ingredients),
      };
    },
    [],
  );
  const isDirty =
    written !==
    formSnapshot(pristineRef.current.fields, pristineRef.current.ingredients);

  // Each loaded ingredient is looked up at most once per form; the
  // StrictMode-safe loop is in the hook.
  useIngredientDefaultsAutofill(
    initial?.ingredients,
    recipeId,
    lang,
    setIngredients,
    recordDefaults,
  );

  // The command palette opens over this sheet, so a typed recipe registers for
  // its navigation too; `requestLeave` below covers only this form's own exits.
  useFormGuard(isDirty, t("recipes:form.guardName"));
  useAsksBeforeClosing(isDirty);

  /**
   * Every way out of this form goes through here (Escape, the header's cross,
   * the backdrop, Cancel), so a recipe being typed is never lost without a
   * word.
   */
  const requestLeave = () => {
    if (isDirty) {
      setDiscardConfirmOpen(true);
      return;
    }
    onCancel();
  };

  const formRef = useSheetHandover(leaveRef, requestLeave);

  const handleIngredientNameBlur = (ing: IngredientDraft) => {
    lookupDefault(ing.name, (result) => {
      if (result.found && result.calories_kcal != null) {
        updateIngredient(
          ing._key,
          "calories_kcal_per_100g",
          String(result.calories_kcal),
        );
      }
      // Inferred allergens never replace ones the user set.
      if (result.allergens?.length && !ing.allergens?.length) {
        updateIngredient(ing._key, "allergens", result.allergens);
      }
    });
  };

  const validate = (): boolean => {
    const errs: Record<string, string> = {};
    if (!name.trim()) errs["name"] = t("form.errors.name_required");
    if (!servings || Number(servings) < 1)
      errs["servings"] = t("form.errors.servings_min");
    // HTML min=0 only blocks the spinner, not a typed negative.
    if (prepTime !== "" && Number(prepTime) < 0)
      errs["prep_time_minutes"] = t("form.errors.prep_time_min");
    Object.assign(errs, ingredientErrors(ingredients, t));
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;

    const tags = tagsRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    onSubmit(
      {
        name: name.trim(),
        // Explicit null, never undefined: the server keeps the old value of an
        // absent field (exclude_unset), so a cleared description would come
        // back.
        description: description.trim() || null,
        instructions: instructions.trim() || null,
        servings: Number(servings) || 1,
        prep_time_minutes: prepTime === "" ? null : Number(prepTime),
        tags: tags.length ? tags : null,
        is_favorite: isFavorite,
        ingredients: ingredients
          .filter((i) => i.name.trim())
          .map(
            (
              {
                _key,
                _section,
                template_name: _templateName,
                quantity,
                calories_kcal_per_100g,
                price,
                ...rest
              },
              idx,
            ) => ({
              ...rest,
              quantity: Number(quantity) || 0,
              // Groups reorder the lines, and the recipe page reads the
              // group order from the lines' positions.
              sort_order: sections.length ? idx : (rest.sort_order ?? idx),
              calories_kcal_per_100g:
                calories_kcal_per_100g !== ""
                  ? Number(calories_kcal_per_100g)
                  : null,
              ...wirePrice(price, rest.price_uom_id),
            }),
          ),
      },
      imageFile,
    );
  };

  return (
    <>
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        className="flex flex-col flex-1 min-h-0"
      >
        <SheetHeader
          title={initial ? t("form.edit_title") : t("form.create_title")}
          onClose={requestLeave}
          closeLabel={t("common:actions.close")}
          className="px-5 py-4 shrink-0"
        />

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <Input
            label={t("form.name")}
            value={name}
            onChange={onField(setName, setErrors, "name")}
            placeholder={t("form.name_placeholder")}
            error={errors["name"]}
          />

          {/* One label variant across the form, the one the field components
              write themselves. */}
          <Textarea
            label={t("form.description")}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t("form.description_placeholder")}
            rows={2}
            className="resize-none"
          />

          {/* The essence of a recipe first: ingredients and instructions before
              the photo, the tags and the favorite flag. */}
          <RecipeIngredientsSection
            ingredients={ingredients}
            sections={sections}
            errors={errors}
            onUpdate={updateIngredient}
            onRemove={removeIngredient}
            onAdd={addIngredient}
            onAddSection={addSection}
            onRenameSection={renameSection}
            onRemoveSection={removeSection}
            onNameBlur={handleIngredientNameBlur}
          />

          <RecipeInstructionsEditor
            grouped={sections.length > 0}
            value={instructions}
            onChange={setInstructions}
          />

          {/* A local file in create mode, a direct upload in edit. */}
          <div className="space-y-1.5">
            <p className={FIELD_LABEL_CLASS}>{t("form.photo")}</p>
            {imagePreview || initial?.image_url ? (
              <img
                src={imagePreview ?? initial?.image_url ?? ""}
                alt={t("form.photo")}
                className="w-full h-40 object-cover rounded-xl border border-border"
              />
            ) : (
              <div className="w-full h-40 rounded-xl border border-dashed border-border flex items-center justify-center text-on-muted text-sm">
                {t("form.photo_empty")}
              </div>
            )}
            <div className="flex items-center gap-2 mt-2">
              <label
                htmlFor="recipe-form-image"
                className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-on-secondary hover:text-on cursor-pointer"
              >
                {t("image.upload")}
                <input
                  id="recipe-form-image"
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleImageChange}
                  disabled={isUploading}
                />
              </label>
              {(imageFile || initial?.image_url) && (
                <Button
                  type="button"
                  variant="ghostDanger"
                  size="contentSm"
                  onClick={handleDeleteImage}
                  className="px-2 py-1 text-xs"
                >
                  {t("image.delete")}
                </Button>
              )}
            </div>
          </div>

          <div className="field-row grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="flex min-w-0 items-end gap-2">
              <Input
                label={t("form.servings")}
                type="number"
                min={1}
                value={servings}
                onChange={onField(setServings, setErrors, "servings")}
                error={errors["servings"]}
                wrapperClassName="min-w-0 flex-1"
              />
              {Number(servings) > 0 &&
                Number(servings) !== baseServingsRef.current && (
                  <Button
                    type="button"
                    onClick={() =>
                      scaleIngredients(
                        baseServingsRef.current,
                        Number(servings),
                      )
                    }
                    variant="ghost"
                    size="default"
                    className="shrink-0 px-3 text-xs bg-primary-50 text-on hover:bg-primary-50 whitespace-nowrap"
                  >
                    {t("form.scale_ingredients")}
                  </Button>
                )}
            </div>
            <Input
              label={t("form.prep_time")}
              type="number"
              min={0}
              value={prepTime}
              onChange={onField(setPrepTime, setErrors, "prep_time_minutes")}
              placeholder="—"
              error={errors["prep_time_minutes"]}
            />
          </div>

          <Input
            label={t("form.tags")}
            value={tagsRaw}
            onChange={(e) => setTagsRaw(e.target.value)}
            placeholder={t("form.tags_placeholder")}
          />

          <Checkbox
            checked={isFavorite}
            onChange={(e) => setIsFavorite(e.target.checked)}
            label={t("form.is_favorite")}
          />
        </div>

        <SheetFooter>
          <SheetActions>
            <Button
              type="button"
              variant="outline"
              onClick={requestLeave}
              disabled={isLoading}
            >
              {t("common:form.cancel")}
            </Button>
            <Button type="submit" isLoading={isLoading}>
              {isLoading ? t("form.creating") : t("common:form.save")}
            </Button>
          </SheetActions>
        </SheetFooter>
      </form>

      <ConfirmDialog
        open={discardConfirmOpen}
        title={t("form.discard_title")}
        message={t("form.discard_message")}
        variant="danger"
        confirmLabel={t("form.discard_confirm")}
        cancelLabel={t("form.discard_cancel")}
        onConfirm={() => {
          setDiscardConfirmOpen(false);
          onCancel();
        }}
        onCancel={() => setDiscardConfirmOpen(false)}
      />
    </>
  );
}

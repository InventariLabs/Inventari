import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Pencil } from "lucide-react";

import { resolveLang } from "@/i18n/languages";
import { Button } from "@/components/ui/Button";
import { Card, CardTitle } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import {
  ActionBar,
  PHONE_QUERY,
  useDocumentTitle,
  useFocusOnMount,
  useFormGuard,
  useMediaQuery,
  useModulePageHeader,
  useGrowWithText,
} from "@/module-sdk";
import { useDebouncedIngredientLookup } from "@/modules/recipes/hooks/useIngredientDefaults";
import {
  useUploadRecipeImage,
  useDeleteRecipeImage,
} from "@/modules/recipes/hooks/useRecipes";
import {
  useIngredientRows,
  type SectionDraft,
} from "@/modules/recipes/hooks/useIngredientRows";
import { recipesApi } from "@/modules/recipes/api/recipes";
import {
  addStep,
  composeSteps,
  editStep,
  readSteps,
  releaseGroup,
  removeStep,
  unheadedGroups,
  editorRows,
  type EditorRow,
} from "@/modules/recipes/instructionSteps";
import type {
  Recipe,
  RecipeCreate,
  RecipeIngredient,
} from "@/modules/recipes/types/core";
import type { IngredientDefaultLookupResponse } from "@/modules/recipes/types/nutrition-defaults";
import { InstructionsAsText } from "./InstructionsAsText";
import RecipeIngredientsSection, {
  type IngredientDraft,
} from "./RecipeIngredientsSection";
import { RecipeFacts } from "./RecipeFacts";
import { importedMeasure, lacksUnit } from "./importReviewUtils";

/** An imported recipe being looked over before it is first saved. */
export interface ImportedRecipeReview {
  sourceUrl: string | null;
  /** The page has a photo, which is fetched when the recipe is saved. */
  hasPagePhoto: boolean;
  /** Some amounts were converted from the source's own measures. */
  converted: boolean;
  parseWarning: boolean;
  /** Why the save failed. It stays on screen, unlike a toast. */
  saveError?: string | null;
}

interface Props {
  initial?: Partial<Recipe>;
  /** Lines already drafted, in place of `initial.ingredients`. */
  initialRows?: IngredientDraft[];
  review?: ImportedRecipeReview;
  /** Without a saved recipe the picked photo is handed over and uploaded after
   * the recipe exists, because the image endpoint needs the id. */
  onSubmit: (
    data: RecipeCreate,
    imageFile: File | null,
    photoRemoved: boolean,
  ) => void;
  onCancel: () => void;
  isLoading?: boolean;
}

/** A draft row as the wire carries it: without the editor keys and what the row
 * only reads. The picking override keeps its null (auto): settled to false, it
 * would pin every loaded row. */
function wireRow({
  _key: _ignored,
  _section: _ignoredSection,
  template_name: _ignoredTemplateName,
  imported: _ignoredImported,
  measuredAs: _ignoredMeasuredAs,
  ...rest
}: IngredientDraft) {
  return rest;
}

/** The form's contents as one string, wire-shaped: two states compare by what
 *  saving them would send. */
function formSnapshot(
  fields: Record<string, unknown>,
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
    ...(ing.original_unit_text && {
      measuredAs: {
        uomId: ing.uom_id ?? null,
        quantity: Number(ing.quantity),
        originalQuantity:
          ing.original_quantity != null ? Number(ing.original_quantity) : null,
      },
    }),
  };
}

/** A row's price as the wire carries it: the rate as text, as money crosses the
 * API (TECHNICAL_DECISIONS §18), and its unit only beside a price. */
function wirePrice(price: string, priceUomId: string | null) {
  return price === ""
    ? { price: null, price_uom_id: null }
    : { price, price_uom_id: priceUomId };
}

/** The named lines as they are saved, in the order the page shows them. */
function wireIngredients(rows: IngredientDraft[]) {
  return rows
    .filter((row) => row.name.trim())
    .map((row, idx) => {
      const { quantity, calories_kcal_per_100g, price, ...rest } = wireRow(row);
      const amount = Number(quantity) || 0;
      const measuredAs = row.imported ?? row.measuredAs;
      return {
        ...rest,
        ...(measuredAs &&
          importedMeasure(measuredAs, { ...rest, quantity: amount })),
        quantity: amount,
        // The recipe page reads the order of lines and groups from these.
        sort_order: idx,
        calories_kcal_per_100g:
          calories_kcal_per_100g !== "" ? Number(calories_kcal_per_100g) : null,
        ...wirePrice(price, rest.price_uom_id),
      };
    });
}

/** A text as saved: untouched it goes back as it was loaded, so that saving
 * does not rewrite what nobody changed. */
function savedText(value: string, loaded: string | null | undefined) {
  if (value === (loaded ?? "")) return loaded ?? null;
  return value.trim() ? value : null;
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

/** The recipe's photo: a saved recipe takes it at once, an unsaved one keeps
 * the picked file until it exists. */
function useRecipePhoto(
  recipeId: string | null,
  savedUrl: string | null | undefined,
  hasPagePhoto: boolean,
) {
  const { t } = useTranslation("recipes");
  const uploadImageMutation = useUploadRecipeImage();
  const deleteImageMutation = useDeleteRecipeImage();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [removed, setRemoved] = useState(false);
  const show = (next: File | null) => {
    setFile(next);
    setPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return next ? URL.createObjectURL(next) : null;
    });
  };
  const fromPage = hasPagePhoto && !removed && !file;
  return {
    file,
    removed,
    facts: {
      url: preview ?? savedUrl ?? null,
      emptyText: fromPage ? t("form.photo_from_page") : t("form.photo_empty"),
      present: fromPage || !!file || !!savedUrl,
      isUploading: uploadImageMutation.isPending,
      onPick: (next: File) => {
        if (recipeId) {
          uploadImageMutation.mutate({ id: recipeId, file: next });
        } else {
          show(next);
        }
      },
      onRemove: () => {
        if (recipeId) {
          deleteImageMutation.mutate(recipeId);
        } else {
          show(null);
          setRemoved(true);
        }
      },
    },
  };
}

/** The bar that says what this page is doing to the recipe. */
function Banner({
  review,
  isNew,
  missing,
}: {
  review?: ImportedRecipeReview;
  isNew: boolean;
  /** The imported lines that still lack a unit. */
  missing: string[];
}) {
  const { t } = useTranslation("recipes");
  const isPhone = useMediaQuery(PHONE_QUERY);
  if (!review) {
    const editing = isPhone
      ? t("form.edit_banner_phone")
      : t("form.edit_banner");
    return (
      <p className="flex items-center gap-2 rounded-xl border border-primary-200 bg-primary-50 px-4 py-2.5 text-sm text-on-primary">
        <Pencil size={16} className="shrink-0" aria-hidden="true" />
        {isNew ? t("form.new_banner") : editing}
      </p>
    );
  }
  return (
    <>
      <p
        role="status"
        className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-on-warning"
      >
        {t("form.review_banner")}{" "}
        {missing.length > 0 &&
          t("form.review_missing", {
            count: missing.length,
            names: missing.join(", "),
          })}
      </p>
      {review.parseWarning && (
        <p
          role="alert"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-on-warning"
        >
          {t("import_export.review_parse_warning")}
        </p>
      )}
    </>
  );
}

function SaveError({ error }: { error?: string | null }) {
  if (!error) return null;
  return (
    <p
      role="alert"
      className="rounded-xl bg-red-50 px-3 py-2 text-sm text-on-danger"
    >
      {error}
    </p>
  );
}

/** The description, on a line as tall as its text. */
function DescriptionLine({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation("recipes");
  const field = useRef<HTMLTextAreaElement>(null);
  useGrowWithText(field, value);
  return (
    <Textarea
      ref={field}
      line
      rows={1}
      aria-label={t("form.description")}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={t("form.description_placeholder")}
      className="text-sm text-on-secondary"
    />
  );
}

/** Whether a field's value passes what Save asks of it. */
const FIELD_IS_VALID: Record<string, (value: string) => boolean> = {
  name: (v) => !!v.trim(),
  servings: (v) => Number(v) >= 1,
  prep_time_minutes: (v) => v === "" || Number(v) >= 0,
};

/** A field's change handler: it stores the value and drops the field's message
 * as soon as the value is valid, not at the next Save. */
function onField(
  setValue: (value: string) => void,
  setErrors: React.Dispatch<React.SetStateAction<Record<string, string>>>,
  key: keyof typeof FIELD_IS_VALID,
) {
  return (value: string) => {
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

/** The words of the page's title and buttons, which an import words its own. */
function pageWords(
  t: (key: string) => string,
  review: boolean,
  isNew: boolean,
  isPhone: boolean,
  isLoading: boolean | undefined,
) {
  if (review) {
    return {
      title: t("import_export.review_title"),
      cancel: isPhone
        ? t("import_export.review_back")
        : t("common:form.cancel"),
      save: isLoading
        ? t("import_export.review_saving")
        : t("import_export.review_save"),
    };
  }
  return {
    title: isNew ? t("form.create_title") : t("form.edit_title"),
    cancel: t("common:form.cancel"),
    save: isLoading ? t("form.creating") : t("common:form.save"),
  };
}

/** The recipe's own fields as the page holds them: the figures as text. */
function useRecipeFields(initial: Partial<Recipe> | undefined) {
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [servings, setServings] = useState(String(initial?.servings ?? 1));
  // The servings the amounts on the page are written for.
  const [baseServings, setBaseServings] = useState(initial?.servings ?? 1);
  const [prepTime, setPrepTime] = useState(
    initial?.prep_time_minutes != null ? String(initial.prep_time_minutes) : "",
  );
  const [tags, setTags] = useState<string[]>(initial?.tags ?? []);
  const [isFavorite, setIsFavorite] = useState(initial?.is_favorite ?? false);
  return {
    name,
    setName,
    description,
    setDescription,
    servings,
    setServings,
    baseServings,
    setBaseServings,
    prepTime,
    setPrepTime,
    tags,
    setTags,
    isFavorite,
    setIsFavorite,
  };
}

/** The instructions stay one text; the page edits it step by step. */
function useRecipeSteps(
  initial: Partial<Recipe> | undefined,
  sections: SectionDraft[],
) {
  const [loadedText] = useState(initial?.instructions ?? "");
  const [chunks, setChunks] = useState(() =>
    initial ? readSteps(loadedText, sections) : addStep([], [], null),
  );
  const [unheaded] = useState(() => unheadedGroups(chunks, sections));
  return {
    chunks,
    setChunks,
    unheaded,
    composed: composeSteps(chunks, sections),
  };
}

/** Whether anything on the page differs from what it opened with: the "is there
 * anything to lose" of the way out. */
function useUnsavedChanges(
  fields: Record<string, unknown>,
  ingredients: IngredientDraft[],
) {
  const written = useMemo(
    () => formSnapshot(fields, ingredients),
    [fields, ingredients],
  );
  const pristineRef = useRef({ fields, ingredients });
  // The autofill lands after the page is open. What it writes goes into the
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
  return { isDirty, recordDefaults };
}

/** What Save refuses, keyed the way the fields and rows read it. */
function formErrors(
  { name, servings, prepTime }: ReturnType<typeof useRecipeFields>,
  ingredients: IngredientDraft[],
  t: (key: string) => string,
): Record<string, string> {
  const errs: Record<string, string> = {};
  if (!name.trim()) errs["name"] = t("form.errors.name_required");
  if (!servings || Number(servings) < 1)
    errs["servings"] = t("form.errors.servings_min");
  // HTML min=0 only blocks the spinner, not a typed negative.
  if (prepTime !== "" && Number(prepTime) < 0)
    errs["prep_time_minutes"] = t("form.errors.prep_time_min");
  return { ...errs, ...ingredientErrors(ingredients, t) };
}

/** The page as the recipe it saves. `loaded` is the saved recipe being edited. */
function recipePayload(
  fields: ReturnType<typeof useRecipeFields>,
  instructions: string,
  ingredients: IngredientDraft[],
  loaded: Partial<Recipe> | undefined,
): RecipeCreate {
  const { name, description, servings, prepTime, tags, isFavorite } = fields;
  return {
    name: name === loaded?.name ? name : name.trim(),
    // Explicit null, never undefined: the server keeps the old value of an
    // absent field (exclude_unset), so a cleared description would come back.
    description: savedText(description, loaded?.description),
    instructions: savedText(instructions, loaded?.instructions),
    servings: Number(servings) || 1,
    prep_time_minutes: prepTime === "" ? null : Number(prepTime),
    tags: tags.length ? tags : null,
    is_favorite: isFavorite,
    ingredients: wireIngredients(ingredients),
  };
}

/** Looks a typed ingredient name up, to fill what is known about it. */
function useIngredientNameLookup(
  lang: string,
  updateIngredient: ReturnType<typeof useIngredientRows>["updateIngredient"],
) {
  const lookupDefault = useDebouncedIngredientLookup(lang);
  return (ing: IngredientDraft) => {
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
}

/**
 * A phone's header bar names the page; from `md` the page speaks for itself, and
 * the header links to the level above: the saved recipe, or the list.
 */
function useEditorHeader(
  title: string,
  initial: Partial<Recipe> | undefined,
  isPhone: boolean,
  closeReview: (() => void) | null,
) {
  const { t } = useTranslation("recipes");
  const { setHeader } = useModulePageHeader();
  useDocumentTitle(title);
  const latestClose = useRef(closeReview);
  useEffect(() => {
    latestClose.current = closeReview;
  });
  const inReview = closeReview !== null;
  const savedId = initial?.id;
  const savedName = initial?.name;
  useEffect(() => {
    if (isPhone) {
      setHeader({ title });
    } else if (inReview) {
      // A review stands on the list's own address, so going there closes it.
      setHeader({
        untitled: true,
        parent: {
          label: t("navigation.recipes"),
          to: "/recipes",
          onSelect: () => latestClose.current?.(),
        },
      });
    } else {
      setHeader({
        untitled: true,
        backTo: savedId ? `/recipes/${savedId}` : "/recipes",
        backLabel: savedName,
      });
    }
    return () => setHeader({});
  }, [isPhone, inReview, savedId, savedName, title, t, setHeader]);
}

/** The name and description over the recipe, with the way out and Save beside
 * them; a phone has those in its bottom bar. */
function Heading({
  fields,
  errors,
  setErrors,
  nameRef,
  words,
  onLeave,
  isLoading,
  blocked,
  saveError,
}: {
  fields: ReturnType<typeof useRecipeFields>;
  errors: Record<string, string>;
  setErrors: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  nameRef: React.RefObject<HTMLInputElement>;
  words: ReturnType<typeof pageWords>;
  onLeave: () => void;
  isLoading?: boolean;
  blocked: boolean;
  saveError?: string | null;
}) {
  const { t } = useTranslation(["recipes", "common"]);
  const isPhone = useMediaQuery(PHONE_QUERY);
  return (
    <Card className="space-y-3 p-3 shadow-sm md:px-5 md:py-4 lg:col-start-2 lg:row-start-1 lg:rounded-b-none">
      <div className="flex items-start gap-3">
        {/* The name is a field here, so the page's heading is said apart. In
            this row it takes no room: a phone's header bar says it instead. */}
        {!isPhone && (
          <CardTitle as="h1" className="sr-only">
            {words.title}
          </CardTitle>
        )}
        <div className="min-w-0 flex-1 space-y-1">
          <Input
            ref={nameRef}
            line
            aria-label={t("form.name")}
            value={fields.name}
            maxLength={255}
            placeholder={t("form.name_placeholder")}
            error={errors["name"]}
            onChange={(e) =>
              onField(fields.setName, setErrors, "name")(e.target.value)
            }
            className="text-xl font-semibold"
          />
          <DescriptionLine
            value={fields.description}
            onChange={fields.setDescription}
          />
        </div>
        {!isPhone && (
          <div className="flex shrink-0 gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={onLeave}
              disabled={isLoading}
            >
              {words.cancel}
            </Button>
            <Button type="submit" isLoading={isLoading} disabled={blocked}>
              {words.save}
            </Button>
          </div>
        )}
      </div>
      {!isPhone && <SaveError error={saveError} />}
    </Card>
  );
}

/**
 * A recipe being written, laid out as the recipe's own page: every text that
 * can be changed stands on a line to write on. It edits a saved recipe, writes
 * a new one, and looks over an imported one.
 */
export default function RecipeForm({
  initial,
  initialRows,
  review,
  onSubmit,
  onCancel,
  isLoading,
}: Props) {
  const { t, i18n } = useTranslation(["recipes", "common"]);
  const lang = resolveLang(i18n.language);
  const isPhone = useMediaQuery(PHONE_QUERY);
  const recipeId = initial?.id ?? null;
  const isNew = !recipeId;
  const words = pageWords(t, !!review, isNew, isPhone, isLoading);
  useEditorHeader(words.title, initial, isPhone, review ? onCancel : null);

  const fields = useRecipeFields(initial);
  const { servings, baseServings, prepTime, tags, isFavorite } = fields;
  const photo = useRecipePhoto(
    recipeId,
    initial?.image_url,
    !!review?.hasPagePhoto,
  );

  const {
    rows: ingredients,
    sections,
    setIngredients,
    addIngredient,
    removeIngredient,
    moveIngredient,
    updateIngredient,
    addSection,
    renameSection,
    removeSection,
  } = useIngredientRows(() => {
    if (initialRows) return initialRows;
    return initial?.ingredients?.length
      ? initial.ingredients.map(draftRow)
      : [emptyIngredient(0)];
  }, emptyIngredient);

  const { chunks, setChunks, unheaded, composed } = useRecipeSteps(
    initial,
    sections,
  );
  const rows = editorRows(
    chunks,
    sections,
    unheaded,
    ingredients.some((i) => (i._section ?? null) === null),
  );

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);

  const { name, description } = fields;
  const values = useMemo(
    () => ({
      name,
      description,
      instructions: composed.text,
      servings,
      prepTime,
      tags,
      isFavorite,
      hasPhoto: photo.file !== null,
      photoRemoved: photo.removed,
    }),
    [
      name,
      description,
      composed.text,
      servings,
      prepTime,
      tags,
      isFavorite,
      photo.file,
      photo.removed,
    ],
  );
  const { isDirty, recordDefaults } = useUnsavedChanges(values, ingredients);

  // Each loaded ingredient is looked up at most once per form; the
  // StrictMode-safe loop is in the hook.
  useIngredientDefaultsAutofill(
    initial?.ingredients,
    recipeId,
    lang,
    setIngredients,
    recordDefaults,
  );

  // An import not yet saved is work to lose even before it is touched.
  useFormGuard(isDirty || !!review, t("recipes:form.guardName"));

  const formRef = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  useFocusOnMount(nameRef, !initial);

  const requestLeave = () => {
    if (isDirty) {
      setDiscardConfirmOpen(true);
      return;
    }
    onCancel();
  };

  const scaleIngredients = () => {
    const ratio = Number(servings) / baseServings;
    setIngredients((prev) =>
      prev.map((ing) => {
        const qty = parseFloat(ing.quantity);
        if (isNaN(qty)) return ing;
        const scaled = parseFloat((qty * ratio).toFixed(4));
        return { ...ing, quantity: String(parseFloat(scaled.toFixed(3))) };
      }),
    );
    fields.setBaseServings(Number(servings));
  };

  const handleIngredientNameBlur = useIngredientNameLookup(
    lang,
    updateIngredient,
  );

  const missing = review
    ? ingredients.filter(lacksUnit).map((ing) => ing.name)
    : [];
  const blocked = !!review && (!name.trim() || missing.length > 0);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (blocked) return;
    // A saved recipe nothing was changed in is left as it is.
    if (!isNew && !isDirty) {
      onCancel();
      return;
    }
    const errs = formErrors(fields, ingredients, t);
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;

    onSubmit(
      recipePayload(
        fields,
        composed.text,
        ingredients,
        isNew ? undefined : initial,
      ),
      photo.file,
      photo.removed,
    );
  };

  return (
    <>
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        aria-label={words.title}
        className="space-y-3 pb-28 md:space-y-4 animate-in fade-in duration-300 motion-reduce:animate-none"
      >
        <Banner review={review} isNew={isNew} missing={missing} />

        <div className="grid gap-3 lg:grid-cols-[20rem_minmax(0,1fr)] lg:grid-rows-[auto_auto_minmax(0,1fr)] lg:items-start lg:gap-x-6 lg:gap-y-0 2xl:grid-cols-[25rem_minmax(0,1fr)]">
          <Heading
            fields={fields}
            errors={errors}
            setErrors={setErrors}
            nameRef={nameRef}
            words={words}
            onLeave={requestLeave}
            isLoading={isLoading}
            blocked={blocked}
            saveError={review?.saveError}
          />

          <RecipeFacts
            className="lg:col-start-1 lg:row-span-3 lg:row-start-1"
            photo={photo.facts}
            prepTime={prepTime}
            onPrepTime={onField(
              fields.setPrepTime,
              setErrors,
              "prep_time_minutes",
            )}
            prepTimeError={errors["prep_time_minutes"]}
            servings={servings}
            onServings={onField(fields.setServings, setErrors, "servings")}
            servingsError={errors["servings"]}
            onScale={
              Number(servings) > 0 && Number(servings) !== baseServings
                ? scaleIngredients
                : undefined
            }
            tags={tags}
            onTags={fields.setTags}
            isFavorite={isFavorite}
            onFavorite={fields.setIsFavorite}
            source={
              review?.sourceUrl
                ? { url: review.sourceUrl, converted: review.converted }
                : undefined
            }
          />

          <div className="min-w-0 md:overflow-hidden md:rounded-xl md:border md:border-border md:bg-surface-card lg:col-start-2 lg:row-start-2 lg:rounded-t-none lg:border-t-0">
            <RecipeIngredientsSection
              rows={rows}
              ingredients={ingredients}
              sections={sections}
              errors={errors}
              review={!!review}
              onUpdate={updateIngredient}
              onRemove={removeIngredient}
              onAdd={addIngredient}
              onMove={moveIngredient}
              onAddSection={addSection}
              onRenameSection={renameSection}
              onRemoveSection={(key) => {
                setChunks((prev) => releaseGroup(prev, key));
                removeSection(key);
              }}
              onNameBlur={handleIngredientNameBlur}
              steps={{
                numbers: composed.numbers,
                onEdit: (key, text) =>
                  setChunks((prev) => editStep(prev, key, text)),
                onRemove: (key) => setChunks((prev) => removeStep(prev, key)),
                onAdd: (row: EditorRow) =>
                  setChunks((prev) =>
                    addStep(prev, sections, row.group, row.chunk?.key),
                  ),
              }}
            />
          </div>
          <div className="min-w-0 lg:col-start-2 lg:row-start-3 lg:pt-3">
            <InstructionsAsText
              value={composed.text}
              onChange={(text) => setChunks(readSteps(text, sections))}
              grouped={sections.length > 0}
            />
          </div>
        </div>

        {isPhone && (
          <ActionBar
            label={words.title}
            second={{
              id: "cancel",
              label: words.cancel,
              onClick: requestLeave,
              disabled: isLoading,
            }}
            next={{
              id: "save",
              label: words.save,
              onClick: () => formRef.current?.requestSubmit(),
              disabled: blocked,
              isLoading,
            }}
          >
            <SaveError error={review?.saveError} />
          </ActionBar>
        )}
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

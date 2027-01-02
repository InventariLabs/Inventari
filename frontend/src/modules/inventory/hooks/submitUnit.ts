import type { TFunction } from "i18next";
import type { FieldDefinition, ItemCreate } from "@/types";
import { unitLabel } from "@/lib/i18nHelpers";
import type { ItemFormData } from "./useItemForm";

/** The largest unit weight or volume the server stores; the smallest is 0. */
export const MEASURE_MAX = 99_999_999;

/**
 * What is wrong with a typed value on its own: said while typing and again when a save
 * is refused.
 */
export function typedValueError(
  key: string,
  value: unknown,
  t: TFunction<["items", "common"]>,
): string | undefined {
  if (key === "name" && !String(value ?? "").trim()) {
    return t("items:validation.nameRequired");
  }
  // Checked here too: a Save button that calls submit never runs the browser's range
  // check.
  if ((key === "quantity" || key === "weight") && Number(value) < 0) {
    return t("common:nativeValidation.rangeUnderflow", { min: 0 });
  }
  if (key === "weight" && Number(value) > MEASURE_MAX) {
    return t("common:nativeValidation.rangeOverflow", { max: MEASURE_MAX });
  }
  return undefined;
}

/**
 * Labels of the fields a new product cannot be added without, still empty, as the form
 * on screen words them: a home's calls the name field by a shorter label.
 */
export function missingProductFields(
  formData: ItemFormData,
  t: TFunction<["items", "common"]>,
  home: boolean,
): string[] {
  const missing: string[] = [];
  if (!formData.name?.trim()) {
    missing.push(t(home ? "items:home.name" : "items:itemName"));
  }
  if (!formData.location_id) missing.push(t("items:itemStorage"));
  return missing;
}

/** The errors the field definitions' rules find, keyed the way the fields are. */
export function fieldRuleErrors(
  fieldDefinitions: FieldDefinition[],
  formData: ItemFormData,
  t: TFunction<["items", "common"]>,
): Record<string, string> {
  const errors: Record<string, string> = {};
  fieldDefinitions
    .filter((f) => f.visible && f.required)
    .forEach((field) => {
      const value = field.is_custom
        ? formData.metadata?.[field.key]
        : formData[field.key as keyof ItemFormData];
      if (!value || (typeof value === "string" && !value.trim())) {
        errors[field.key] = t("common:labels.required");
      }
    });
  for (const key of ["quantity", "weight"] as const) {
    if (!fieldDefinitions.some((f) => f.key === key && f.visible)) continue;
    const error = typedValueError(key, formData[key], t);
    if (error) errors[key] = error;
  }
  return errors;
}

/**
 * Pieces of something weighed or poured convert only by what one measures, so a form
 * that shows the weight field asks for it there.
 */
export function pieceMeasureError(
  fieldDefinitions: FieldDefinition[],
  templateSymbol: string | undefined,
  t: TFunction<["items", "common"]>,
): Record<string, string> {
  if (!fieldDefinitions.some((f) => f.key === "weight" && f.visible)) return {};
  return {
    weight: t("items:validation.pieceMeasureRequired", {
      unit: unitLabel(t, templateSymbol),
    }),
  };
}

/** The form's labels, keyed by the name the API refuses a value under. */
export function apiFieldNames(
  fieldDefinitions: FieldDefinition[],
  label: (field: FieldDefinition) => string,
): Record<string, string> {
  return Object.fromEntries(
    fieldDefinitions
      .filter((f) => !f.is_custom)
      // The form's unit weight travels as `weight_value`.
      .map((f) => [f.key === "weight" ? "weight_value" : f.key, label(f)]),
  );
}

/**
 * Settles the unit on the payload. The server refuses an unconfirmed contradiction of
 * the matched template's unit, and the form has already asked. The template's own unit
 * is left out, or the server's answer would look like the reader's choice.
 */
export function settleUnitOnPayload(
  submission: Partial<ItemCreate>,
  chosenUomId: string | undefined,
  context: {
    /** The matched template's unit, when the catalogue knows the product. */
    templateUomId: string | null;
    /** Whether this is a confirmed choice, as `useUnitChoice` reports it. */
    isConfirmedChoice: (uomId: string | undefined) => boolean;
    /** The unit the record already carries — what a change is read against. */
    initialUomId: string | undefined;
  },
): Partial<ItemCreate> {
  const { templateUomId, isConfirmedChoice, initialUomId } = context;

  if (templateUomId) {
    if (chosenUomId === templateUomId) {
      delete submission.uom_id;
    } else if (isConfirmedChoice(chosenUomId)) {
      submission.unit_confirmed_over_template = true;
    }
    return submission;
  }

  // With no matched template, an edit moving the record to another unit is still a
  // choice the server asks about; the change itself answers it, so confirm without a
  // dialog. A record holding stock is refused before this, with the stock-unit
  // sentence.
  if (chosenUomId && initialUomId && chosenUomId !== initialUomId) {
    submission.unit_confirmed_over_template = true;
  }
  return submission;
}

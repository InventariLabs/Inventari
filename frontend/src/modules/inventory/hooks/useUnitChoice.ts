import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  findUom,
  getUomCategoryName,
  isContinuousUom,
  useUoms,
} from "@/modules/shared/hooks/useUoms";
import type { Uom, UomCategory } from "@/types";
import {
  useTemplateUnitHint,
  type TemplateUnitHint,
} from "./useTemplateUnitHint";

/**
 * The matched product template's unit, as the form shows it. The form carries it so the
 * hint sits beside the picker, and a save can tell a deliberate choice from the
 * template's own unit.
 */
export interface TemplateUnitPrompt {
  /** The matched product (its name, which may differ from the typed one). */
  productName: string;
  /** The unit's symbol (`kg`) and its name (`Kilogram`). */
  uomSymbol: string;
  uomName: string;
}

/**
 * What saving does with an amount in the chosen unit: converts it by the units' own
 * factors, or by what the product says one piece measures; converts it only once
 * the form says that; or refuses it.
 */
export type UnitConversionOutlook =
  "sameMeasure" | "byPiece" | "needsPieceMeasure" | "refused";

function conversionOutlook(
  categories: UomCategory[] | undefined,
  hint: TemplateUnitHint,
  chosen: Uom,
): UnitConversionOutlook {
  if (chosen.category_id === findUom(categories, hint.uomId)?.category_id) {
    return "sameMeasure";
  }
  if (hint.bridgedCategoryIds.includes(chosen.category_id)) return "byPiece";
  // Only pieces of something weighed or poured can still be measured on the form:
  // it has no such field beside a weight or volume unit.
  return getUomCategoryName(categories, chosen.id) === "Unit" &&
    isContinuousUom(categories, hint.uomId)
    ? "needsPieceMeasure"
    : "refused";
}

/**
 * The question as this form can honour it: what one piece measures can be said only
 * where the form shows the field for it.
 */
export function askableOnForm(
  choice: PendingUnitChoice | null,
  takesPieceMeasure: boolean,
): PendingUnitChoice | null {
  return choice?.conversion === "needsPieceMeasure" && !takesPieceMeasure
    ? { ...choice, conversion: "refused" }
    : choice;
}

/** A unit choice that differs from the template's and needs confirming. */
export interface PendingUnitChoice {
  template: TemplateUnitPrompt;
  /** The unit the reader picked instead. */
  chosenUomId: string;
  chosenSymbol: string;
  chosenName: string;
  conversion: UnitConversionOutlook;
}

interface UseUnitChoiceProps {
  /**
   * Only a create asks the catalogue: moving an existing record to the template's unit
   * would be the very change the confirmation guards.
   */
  active: boolean;
  /** The product name and barcode the form is holding, for the lookup. */
  name: string | undefined;
  barcode: string | undefined;
  /** Fill the picker with the catalogue's unit. */
  onAdoptTemplateUnit: (uomId: string) => void;
  /** Put a declined choice back. */
  onRevertToTemplateUnit: (chosenUomId: string, templateUomId: string) => void;
}

/**
 * The template's unit and the confirmation a different one needs: the server refuses an
 * unconfirmed contradiction. Asks the endpoint the create path resolves its template
 * through, pre-fills once per matched product, and holds the question until answered.
 */
export function useUnitChoice({
  active,
  name,
  barcode,
  onAdoptTemplateUnit,
  onRevertToTemplateUnit,
}: UseUnitChoiceProps) {
  const { data: uomCategories } = useUoms();
  const {
    hint,
    failed: unitLookupFailed,
    retry: retryUnitLookup,
  } = useTemplateUnitHint(
    active ? name : undefined,
    active ? barcode : undefined,
  );

  const templateUnit: TemplateUnitPrompt | null = useMemo(
    () =>
      hint
        ? {
            productName: hint.productName,
            uomSymbol: hint.uomSymbol,
            uomName: hint.uomName,
          }
        : null,
    [hint],
  );

  const [pendingUnitChoice, setPendingUnitChoice] =
    useState<PendingUnitChoice | null>(null);
  /** The unit the reader already confirmed standing in for the template's. */
  const [confirmedUomId, setConfirmedUomId] = useState<string | null>(null);

  /** The question a unit owes, or `null`. */
  const promptFor = useCallback(
    (uomId: string | undefined): PendingUnitChoice | null => {
      if (!hint || !templateUnit || !uomId || uomId === hint.uomId) return null;
      const chosen = findUom(uomCategories, uomId);
      // Without the catalogue loaded there is nothing to confirm against; the server
      // judges the save.
      if (!chosen) return null;
      return {
        template: templateUnit,
        chosenUomId: uomId,
        chosenSymbol: chosen.symbol,
        chosenName: chosen.name,
        conversion: conversionOutlook(uomCategories, hint, chosen),
      };
    },
    [hint, templateUnit, uomCategories],
  );

  /**
   * Asks about a differing unit, on picker change and again before save (a late prefill
   * or a held unit can disagree). Returns the question so the caller can hold the save.
   */
  const askIfDifferent = useCallback(
    (uomId: string | undefined): PendingUnitChoice | null => {
      const prompt = promptFor(uomId);
      if (prompt) {
        setPendingUnitChoice(prompt);
        return prompt;
      }
      // The template's unit, or none, is no choice and clears any confirmation.
      setPendingUnitChoice(null);
      setConfirmedUomId(null);
      return null;
    },
    [promptFor],
  );

  /**
   * Confirming records the choice, so the save sends the flag and history says who
   * decided. Declining restores the template's unit, as the form could not save the
   * other.
   */
  const resolveUnitChoice = useCallback(
    (confirmed: boolean) => {
      const prompt = pendingUnitChoice;
      setPendingUnitChoice(null);
      if (!prompt) return;
      if (confirmed) {
        setConfirmedUomId(prompt.chosenUomId);
        return;
      }
      setConfirmedUomId(null);
      if (hint) onRevertToTemplateUnit(prompt.chosenUomId, hint.uomId);
    },
    [pendingUnitChoice, hint, onRevertToTemplateUnit],
  );

  // Pre-fills the template's unit once per matched product: re-applying would overwrite
  // the reader's later choice and its converted quantity.
  const prefilledForTemplateRef = useRef<string | null>(null);
  useEffect(() => {
    if (!hint) {
      prefilledForTemplateRef.current = null;
      return;
    }
    if (prefilledForTemplateRef.current === hint.templateId) return;
    prefilledForTemplateRef.current = hint.templateId;
    onAdoptTemplateUnit(hint.uomId);
  }, [hint, onAdoptTemplateUnit]);

  // A choice confirmed for one product is not one for another.
  useEffect(() => {
    setConfirmedUomId(null);
    setPendingUnitChoice(null);
  }, [hint?.templateId]);

  return {
    /** The catalogue could not be asked, so the unit question cannot be put yet. */
    unitLookupFailed,
    retryUnitLookup,
    /** The template's unit, when the catalogue knows the product. */
    templateUnit,
    /** Its id — what the save compares the form's unit against. */
    templateUomId: hint?.uomId ?? null,
    /** The matched product and its shelf life. */
    matchedTemplate: hint
      ? {
          id: hint.templateId,
          shelfLifeDays: hint.shelfLifeDays,
          frozenShelfLifeDays: hint.frozenShelfLifeDays,
        }
      : null,
    /** The chosen unit the template does not keep, waiting on the reader. */
    pendingUnitChoice,
    resolveUnitChoice,
    askIfDifferent,
    /**
     * The confirmed unit converts only by what one piece measures, and the form has not
     * said it in a unit that converts into the product's.
     */
    lacksPieceMeasure: (form: {
      uom_id?: string;
      weight?: unknown;
      weight_uom_id?: string;
    }): boolean =>
      form.uom_id === confirmedUomId &&
      promptFor(form.uom_id)?.conversion === "needsPieceMeasure" &&
      !(
        Number(form.weight) > 0 &&
        findUom(uomCategories, form.weight_uom_id)?.category_id ===
          findUom(uomCategories, hint?.uomId)?.category_id
      ),
    /** A differing unit, confirmed or not. */
    isDifferentFromTemplate: (uomId: string | undefined): boolean =>
      Boolean(promptFor(uomId)),
    /**
     * Whether the save sends the confirmation flag: a differing unit already confirmed.
     */
    isConfirmedChoice: (uomId: string | undefined): boolean =>
      Boolean(uomId) && Boolean(promptFor(uomId)) && uomId === confirmedUomId,
  };
}

/**
 * The save a unit question interrupted. A press that raises the question registers it
 * with `rememberQuestion`; confirming it, or declining a unit of the same measure,
 * runs `submit` again. A question raised by the picker is not registered, so
 * answering it saves nothing.
 */
export function useSaveAfterUnitAnswer(
  pendingUnitChoice: PendingUnitChoice | null,
  resolveUnitChoice: (confirmed: boolean) => void,
  submit: () => void,
) {
  const questionFromSaveRef = useRef<PendingUnitChoice | null>(null);
  const [resumeTick, setResumeTick] = useState(0);
  const resumedTickRef = useRef(0);

  useEffect(() => {
    if (resumeTick === resumedTickRef.current) return;
    resumedTickRef.current = resumeTick;
    submit();
  }, [resumeTick, submit]);

  const answerUnitChoice = useCallback(
    (confirmed: boolean) => {
      // Going back across measures changes what the amount says: that waits for
      // another press.
      const carriesSave =
        (confirmed || pendingUnitChoice?.conversion === "sameMeasure") &&
        questionFromSaveRef.current !== null &&
        questionFromSaveRef.current === pendingUnitChoice;
      questionFromSaveRef.current = null;
      resolveUnitChoice(confirmed);
      if (carriesSave) setResumeTick((tick) => tick + 1);
    },
    [pendingUnitChoice, resolveUnitChoice],
  );

  const rememberQuestion = useCallback((question: PendingUnitChoice | null) => {
    questionFromSaveRef.current = question;
  }, []);

  return { answerUnitChoice, rememberQuestion };
}

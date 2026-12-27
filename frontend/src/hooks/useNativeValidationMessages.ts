import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

function isField(target: EventTarget | null): target is Field {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

/** The sentence for the first rule the field breaks, or null when no rule here is one the browser words. */
function messageFor(field: Field, t: TFunction<"common">): string | null {
  const { validity } = field;
  if (validity.valueMissing) return t("nativeValidation.valueMissing");
  if (validity.typeMismatch) {
    return field instanceof HTMLInputElement && field.type === "email"
      ? t("nativeValidation.typeMismatchEmail")
      : t("nativeValidation.typeMismatchUrl");
  }
  if (field instanceof HTMLSelectElement) return null;
  if (validity.tooShort) {
    return t("nativeValidation.tooShort", { min: field.minLength });
  }
  if (validity.tooLong) {
    return t("nativeValidation.tooLong", { max: field.maxLength });
  }
  if (field instanceof HTMLInputElement) {
    if (validity.rangeUnderflow) {
      return t("nativeValidation.rangeUnderflow", { min: field.min });
    }
    if (validity.rangeOverflow) {
      return t("nativeValidation.rangeOverflow", { max: field.max });
    }
    if (validity.stepMismatch || validity.badInput) {
      return t("nativeValidation.badInput");
    }
    if (validity.patternMismatch) {
      return field.title || t("nativeValidation.patternMismatch");
    }
  }
  return null;
}

/**
 * Native validation bubbles speak the browser's language, not the app's, so the
 * message is replaced when a field reports invalid and released when it is
 * edited. One document-wide listener covers every form.
 */
export function useNativeValidationMessages(): void {
  const { t } = useTranslation("common");
  // Fields whose custom message is ours, so a screen's own is never touched. Kept
  // across language changes.
  const ours = useRef(new WeakSet<Field>());

  useEffect(() => {
    const onInvalid = (event: Event) => {
      const { target } = event;
      if (!isField(target) || target.validity.customError) return;
      const message = messageFor(target, t);
      if (!message) return;
      target.setCustomValidity(message);
      ours.current.add(target);
    };
    const release = (event: Event) => {
      const { target } = event;
      if (!isField(target) || !ours.current.has(target)) return;
      target.setCustomValidity("");
      ours.current.delete(target);
    };

    document.addEventListener("invalid", onInvalid, true);
    document.addEventListener("input", release, true);
    document.addEventListener("change", release, true);
    return () => {
      document.removeEventListener("invalid", onInvalid, true);
      document.removeEventListener("input", release, true);
      document.removeEventListener("change", release, true);
    };
  }, [t]);
}

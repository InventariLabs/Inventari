/** The one field-label look, for controls that place their own label. Sentence case on a phone. */
export const FIELD_LABEL_CLASS =
  "block text-xs font-medium uppercase tracking-wide text-on-secondary max-md:normal-case max-md:tracking-normal";

/** A form section heading; larger on a phone to stand above 12px labels. */
export const PHONE_FORM_SECTION_TITLE =
  "max-md:text-sm max-md:font-semibold max-md:normal-case max-md:tracking-normal max-md:text-on";

/**
 * Visual only: requiredness reaches screen readers through `required` or
 * `aria-required`, so never put ` *` in a label string.
 */
export function RequiredStar() {
  return (
    <span aria-hidden="true" className="text-red-600 dark:text-red-400 ml-1">
      *
    </span>
  );
}

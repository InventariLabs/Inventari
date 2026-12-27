/**
 * The one look a field label has.
 *
 * `Input`, `Select`, `NativeSelect`, `Textarea` and `DateInput` each render
 * their own label from these classes; anything that has to place a label
 * itself — a control that owns its layout, a group of options with no single
 * field to point at — imports it instead of retyping the string, which is how
 * one form ended up with two label styles and two label-to-field gaps. On a
 * phone it is in sentence case.
 */
export const FIELD_LABEL_CLASS =
  "block text-xs font-medium uppercase tracking-wide text-on-secondary max-md:normal-case max-md:tracking-normal";

/**
 * Added to the heading of a part of a form. On a phone the labels under it are
 * in sentence case at 12px, so the heading takes a title's size and weight to
 * stand above them.
 */
export const PHONE_FORM_SECTION_TITLE =
  "max-md:text-sm max-md:font-semibold max-md:normal-case max-md:tracking-normal max-md:text-on";

/**
 * The required-field star. Rendered inside the label but hidden from the
 * accessibility tree: requiredness travels via `required`/`aria-required` on
 * the control, so a screen reader says the field name and "required" — never
 * "star". Callers must not bake ` *` into the label string.
 */
export function RequiredStar() {
  return (
    <span aria-hidden="true" className="text-red-600 dark:text-red-400 ml-1">
      *
    </span>
  );
}

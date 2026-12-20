/** Something, an at sign, something: intranet addresses have no dot. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+$/;

/**
 * What an e-mail field says about itself before the form is sent, as a key of
 * the `auth` catalogue, or null. The browser's own bubble speaks the
 * browser's language, so a form that uses this carries `noValidate`.
 */
export function emailFieldError(
  value: string,
): "emailRequired" | "emailInvalid" | null {
  const address = value.trim();
  if (!address) return "emailRequired";
  return EMAIL_SHAPE.test(address) ? null : "emailInvalid";
}

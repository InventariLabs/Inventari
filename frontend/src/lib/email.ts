import type { TFunction } from "i18next";

/** Something, an at sign, something: intranet addresses have no dot. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+$/;

/**
 * What an e-mail field says about itself before the form is sent, or null. The
 * browser's own bubble speaks the browser's language, so a form that uses this
 * carries `noValidate`.
 */
export function emailFieldError(value: string, t: TFunction): string | null {
  const address = value.trim();
  if (!address) return t("auth:emailRequired");
  return EMAIL_SHAPE.test(address) ? null : t("auth:emailInvalid");
}

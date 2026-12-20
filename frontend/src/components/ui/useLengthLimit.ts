import { useTranslation } from "react-i18next";

/**
 * Below this a `maxLength` is the fixed length of a code (a currency, a label
 * prefix): reaching it completes the value, and there is nothing to say.
 */
const SAID_FROM = 20;

/**
 * What a text field says about its `maxLength`.
 *
 * A browser drops whatever goes past the limit of a typed or pasted text
 * without a word, so a field standing at its limit says so (`reached`). A
 * value set by the program can be longer than the limit, and is refused on
 * save: the field is marked for it (`over`).
 */
export function useLengthLimit(value: unknown, maxLength: number | undefined) {
  const { t } = useTranslation("common");
  if (
    typeof value !== "string" ||
    maxLength === undefined ||
    maxLength < SAID_FROM ||
    value.length < maxLength
  ) {
    return {};
  }
  return value.length > maxLength
    ? { over: t("common:lengthLimit.over", { max: maxLength }) }
    : { reached: t("common:lengthLimit.reached", { max: maxLength }) };
}

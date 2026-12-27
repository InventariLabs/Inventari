import { useTranslation } from "react-i18next";

/**
 * Below this, `maxLength` is a code's fixed length (currency, prefix): nothing to
 * say when reached.
 */
const SAID_FROM = 20;

/**
 * Says when a field reaches its `maxLength` (`reached`), as browsers drop excess
 * silently, and marks a longer programmatic value the save would refuse (`over`).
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

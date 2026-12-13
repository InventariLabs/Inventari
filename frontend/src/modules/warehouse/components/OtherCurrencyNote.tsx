import { useTranslation } from "react-i18next";
import { useDocumentCurrency } from "@/hooks/useDocumentCurrency";

/**
 * Says why a screen of documents shows money other than the organization's:
 * a document keeps the currency written on it, and nothing converts it.
 * Draws nothing while every amount is in the organization's own.
 */
export function OtherCurrencyNote({
  currencies,
  className,
}: {
  /** The currencies of the amounts on screen. */
  currencies: Array<string | null | undefined>;
  className?: string;
}) {
  const { t } = useTranslation("warehouse");
  // With no document to read it from, the answer is the organization's.
  const own = useDocumentCurrency();
  const others = [
    ...new Set(
      currencies.filter((code): code is string => !!code && code !== own),
    ),
  ];
  if (!own || others.length === 0) return null;
  return (
    <p className={className ?? "text-xs text-on-secondary"}>
      {t("value.otherCurrency", {
        currencies: others.join(", "),
        currency: own,
      })}
    </p>
  );
}

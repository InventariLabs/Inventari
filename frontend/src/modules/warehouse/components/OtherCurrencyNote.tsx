import { useTranslation } from "react-i18next";
import { useDocumentCurrency } from "@/hooks/useDocumentCurrency";

/**
 * Says why documents show money other than the organization's: a document keeps
 * the currency written on it, and nothing converts it. Draws nothing while
 * every amount is in the organization's own.
 */
export function OtherCurrencyNote({
  currencies,
  className,
}: {
  currencies: Array<string | null | undefined>;
  className?: string;
}) {
  const { t } = useTranslation("warehouse");
  // Called without a document's currency, so it answers with the
  // organization's.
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

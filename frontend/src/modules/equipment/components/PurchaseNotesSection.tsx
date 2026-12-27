import { useTranslation } from "react-i18next";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { DateInput } from "@/components/ui/DateInput";
import { Textarea } from "@/components/ui/Textarea";
import { formatNumberLocale } from "@/utils/formatters";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import type { EquipmentFormData } from "../pages/AddEquipmentPage";

interface PurchaseNotesSectionProps {
  form: EquipmentFormData;
  onSet: (field: keyof EquipmentFormData, value: string) => void;
}

export function PurchaseNotesSection({
  form,
  onSet,
}: PurchaseNotesSectionProps) {
  const { t } = useTranslation("equipment");
  const organizationCurrency = useOrganizationCurrency();

  // A price in a former currency is not converted. The field then names no
  // currency; the note below says the stored one and the one a new price is saved
  // in, as on the product's edit sheet.
  const formerPriceCurrency =
    form.currency &&
    form.purchase_price !== "" &&
    organizationCurrency &&
    form.currency !== organizationCurrency
      ? form.currency
      : null;
  const currencyDescriptionId = formerPriceCurrency
    ? "purchase-price-currency-hint"
    : "purchase-price-currency";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          {t("form.sections.purchase", "Purchase & Notes")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="field-row grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* The component's own label and in-control currency: a hand-rolled
          label or a sibling box misaligns the field with the date beside it. */}
          <div className="space-y-1.5">
            <Input
              id="purchase-price"
              label={t("form.fields.purchasePrice", "Purchase Price")}
              type="number"
              min="0"
              step="0.01"
              value={form.purchase_price}
              onChange={(e) => onSet("purchase_price", e.target.value)}
              placeholder={formatNumberLocale(0, 2)}
              aria-describedby={currencyDescriptionId}
              rightIcon={
                /* The currency is the number's unit, so a screen reader hears it. A
                former currency shows no symbol: the note names both. */
                formerPriceCurrency ? undefined : (
                  <span
                    id="purchase-price-currency"
                    className="text-sm font-semibold text-on-secondary"
                  >
                    {organizationCurrency}
                  </span>
                )
              }
            />
            {formerPriceCurrency && (
              <p
                id="purchase-price-currency-hint"
                data-field-note
                className="text-xs text-on-warning"
              >
                {t("form.fields.purchasePriceCurrencyHint", {
                  stored: formerPriceCurrency,
                  current: organizationCurrency,
                })}
              </p>
            )}
          </div>
          <DateInput
            id="purchase-date"
            label={t("form.fields.purchaseDate", "Purchase Date")}
            value={form.purchase_date}
            onChange={(value) => onSet("purchase_date", value)}
          />
        </div>

        <DateInput
          id="warranty-until"
          label={t("form.fields.warrantyUntil", "Warranty Until")}
          value={form.warranty_until}
          onChange={(value) => onSet("warranty_until", value)}
          presets={["plus1Year", "plus6Months", "plus3Months"]}
        />

        <Textarea
          label={t("form.sections.notes", "Notes")}
          id="notes"
          value={form.notes}
          onChange={(e) => onSet("notes", e.target.value)}
          rows={3}
          placeholder={t(
            "form.placeholders.notes",
            "Additional notes, assignment info…",
          )}
          className="w-full rounded-lg border border-border bg-surface-card text-on px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent-500 resize-none placeholder:text-on-muted"
        />
      </CardContent>
    </Card>
  );
}

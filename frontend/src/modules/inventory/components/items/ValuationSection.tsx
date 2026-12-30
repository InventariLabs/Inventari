import { useTranslation } from "react-i18next";
import { Coins, Loader2 } from "lucide-react";
import type { ProductTemplate } from "@/lib/api/productTemplates";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { useShowInventoryValue } from "@/modules/shared/hooks/useShowInventoryValue";
import { UnitPriceText } from "@/modules/shared/components/UnitPrice";
import { PHONE_FORM_SECTION_TITLE } from "@/components/ui/fieldLabel";
import { cn } from "@/lib/utils";
import { StatFigure } from "@/module-sdk";

interface ValuationSectionProps {
  template: ProductTemplate | null;
  isLoading: boolean;
  uomId: string | undefined;
  uomSymbol: string | undefined;
  hasTemplate: boolean;
}

/**
 * Stock value: the average rate of the cost layers on hand. A profile without
 * `show_inventory_value` keeps no ledger to read it from, so the section is absent. The
 * product's purchase price is a field and follows the field rules.
 */
export function ValuationSection({
  template,
  isLoading,
  uomId,
  uomSymbol,
  hasTemplate,
}: ValuationSectionProps) {
  const { t } = useTranslation("items");
  const currency = useOrganizationCurrency();
  const showInventoryValue = useShowInventoryValue();

  if (!hasTemplate || !showInventoryValue) return null;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 border-b pb-2">
        <Coins size={14} className="text-on-muted" />
        <h3
          className={cn(
            "text-[10px] font-medium uppercase tracking-wider text-on-secondary",
            PHONE_FORM_SECTION_TITLE,
          )}
        >
          {t("valuation.title", { defaultValue: "Valuation" })}
        </h3>
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 text-sm text-on-muted">
          <Loader2 size={14} className="animate-spin" />
          <span>{t("valuation.loading", { defaultValue: "Loading..." })}</span>
        </div>
      ) : template?.current_valuation_rate != null ? (
        <div className="flex items-center justify-between p-3 bg-surface-card border border-border rounded-xl">
          <div>
            <p className="text-xs font-medium text-on-secondary">
              {t("valuation.currentRate", {
                defaultValue: "Average cost of layers on hand",
              })}
            </p>
            <p className="text-[10px] text-on-muted mt-0.5">
              {t("valuation.rateDescription", {
                defaultValue:
                  "Stock value is FIFO; this is the average of the cost layers still on hand.",
              })}
            </p>
          </div>
          <StatFigure className="text-right">
            <UnitPriceText
              amount={template.current_valuation_rate}
              currency={currency}
              uomId={uomId}
              uomSymbol={uomSymbol}
              unitClassName="text-xs font-normal text-on-muted"
            />
          </StatFigure>
        </div>
      ) : (
        <p className="text-xs text-on-muted">
          {t("valuation.noRate", {
            defaultValue:
              "No cost layers yet — receive stock with a price to build one.",
          })}
        </p>
      )}
    </div>
  );
}

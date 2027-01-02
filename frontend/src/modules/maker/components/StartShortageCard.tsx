import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PackagePlus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useCanWrite } from "@/hooks/useCanWrite";
import { AddIngredientStockSheet } from "@/modules/maker/components/RecipeShortageNotice";
import { AddShortfallButton } from "@/modules/maker/components/RunCost";
import { useMakerSettings } from "@/modules/maker/hooks/useRecipes";
import { heldText } from "@/modules/maker/lib/heldText";
import { quantityText } from "@/modules/maker/lib/quantityText";
import { readableQty } from "@/modules/maker/lib/readableQty";
import type { StartForm, StartKind } from "@/modules/maker/hooks/useStartForm";

/** What a shortage means for each way of saving. */
const SHORT_NOTE = {
  started: "start.canStart",
  planned: "start.canPlan",
  // It is already made: what is short is put up for a count.
  made: "create.needs.shortMade",
} as const satisfies Record<StartKind, string>;

/**
 * What the records do not cover. It warns and stops nothing: the start takes
 * what there is, and the person can enter what is on the shelf.
 */
export function StartShortageCard({ form }: { form: StartForm }) {
  const { t } = useTranslation("maker");
  const canAddStock = useCanWrite("items");
  const { data: settings } = useMakerSettings();
  const [adding, setAdding] = useState(false);
  const short = (form.preview.data?.ingredients ?? []).filter(
    (each) => Number(each.shortage) > 0,
  );
  if (short.length === 0) return null;
  const planned = form.kind === "planned";
  // Where a shortage refuses a plan, nothing promises that it can be made.
  const refused = planned && settings?.create_on_shortage_strategy === "BLOCK";
  return (
    <Card className="space-y-3 p-4" data-testid="maker-start-shortage">
      <h2 className="text-sm font-semibold text-on">
        {t("start.missingTitle")}
      </h2>
      <ul className="space-y-1 text-sm text-on">
        {short.map((each) => {
          const shown = readableQty(each.shortage, each.uom_symbol);
          const held = heldText(t, each);
          return (
            <li
              key={each.child_template_id}
              className="flex flex-wrap justify-between gap-x-3"
            >
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {each.child_template_name ?? t("create.needs.unnamed")}
              </span>
              <span className="shrink-0 font-medium tabular-nums">
                {quantityText(t, shown.qty, shown.symbol)}
              </span>
              {held && (
                <span className="basis-full text-xs text-on-warning">
                  {held}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {!refused && (
        <p className="text-xs text-on-muted">{t(SHORT_NOTE[form.kind])}</p>
      )}
      {canAddStock && (
        <Button
          variant="outline"
          className="w-full"
          leftIcon={<PackagePlus size={16} />}
          onClick={() => setAdding(true)}
          data-testid="maker-start-add-stock"
        >
          {t("shortage.addStock")}
        </Button>
      )}
      {planned && form.payload && (
        <AddShortfallButton short={short} payload={form.payload} />
      )}
      {adding && (
        <AddIngredientStockSheet
          items={short}
          onClose={() => setAdding(false)}
        />
      )}
    </Card>
  );
}

import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { unitLabel } from "@/lib/i18nHelpers";
import type { PendingUnitChoice } from "@/modules/inventory/hooks/useItemForm";

interface Props {
  /** The chosen unit the matched template does not keep, waiting on the reader. */
  choice: PendingUnitChoice;
  /** The reader's answer: `true` keeps the chosen unit, `false` reverts. */
  onResolve: (confirmed: boolean) => void;
}

/**
 * "This product is kept in kilograms: enter it in grams anyway?" A quantity in another
 * unit is converted into the template's on saving, so a picker left on grams would turn
 * 2 kg into 2 g; the server refuses it unless confirmed, and records the choice. Asked
 * here, it is not an unexplained refusal after the save.
 */
export function UnitChoiceDialog({ choice, onResolve }: Props) {
  const { t } = useTranslation(["items", "common"]);
  const templateUnit = unitLabel(t, choice.template.uomSymbol);
  const chosenUnit = unitLabel(t, choice.chosenSymbol);

  return (
    <ConfirmDialog
      open
      title={t("items:unitChoice.title", {
        product: choice.template.productName,
      })}
      message={t("items:unitChoice.message", {
        product: choice.template.productName,
        template_unit: templateUnit,
        chosen_unit: chosenUnit,
      })}
      confirmLabel={t("items:unitChoice.keepChosen", { unit: chosenUnit })}
      cancelLabel={t("items:unitChoice.keepTemplate", { unit: templateUnit })}
      variant="warning"
      onConfirm={() => onResolve(true)}
      onCancel={() => onResolve(false)}
    />
  );
}

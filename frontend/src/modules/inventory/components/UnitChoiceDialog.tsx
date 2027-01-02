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

/** The dialog's words for each thing saving can do with the chosen unit. */
const WORDS = {
  sameMeasure: ["items:unitChoice.title", "items:unitChoice.message"],
  byPiece: ["items:unitChoice.title", "items:unitChoice.message"],
  needsPieceMeasure: [
    "items:unitChoice.title",
    "items:unitChoice.messageNeedsPieceMeasure",
  ],
  refused: ["items:unitChoice.titleRefused", "items:unitChoice.messageRefused"],
} as const;

/**
 * "This product is kept in kilograms: enter it in grams anyway?" A quantity in another
 * unit is converted into the template's on saving, so a picker left on grams would turn
 * 2 kg into 2 g; the server refuses it unless confirmed, and records the choice. Asked
 * here, it is not an unexplained refusal after the save. A unit that saving cannot
 * convert is not offered: the only answer left is the product's own.
 */
export function UnitChoiceDialog({ choice, onResolve }: Props) {
  const { t } = useTranslation(["items", "common"]);
  const templateUnit = unitLabel(t, choice.template.uomSymbol);
  const chosenUnit = unitLabel(t, choice.chosenSymbol);
  const [title, message] = WORDS[choice.conversion];
  const values = {
    product: choice.template.productName,
    template_unit: templateUnit,
    chosen_unit: chosenUnit,
  };

  return (
    <ConfirmDialog
      open
      title={t(title, values)}
      message={t(message, values)}
      confirmLabel={t("items:unitChoice.keepChosen", { unit: chosenUnit })}
      cancelLabel={t("items:unitChoice.keepTemplate", { unit: templateUnit })}
      hideConfirm={choice.conversion === "refused"}
      variant="warning"
      onConfirm={() => onResolve(true)}
      onCancel={() => onResolve(false)}
    />
  );
}

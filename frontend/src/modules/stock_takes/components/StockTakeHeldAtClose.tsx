import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChoiceGroup, ConfirmDialog } from "@/module-sdk";
import { heldAtCloseLine } from "@/modules/stock_takes/awayText";
import type { useShelfCounting } from "@/modules/stock_takes/hooks/useShelfCounting";
import type { StockTakeItem } from "@/modules/stock_takes/types/stock-takes";

interface Props {
  counting: ReturnType<typeof useShelfCounting>;
  lines: StockTakeItem[];
}

/**
 * The question a location cannot be closed without: documents reserve goods
 * there that the count falls short of, and only the person at the shelf knows
 * where they are. Nothing is written until it is answered; one answer covers
 * the rows named, and somebody with two answers counts those rows instead.
 */
export default function StockTakeHeldAtClose({ counting, lines }: Props) {
  const { t } = useTranslation(["stock_takes"]);
  const { heldAtClose, closeMutation, dismissHeldAtClose } = counting;
  const [answer, setAnswer] = useState("");
  useEffect(() => setAnswer(""), [heldAtClose]);

  // Awaited by the dialog, so a failure stays with the question still open.
  const closeWithAnswer = async () => {
    if (!heldAtClose) return;
    const closed = await closeMutation.mutateAsync({
      locationId: heldAtClose.shelfId,
      heldCounted: answer === "counted",
    });
    dismissHeldAtClose();
    heldAtClose.onClosed(closed);
  };

  return (
    <ConfirmDialog
      open={heldAtClose !== null}
      title={t("heldAtClose.title")}
      message={t("heldAtClose.message", {
        location: heldAtClose?.location ?? "",
      })}
      confirmLabel={t("shelf.closeConfirm")}
      confirmDisabled={answer === ""}
      missing={answer === "" ? [t("heldAtClose.where")] : []}
      errorFallback={t("errors.saveFailed")}
      onConfirm={closeWithAnswer}
      onCancel={dismissHeldAtClose}
    >
      <ul className="max-h-40 list-disc space-y-1 overflow-y-auto pl-5 text-sm text-on">
        {(heldAtClose?.rows ?? []).map((row, index) => (
          <li key={index} className="break-words">
            {heldAtCloseLine(t, row, lines)}
          </li>
        ))}
      </ul>
      <ChoiceGroup
        label={t("heldAtClose.where")}
        required
        layout="grid2"
        options={[
          {
            id: "setAside",
            label: t("heldAtClose.setAside"),
            description: t("heldAtClose.setAsideMeans"),
          },
          {
            id: "counted",
            label: t("heldAtClose.notSetAside"),
            description: t("heldAtClose.notSetAsideMeans"),
          },
        ]}
        value={answer}
        onChange={setAnswer}
      />
      <p className="text-xs text-on-muted">{t("heldAtClose.differs")}</p>
    </ConfirmDialog>
  );
}

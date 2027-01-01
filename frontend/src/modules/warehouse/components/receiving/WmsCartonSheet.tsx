import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { DateInput } from "@/components/ui/DateInput";
import { Input } from "@/components/ui/Input";
import { Sheet, SheetActions, SheetBody } from "@/components/ui/Sheet";
import { unitLabel } from "@/lib/i18nHelpers";
import { formatQuantityValue } from "@/utils/formatters";
import type {
  WmsReceiveLine,
  WmsReceiveScanResult,
  WmsReceiveTracking,
} from "@/modules/warehouse/api/documents_receiving";

interface Props {
  /** The `carton_code` answer: the code and what it said of the goods. */
  carton: WmsReceiveScanResult;
  lines: WmsReceiveLine[];
  /** The line the carton belongs to, and the lot and date to book under. */
  onPick: (line: WmsReceiveLine, tracking?: WmsReceiveTracking) => void;
  onCancel: () => void;
}

/**
 * A carton's code names no product, so the person says which line the pack is
 * of; the count sheet then takes the quantity. The code's lot and date are
 * shown to be checked, and travel with that count.
 */
export default function WmsCartonSheet({
  carton,
  lines,
  onPick,
  onCancel,
}: Props) {
  const { t } = useTranslation(["warehouse", "common"]);
  const [lot, setLot] = useState(carton.lot_name ?? "");
  const [expiry, setExpiry] = useState(carton.expiry_date ?? "");

  const pick = (line: WmsReceiveLine) => {
    const batch = lot.trim();
    onPick(
      line,
      batch || expiry
        ? {
            ...(batch && { batch_number: batch }),
            ...(expiry && { expiry_date: expiry }),
          }
        : undefined,
    );
  };

  return (
    <Sheet
      open
      onClose={onCancel}
      zIndex="modal-nested"
      maxWidth="md"
      aria-label={t("receiving.carton.title")}
    >
      <SheetBody className="space-y-3 p-5">
        <h3 className="text-base font-semibold text-on">
          {t("receiving.carton.title")}
        </h3>
        <p className="text-sm text-on-secondary [overflow-wrap:anywhere]">
          {t("receive.cartonCode", { code: carton.code })}
        </p>
        {carton.lot_unclear && !lot && (
          <p className="text-sm text-on-warning">{t("receive.lotUnclear")}</p>
        )}
        <Input
          label={t("receiving.lotExpiry.lot")}
          value={lot}
          maxLength={100}
          onChange={(event) => setLot(event.target.value)}
        />
        <DateInput
          label={t("receiving.lotExpiry.expiry")}
          value={expiry}
          onChange={setExpiry}
        />
        <ul className="space-y-2">
          {lines
            .filter((line) => line.status !== "skipped")
            .map((line) => (
              <li key={line.id}>
                <Button
                  saves
                  type="button"
                  variant="outline"
                  size="row"
                  className="w-full justify-between gap-3 text-left"
                  onClick={() => pick(line)}
                >
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {line.product_name}
                  </span>
                  <span className="shrink-0 text-xs text-on-secondary tabular-nums">
                    {formatQuantityValue(line.received_quantity)}/
                    {formatQuantityValue(line.expected_quantity)}{" "}
                    {unitLabel(t, line.uom_symbol)}
                  </span>
                </Button>
              </li>
            ))}
        </ul>
        <SheetActions className="mt-3.5 md:mt-5">
          <Button variant="ghost" onClick={onCancel}>
            {t("common:form.cancel")}
          </Button>
        </SheetActions>
      </SheetBody>
    </Sheet>
  );
}

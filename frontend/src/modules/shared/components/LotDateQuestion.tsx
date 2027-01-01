import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { Sheet, SheetActions, SheetBody } from "@/components/ui/Sheet";
import { formatDate } from "@/utils/formatters";

interface Props {
  product: string;
  lotName: string;
  /** The date the lot is on record with. */
  known: string;
  /** The date the new goods state. */
  stated: string;
  isLoading?: boolean;
  serverError?: string | null;
  /**
   * "modal" over a page, "modal-nested" over the receiving sheet, "confirm"
   * over the form a scan opens.
   */
  zIndex?: "modal" | "modal-nested" | "confirm";
  onChoose: (chosen: string, rejected: string) => void;
  onCancel: () => void;
}

/**
 * One lot, two expiry dates: the pack was misread or the record is wrong, and
 * only the person holding the goods can say which.
 */
export default function LotDateQuestion({
  product,
  lotName,
  known,
  stated,
  isLoading = false,
  serverError,
  zIndex = "modal-nested",
  onChoose,
  onCancel,
}: Props) {
  const { t } = useTranslation(["items", "common"]);
  const titleRef = useRef<HTMLHeadingElement>(null);
  // Neither date is the default, so the focus starts on the question, not on a
  // button a stray Enter would press.
  useEffect(() => titleRef.current?.focus(), []);

  return (
    <Sheet
      open
      onClose={onCancel}
      dismissible={!isLoading}
      zIndex={zIndex}
      maxWidth="md"
      aria-label={t("lotDate.title")}
    >
      <SheetBody className="p-5">
        <h3
          ref={titleRef}
          tabIndex={-1}
          className="text-base font-semibold text-on outline-none"
        >
          {t("lotDate.title")}
        </h3>
        <p className="mt-1 text-sm text-on-secondary [overflow-wrap:anywhere]">
          {t("lotDate.message", {
            lot: lotName,
            product,
            known: formatDate(known),
            stated: formatDate(stated),
          })}
        </p>

        {serverError && (
          <p
            role="alert"
            className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-on-danger"
          >
            {serverError}
          </p>
        )}

        <div className="mt-4 flex flex-col gap-2">
          <Button
            variant="outline"
            size="lg"
            disabled={isLoading}
            onClick={() => onChoose(known, stated)}
          >
            {t("lotDate.keep", { date: formatDate(known) })}
          </Button>
          <Button
            variant="outline"
            size="lg"
            disabled={isLoading}
            onClick={() => onChoose(stated, known)}
          >
            {t("lotDate.change", { date: formatDate(stated) })}
          </Button>
        </div>

        <SheetActions className="mt-3.5 md:mt-5">
          <Button variant="ghost" onClick={onCancel} disabled={isLoading}>
            {t("common:form.cancel")}
          </Button>
        </SheetActions>
      </SheetBody>
    </Sheet>
  );
}

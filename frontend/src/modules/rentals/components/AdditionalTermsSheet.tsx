import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  Button,
  DiscardDraftDialog,
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
  useDiscardGuard,
} from "@/module-sdk";

import { rentalsApi, type Booking } from "../api/rentals";
import { useBookingWrite } from "../hooks/useRentals";
import { TermsEditor } from "./TermsEditor";

/** Points added to this one agreement, after the company's terms. */
export function AdditionalTermsSheet({
  booking,
  initial,
  onClose,
}: {
  booking: Booking;
  initial: string;
  onClose: () => void;
}) {
  const { t } = useTranslation("rentals");
  const [draft, setDraft] = useState<string | null>(null);
  const save = useBookingWrite((body: string) =>
    rentalsApi.setAdditionalTerms(booking.id, body),
  );
  const discard = useDiscardGuard(
    draft !== null,
    onClose,
    t("papers.additional"),
  );
  return (
    <Sheet
      open
      onClose={discard.requestClose}
      maxWidth="2xl"
      aria-label={t("papers.additional")}
    >
      <SheetHeader
        title={t("papers.additional")}
        onClose={discard.requestClose}
      />
      <SheetBody className="p-5">
        <TermsEditor
          label={t("papers.additional")}
          initial={initial}
          onChange={setDraft}
        />
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button
            type="button"
            variant="outline"
            onClick={discard.requestClose}
          >
            {t("form.cancel")}
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={draft === null}
            isLoading={save.isPending}
            onClick={() =>
              save.mutate(draft ?? initial, { onSuccess: onClose })
            }
          >
            {t("price.save")}
          </Button>
        </SheetActions>
      </SheetFooter>
      <DiscardDraftDialog {...discard.dialogProps} />
    </Sheet>
  );
}

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { ClipboardPaste } from "lucide-react";

import { Button, useCanWrite } from "@/module-sdk";

import type { OrderDraft } from "../api/sales";
import { useDraftInputs } from "../hooks/useSales";
import { MessageSheet } from "./MessageSheet";

/**
 * The customer card's heading on the new order, with the way to draft it from a
 * message. Without a connection that can read one there is no button.
 */
export function MessageEntry({
  partnerId,
  onDraft,
}: {
  partnerId: string;
  onDraft: (draft: OrderDraft) => void;
}) {
  const { t } = useTranslation("sales");
  const canWrite = useCanWrite("sales");
  const inputs = useDraftInputs();
  const canDraft = canWrite && (inputs.text || inputs.photo);
  const [params] = useSearchParams();
  // A link from the Start screen ("from a message") opens the sheet at once.
  const [open, setOpen] = useState(params.get("from_message") === "1");
  /** Who the last message read says is ordering, and whom that matched. */
  const [sender, setSender] = useState<OrderDraft | null>(null);
  // Said aloud while the customer chosen is not the one the message names.
  const otherSender =
    (!partnerId || sender?.partner_id) && sender?.partner_id !== partnerId
      ? sender?.customer_name
      : null;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-sm md:text-base font-semibold">
          {t("new.customer")}
        </h2>
        {canDraft ? (
          <Button variant="outline" onClick={() => setOpen(true)}>
            <ClipboardPaste className="mr-1.5 h-4 w-4" />
            {t("message.button")}
          </Button>
        ) : null}
      </div>
      {otherSender ? (
        <p className="m-0 text-sm text-on-warning">
          {t("new.sender", { name: otherSender })}
        </p>
      ) : null}
      {open && canDraft ? (
        <MessageSheet
          text={inputs.text}
          photo={inputs.photo}
          onDraft={(draft) => {
            setSender(draft);
            onDraft(draft);
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

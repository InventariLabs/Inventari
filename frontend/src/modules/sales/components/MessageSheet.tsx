import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Camera } from "lucide-react";

import {
  Button,
  DiscardDraftDialog,
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
  Textarea,
  useDiscardGuard,
} from "@/module-sdk";

import type { OrderDraft } from "../api/sales";
import { useDraftOrder } from "../hooks/useSales";

/**
 * A customer's message pasted, or their list photographed, to be read into the
 * new order. Each input is offered only when a connection can read it.
 */
export function MessageSheet({
  text,
  photo,
  onDraft,
  onClose,
}: {
  text: boolean;
  photo: boolean;
  onDraft: (draft: OrderDraft) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("sales");
  const [message, setMessage] = useState("");
  const draft = useDraftOrder();
  const fileInput = useRef<HTMLInputElement>(null);
  const discard = useDiscardGuard(
    message.trim() !== "",
    onClose,
    t("message.title"),
  );

  const read = (input: { text: string } | { photo: File }) =>
    draft.mutate(input, {
      onSuccess: (result) => {
        onDraft(result);
        onClose();
      },
    });

  return (
    <>
      <Sheet
        open
        onClose={discard.requestClose}
        maxWidth="lg"
        aria-label={t("message.title")}
      >
        <SheetHeader
          title={t("message.title")}
          onClose={discard.requestClose}
        />
        <SheetBody className="flex flex-col gap-4 p-5">
          <p className="m-0 text-sm text-on-muted">{t("message.hint")}</p>
          {text ? (
            <Textarea
              label={t("message.text")}
              rows={8}
              value={message}
              maxLength={20000}
              onChange={(event) => setMessage(event.target.value)}
            />
          ) : null}
          {photo ? (
            <div>
              <Button
                variant="outline"
                disabled={draft.isPending}
                onClick={() => fileInput.current?.click()}
              >
                <Camera className="mr-1.5 h-4 w-4" />
                {t("message.photo")}
              </Button>
              <input
                ref={fileInput}
                type="file"
                accept="image/*"
                className="hidden"
                aria-label={t("message.photo")}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  // The same file may be picked again after a failed reading.
                  event.target.value = "";
                  if (file) read({ photo: file });
                }}
              />
            </div>
          ) : null}
          {draft.isPending ? (
            <p role="status" className="m-0 text-sm text-on-muted">
              {t("message.reading")}
            </p>
          ) : null}
        </SheetBody>
        {text ? (
          <SheetFooter>
            <SheetActions>
              <Button variant="outline" onClick={discard.requestClose}>
                {t("common.cancel")}
              </Button>
              <Button
                variant="primary"
                disabled={!message.trim()}
                isLoading={draft.isPending}
                onClick={() => read({ text: message.trim() })}
              >
                {t("message.read")}
              </Button>
            </SheetActions>
          </SheetFooter>
        ) : null}
      </Sheet>
      <DiscardDraftDialog {...discard.dialogProps} />
    </>
  );
}

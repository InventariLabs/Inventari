import { useImperativeHandle, useState, type Ref } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useReverseProduction } from "@/modules/maker/hooks/useProduction";
import type { RunActionHandle } from "@/modules/maker/lib/runActionHandle";

/**
 * The question behind undoing a completed run. The run stays on record: the
 * ingredients return to where they were taken from and the output leaves its
 * location.
 */
export function ReverseRunAction({
  orderId,
  handle,
}: {
  orderId: string;
  handle: Ref<RunActionHandle>;
}) {
  const { t } = useTranslation("maker");
  const [asking, setAsking] = useState(false);
  const reverse = useReverseProduction();

  useImperativeHandle(handle, () => ({ open: () => setAsking(true) }));

  return (
    <ConfirmDialog
      open={asking}
      title={t("detail.reverseConfirm.title")}
      message={t("detail.reverseConfirm.description")}
      confirmLabel={t("detail.reverseConfirm.confirm")}
      cancelLabel={t("create.cancel")}
      variant="danger"
      // The refusal names why (what the run made has been used) and shows
      // inside the dialog; the fallback is for a failure without a sentence
      // of its own.
      errorFallback={t("detail.reverseFailed")}
      onConfirm={async () => {
        await reverse.mutateAsync(orderId);
        setAsking(false);
        toast.success(t("detail.reverseSuccess"));
      }}
      onCancel={() => setAsking(false)}
    />
  );
}

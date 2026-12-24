import { useState } from "react";
import { useTranslation } from "react-i18next";
import i18next from "i18next";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/Button";
import type { PageAction } from "@/module-sdk";
import { runWithToast } from "@/lib/api/runWithToast";
import { downloadBlob } from "@/utils/helpers";
import { documentsPickingApi } from "@/modules/warehouse/api/documents_picking";

interface PickList {
  /** The dispatch the list is for; for a session, any document of it. */
  documentId: string;
  /** The session whose lines, in the screen's order, the list prints. */
  sessionId?: string;
  /** The number the file is named after. */
  number: string;
}

/** The paper pick list as an action: the lines in the order they are walked,
 * the shelf first. */
export function usePickListAction({
  documentId,
  sessionId,
  number,
}: PickList): PageAction {
  const { t } = useTranslation("warehouse");
  const [pending, setPending] = useState(false);

  const print = async () => {
    setPending(true);
    await runWithToast(
      async () => {
        const lang = i18next.language || "en";
        const blob = sessionId
          ? await documentsPickingApi.sessionPickListPdf(
              documentId,
              sessionId,
              lang,
            )
          : await documentsPickingApi.dispatchPickListPdf(documentId, lang);
        downloadBlob(blob, `pick_list_${number.replace(/[/\s]/g, "-")}.pdf`);
      },
      { errorFallback: t("picking.print_list_failed") },
    );
    setPending(false);
  };

  return {
    id: "print-list",
    label: t("picking.print_list"),
    icon: <Printer size={15} />,
    variant: "outline",
    isLoading: pending,
    onSelect: () => void print(),
  };
}

/** The pick list in a corner of the full-screen picking sheet. */
export function PickListButton(props: PickList) {
  const { label, isLoading, onSelect } = usePickListAction(props);
  return (
    <Button
      variant="ghost"
      size="icon"
      isLoading={isLoading}
      onClick={onSelect}
      aria-label={label}
      title={label}
    >
      <Printer size={18} />
    </Button>
  );
}

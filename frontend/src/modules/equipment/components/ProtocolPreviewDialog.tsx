import { useTranslation } from "react-i18next";
import { Download } from "lucide-react";

import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";

interface Props {
  html: string | null;
  onClose: () => void;
  onDownloadPdf: () => void;
  downloading?: boolean;
}

/**
 * The sheet's 2 cm margins are a third of a phone frame. Screen only: the PDF
 * and the stored layout keep theirs.
 */
const PHONE_MARGINS =
  "<style>@media screen and (max-width: 600px) { body { padding: 12px; } }</style>";

/**
 * The handover protocol in `sandbox=""` (no scripts, forms or same-origin), as
 * in `TemplatePreviewFrame`. The HTML is an admin-editable layout, and a blob
 * URL in a tab would run it as the application, able to use the session. No
 * Print button: `contentWindow.print()` needs that reach, so paper goes via PDF.
 */
export function ProtocolPreviewDialog({
  html,
  onClose,
  onDownloadPdf,
  downloading = false,
}: Props) {
  const { t } = useTranslation(["equipment", "common"]);

  return (
    <Dialog open={html !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-full max-w-3xl max-h-[90dvh] flex flex-col gap-0 p-0 overflow-hidden">
        <DialogHeader className="p-4 pb-3">
          <DialogTitle>
            {t("equipment:protocol.preview_html", "Print preview")}
          </DialogTitle>
          <DialogDescription>
            {t(
              "equipment:protocol.preview_hint",
              "Use the PDF download for a copy to print or send.",
            )}
          </DialogDescription>
        </DialogHeader>
        <iframe
          srcDoc={html === null ? "" : html + PHONE_MARGINS}
          title={t("equipment:protocol.preview_html", "Print preview")}
          className="w-full flex-1 min-h-[60vh] border-0 bg-white"
          sandbox=""
        />
        <DialogFooter className="p-4">
          <Button type="button" variant="outline" onClick={onClose}>
            {t("common:actions.close")}
          </Button>
          <Button
            type="button"
            leftIcon={<Download size={16} />}
            isLoading={downloading}
            onClick={onDownloadPdf}
          >
            {t("equipment:protocol.download_pdf", "Download PDF")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

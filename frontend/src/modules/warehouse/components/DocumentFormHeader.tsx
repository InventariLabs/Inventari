import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { StaleEditNotice, type EditConflict } from "@/module-sdk";

interface DocumentFormHeaderProps {
  isEdit: boolean;
  docType: string;
  onClose: () => void;
  /** Said under the title, which stays in view while the form scrolls. */
  conflict?: EditConflict;
}

export function DocumentFormHeader({
  isEdit,
  docType,
  onClose,
  conflict,
}: DocumentFormHeaderProps) {
  const { t } = useTranslation("warehouse");

  return (
    <div className="flex-shrink-0 space-y-3 border-b border-border p-4 sm:p-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="font-semibold text-on">
            {isEdit ? t("form.editTitle") : t("form.createTitle")}
          </h2>
          <p className="text-xs text-on-secondary mt-0.5 hidden sm:block">
            {t(
              `picker.${{ IN: "receiveSubtitle", OUT: "dispatchSubtitle", INT: "transferSubtitle", INTERNAL_IN: "internalReceiptSubtitle", INTERNAL_OUT: "internalIssueSubtitle", CORRECTION: "correctionSubtitle", SCRAP: "scrapSubtitle" }[docType] ?? "receiveSubtitle"}` as string,
            )}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label={t("common:actions.close")}
        >
          <X size={18} />
        </Button>
      </div>
      {conflict && (
        <StaleEditNotice
          conflict={conflict}
          message={t("errors.changedMeanwhile")}
        />
      )}
    </div>
  );
}

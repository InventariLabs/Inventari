import { useTranslation } from "react-i18next";
import { FileDown, FileUp } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Sheet, SheetBody } from "@/components/ui/Sheet";
import { useExportPreparing } from "@/modules/shared/lib/exportProgress";

interface AssetMobileActionsSheetProps {
  open: boolean;
  /** Import changes the register, so a reader is not offered it. */
  canWrite: boolean;
  /** Export needs `items:read`; the endpoint refuses the account without it. */
  /** Why Export is off, or null when it is on. */
  exportDisabledReason: string | null;
  onClose: () => void;
  onImport: () => void;
  onExport: () => void;
}

/**
 * The asset list's secondary verbs at phone width.
 *
 * The bar keeps one "more" button and "Add asset", as the product list does:
 * three labelled buttons stacked above the search, or two bare icons beside
 * the one action that writes, left the header unlike the rest of the
 * application. Export stays for a reader; Import goes with `equipment:write`,
 * the same key the endpoint asks for.
 */
export function AssetMobileActionsSheet({
  open,
  canWrite,
  exportDisabledReason,
  onClose,
  onImport,
  onExport,
}: AssetMobileActionsSheetProps) {
  const { t } = useTranslation("equipment");
  const exporting = useExportPreparing("eq-export");

  return (
    <Sheet
      open={open}
      onClose={onClose}
      aria-label={t("common:actions.more", { defaultValue: "More actions" })}
    >
      <SheetBody className="flex flex-col gap-2 p-2">
        {canWrite && (
          <Button
            variant="outline"
            onClick={() => {
              onClose();
              onImport();
            }}
            leftIcon={<FileUp size={16} />}
            className="w-full justify-start"
          >
            {t("import.button", "Import")}
          </Button>
        )}
        <Button
          variant="outline"
          onClick={() => {
            onClose();
            onExport();
          }}
          disabled={exportDisabledReason !== null}
          isLoading={exporting}
          leftIcon={<FileDown size={16} />}
          className="w-full justify-start"
        >
          {t("common:actions.export")}
        </Button>
        {exportDisabledReason !== null && (
          <p className="text-sm text-on-muted">{exportDisabledReason}</p>
        )}
      </SheetBody>
    </Sheet>
  );
}

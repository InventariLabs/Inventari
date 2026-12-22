import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Plus, FileDown, FileUp, MoreVertical } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { useHasPermission } from "@/module-sdk";
import { useExportPreparing } from "@/modules/shared/lib/exportProgress";
import { AssetMobileActionsSheet } from "@/modules/equipment/components/AssetMobileActionsSheet";

interface AssetListHeaderActionsProps {
  canWrite: boolean;
  /** No asset is registered: the file would hold its header row alone. */
  registerEmpty: boolean;
  onExport: () => void;
  onImport: () => void;
}

/**
 * The asset list's header: Import, Export and "Add asset", the order and the
 * phone shape the product list already uses. Below `sm:` Import and Export
 * fold into one "more" sheet so the header carries one menu and one action
 * instead of two bare icons.
 *
 * Export stays for a reader: it downloads what this account is already
 * reading. Import and Add do not: a reader must not fill either one to the end
 * and meet the refusal on submit. Export itself is disabled, with the reason,
 * for an account the endpoint would refuse.
 */
export function AssetListHeaderActions({
  canWrite,
  registerEmpty,
  onExport,
  onImport,
}: AssetListHeaderActionsProps) {
  const { t } = useTranslation("equipment");
  // The export runs through the Core items export, which checks `items:read`.
  const mayExport = useHasPermission("items:read");
  const disabledReason = !mayExport
    ? t("list.export_needs_read")
    : registerEmpty
      ? t("list.export_nothing")
      : null;
  const canExport = disabledReason === null;
  const exporting = useExportPreparing("eq-export");
  const [showMobileActions, setShowMobileActions] = useState(false);

  return (
    <div className="flex items-center justify-end gap-2 ml-auto min-w-0">
      <Button
        variant="ghost"
        size="icon"
        onClick={() => setShowMobileActions(true)}
        className="sm:hidden"
        aria-label={t("common:actions.more", { defaultValue: "More" })}
      >
        <MoreVertical size={16} />
      </Button>
      {canWrite && (
        <Button
          variant="outline"
          leftIcon={<FileUp size={16} />}
          onClick={onImport}
          className="hidden sm:inline-flex"
        >
          {t("import.button", "Import")}
        </Button>
      )}
      {/* A disabled button takes no pointer events, so the reason rides on
          the wrapper. */}
      <span
        title={disabledReason ?? t("common:actions.export")}
        className="hidden sm:inline-flex"
      >
        <Button
          variant="outline"
          leftIcon={<FileDown size={16} />}
          onClick={onExport}
          disabled={!canExport}
          isLoading={exporting}
          aria-label={t("common:actions.export")}
          aria-describedby={
            canExport ? undefined : "asset-export-disabled-reason"
          }
        >
          {t("common:actions.export")}
        </Button>
        {!canExport && (
          <span id="asset-export-disabled-reason" className="sr-only">
            {disabledReason}
          </span>
        )}
      </span>
      {canWrite && (
        <Link
          to="/equipment/add"
          className={cn(
            buttonVariants(),
            "min-w-0 flex-1 gap-2 sm:flex-none sm:w-auto",
          )}
        >
          <Plus size={16} />
          {t("dashboard.add_asset")}
        </Link>
      )}
      <AssetMobileActionsSheet
        open={showMobileActions}
        canWrite={canWrite}
        exportDisabledReason={disabledReason}
        onClose={() => setShowMobileActions(false)}
        onImport={onImport}
        onExport={onExport}
      />
    </div>
  );
}

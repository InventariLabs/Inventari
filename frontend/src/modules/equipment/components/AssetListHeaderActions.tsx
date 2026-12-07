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
  onExport,
  onImport,
}: AssetListHeaderActionsProps) {
  const { t } = useTranslation("equipment");
  // The export runs through the Core items export, which checks `items:read`.
  const canExport = useHasPermission("items:read");
  const disabledReason = t("list.export_needs_read");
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
          size="sm"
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
        title={canExport ? t("common:actions.export") : disabledReason}
        className="hidden sm:inline-flex"
      >
        <Button
          variant="outline"
          size="sm"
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
        canExport={canExport}
        onClose={() => setShowMobileActions(false)}
        onImport={onImport}
        onExport={onExport}
      />
    </div>
  );
}

import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CheckSquare, Plus, FileDown, FileUp } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/Button";
import {
  PHONE_QUERY,
  PageActions,
  type PageAction,
  useHasPermission,
  useMediaQuery,
} from "@/module-sdk";
import { useExportPreparing } from "@/modules/shared/lib/exportProgress";

interface AssetListHeaderActionsProps {
  canWrite: boolean;
  /** No asset is registered: the file would hold its header row alone. */
  registerEmpty: boolean;
  onExport: () => void;
  onImport: () => void;
  /** A phone's row has no checkbox until "Select" is pressed. */
  selection: {
    /** There is a row to tick and something to do with it. */
    offered: boolean;
    active: boolean;
    onStart: () => void;
    onStop: () => void;
  };
}

/**
 * Import, Export and "Add asset", in the product list's order; a phone has
 * Import, Export and Select in its menu. A reader keeps Export (disabled with
 * the reason if the endpoint would refuse) but gets no Import or Add, which
 * would fail only on submit.
 */
export function AssetListHeaderActions({
  canWrite,
  registerEmpty,
  onExport,
  onImport,
  selection,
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

  if (useMediaQuery(PHONE_QUERY)) {
    if (selection.active) {
      return (
        <div data-page-actions="row" className="flex justify-end">
          <Button variant="outline" onClick={selection.onStop}>
            {t("common:actions.cancel")}
          </Button>
        </div>
      );
    }
    const select: PageAction = {
      id: "select",
      label: t("list.select"),
      icon: <CheckSquare size={16} />,
      onSelect: selection.onStart,
    };
    const importAsset: PageAction = {
      id: "import",
      label: t("import.button", "Import"),
      icon: <FileUp size={16} />,
      onSelect: onImport,
    };
    const exportRegister: PageAction = {
      id: "export",
      label: t("common:actions.export"),
      icon: <FileDown size={16} />,
      description: disabledReason ?? undefined,
      disabled: !canExport,
      isLoading: exporting,
      onSelect: onExport,
    };
    const add: PageAction = {
      id: "add",
      label: t("common:actions.add"),
      icon: <Plus size={16} aria-hidden="true" />,
      role: "create",
      to: "/equipment/add",
    };
    return (
      <PageActions
        actions={
          canWrite
            ? [
                ...(selection.offered ? [select] : []),
                importAsset,
                exportRegister,
                add,
              ]
            : [exportRegister]
        }
      />
    );
  }

  return (
    <div className="flex items-center justify-end gap-2 ml-auto min-w-0">
      {canWrite && (
        <Button
          variant="outline"
          leftIcon={<FileUp size={16} />}
          onClick={onImport}
        >
          {t("import.button", "Import")}
        </Button>
      )}
      {/* A disabled button takes no pointer events, so the wrapper has the title. */}
      <span
        title={disabledReason ?? t("common:actions.export")}
        className="inline-flex"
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
        <Link to="/equipment/add" className={buttonVariants()}>
          <Plus size={16} />
          {t("dashboard.add_asset")}
        </Link>
      )}
    </div>
  );
}

import { useTranslation } from "react-i18next";
import { FileDown, FileUp, MoreVertical, Plus } from "lucide-react";

import Button from "@/components/ui/Button";
import { useCanAddProduct } from "@/hooks/useCanWrite";
import { cn } from "@/lib/utils";
import { useExportPreparing } from "@/modules/shared/lib/exportProgress";

interface ItemsHeaderActionsProps {
  selectionMode: boolean;
  /** Whether the account may change products (`items:write`). */
  canWrite: boolean;
  canAddProduct: boolean;
  /** Export is offered over rows, so it has nothing to do over none. */
  hasRows: boolean;
  /** The list's request failed: "no rows" then means "not known", not "empty". */
  listFailed: boolean;
  /** The account may not read the list: what works on it is not offered. */
  refused: boolean;
  onExitSelectionMode: () => void;
  onOpenMobileActions: () => void;
  onImport: () => void;
  onExport: () => void;
  onAddProduct: () => void;
  /** Keep the buttons' room without drawing or offering them. */
  held?: boolean;
}

/**
 * The list's own verbs, lifted out of the page.
 *
 * Not for tidiness: `ItemsPage` sits against the complexity ceiling — the
 * query builder above it was moved out for the same reason — and asking who
 * is looking adds branches wherever the answer is used. Here they are next
 * to the buttons they decide about.
 *
 * Import and Add change the catalogue and need `items:write`. Export reads
 * it, so a read-only account keeps it. Categories is a link and lives in the
 * mobile sheet only, because the module nav already carries it on this screen.
 */
export function ItemsHeaderActions({
  selectionMode,
  canWrite,
  canAddProduct,
  hasRows,
  listFailed,
  refused,
  onExitSelectionMode,
  onOpenMobileActions,
  onImport,
  onExport,
  onAddProduct,
  held = false,
}: ItemsHeaderActionsProps) {
  const { t } = useTranslation(["items", "common"]);
  const disabledReason = t(
    listFailed ? "items:exportListFailed" : "items:exportNeedsProducts",
  );
  const exporting = useExportPreparing("items-export");

  if (selectionMode) {
    // In selection mode the header's only job is to offer the way out.
    return (
      <div className="flex w-full sm:w-auto items-center justify-end gap-2">
        <Button variant="outline" onClick={onExitSelectionMode}>
          {t("common:actions.cancel")}
        </Button>
      </div>
    );
  }

  return (
    <div
      aria-hidden={held || undefined}
      className={cn(
        "flex w-full sm:w-auto items-center justify-end gap-2",
        held && "invisible",
      )}
    >
      {/* Mobile: overflow menu for secondary actions */}
      <Button
        variant="ghost"
        size="icon"
        onClick={onOpenMobileActions}
        className="sm:hidden"
        aria-label={t("common:actions.more", { defaultValue: "More" })}
      >
        <MoreVertical size={16} />
      </Button>
      {canWrite && (
        <Button
          variant="outline"
          onClick={onImport}
          leftIcon={<FileUp size={16} />}
          className="hidden sm:flex"
        >
          {t("common:actions.import")}
        </Button>
      )}
      {/* A disabled button takes no pointer events, so the reason rides on
          the wrapper. */}
      {!refused && (
        <span
          title={hasRows ? undefined : disabledReason}
          className="hidden sm:flex"
        >
          <Button
            variant="outline"
            onClick={onExport}
            disabled={!hasRows}
            isLoading={exporting}
            leftIcon={<FileDown size={16} className="text-amber-600" />}
            aria-describedby={hasRows ? undefined : "export-disabled-reason"}
          >
            {t("common:actions.export")}
          </Button>
          {!hasRows && (
            <span id="export-disabled-reason" className="sr-only">
              {disabledReason}
            </span>
          )}
        </span>
      )}
      {/* UI_GUIDELINES §11.3: never wrap the CTA in <Link>. */}
      {canAddProduct && (
        <Button
          onClick={onAddProduct}
          leftIcon={<Plus size={16} />}
          className="whitespace-nowrap"
        >
          {t("items:addProduct")}
        </Button>
      )}
    </div>
  );
}

const nothing = () => {};

/** The list's buttons for a page that stands where the list does and offers
 *  none of them. */
export function HeldItemsHeaderActions({ canWrite }: { canWrite: boolean }) {
  const canAddProduct = useCanAddProduct();
  return (
    <ItemsHeaderActions
      held
      canWrite={canWrite}
      canAddProduct={canAddProduct}
      refused={false}
      hasRows
      listFailed={false}
      selectionMode={false}
      onExitSelectionMode={nothing}
      onOpenMobileActions={nothing}
      onImport={nothing}
      onExport={nothing}
      onAddProduct={nothing}
    />
  );
}

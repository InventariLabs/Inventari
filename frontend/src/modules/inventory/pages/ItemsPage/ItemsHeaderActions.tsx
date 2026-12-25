import { useTranslation } from "react-i18next";
import { CheckSquare, FileDown, FileUp, Plus, Tag } from "lucide-react";

import { PHONE_QUERY, PageActions, type PageAction } from "@/module-sdk";
import Button from "@/components/ui/Button";
import { useCanAddProduct } from "@/hooks/useCanWrite";
import { useMediaQuery } from "@/hooks/useMediaQuery";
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
  onOpenCategories: () => void;
  /** Starts choosing rows for the bulk actions; offered on a phone alone. */
  onSelectItems: () => void;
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
 * it, so a read-only account keeps it.
 *
 * On a phone the row is Add beside the menu. Categories is in that menu alone:
 * the module nav hides it on small screens (`showOnMobile: false`), and from
 * `md` up carries it itself. Selection mode is the phone's only door to the
 * bulk actions, and those all write, so it goes with Import when the account
 * may not.
 */
export function ItemsHeaderActions(props: ItemsHeaderActionsProps) {
  return useMediaQuery(PHONE_QUERY) ? (
    <PhoneItemsActions {...props} />
  ) : (
    <WideItemsActions {...props} />
  );
}

/**
 * Below `md` the header keeps the create button; the rest is in the menu.
 * Categories has no other door on a phone (`showOnMobile: false`), and the
 * selection mode is the only one to the bulk actions, which all write.
 */
function PhoneItemsActions({
  selectionMode,
  canWrite,
  canAddProduct,
  hasRows,
  listFailed,
  refused,
  onExitSelectionMode,
  onOpenCategories,
  onSelectItems,
  onImport,
  onExport,
  onAddProduct,
  held = false,
}: ItemsHeaderActionsProps) {
  const { t } = useTranslation(["items", "common"]);
  const exporting = useExportPreparing("items-export");

  if (selectionMode) {
    return (
      <PageActions
        actions={[
          {
            id: "cancel",
            label: t("common:actions.cancel"),
            role: "create",
            variant: "outline",
            onSelect: onExitSelectionMode,
          },
        ]}
      />
    );
  }

  const importFile: PageAction = {
    id: "import",
    label: t("common:actions.import"),
    icon: <FileUp size={16} />,
    onSelect: onImport,
  };
  const exportList: PageAction = {
    id: "export",
    label: t("common:actions.export"),
    icon: <FileDown size={16} className="text-amber-600" />,
    description: hasRows
      ? undefined
      : t(listFailed ? "items:exportListFailed" : "items:exportNeedsProducts"),
    disabled: !hasRows,
    isLoading: exporting,
    onSelect: onExport,
  };
  const categories: PageAction = {
    id: "categories",
    label: t("common:navigation.categories"),
    icon: <Tag size={16} />,
    onSelect: onOpenCategories,
  };
  const select: PageAction = {
    id: "select",
    label: t("items:actions.selectItems"),
    icon: <CheckSquare size={16} />,
    onSelect: onSelectItems,
  };
  const add: PageAction = {
    id: "add",
    label: t("common:actions.add"),
    icon: <Plus size={16} aria-hidden="true" />,
    role: "create",
    onSelect: onAddProduct,
  };
  const offered: Array<PageAction | false> = [
    canWrite && importFile,
    !refused && exportList,
    categories,
    canWrite && !refused && select,
    canAddProduct && add,
  ];
  const actions = (
    <PageActions actions={offered.filter((action) => action !== false)} />
  );
  return held ? (
    <div aria-hidden="true" className="invisible">
      {actions}
    </div>
  ) : (
    actions
  );
}

function WideItemsActions({
  selectionMode,
  canWrite,
  canAddProduct,
  hasRows,
  listFailed,
  refused,
  onExitSelectionMode,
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
      <div
        data-page-actions="row"
        className="flex w-full sm:w-auto items-center justify-end gap-2"
      >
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
      {canWrite && (
        <Button
          variant="outline"
          onClick={onImport}
          leftIcon={<FileUp size={16} />}
        >
          {t("common:actions.import")}
        </Button>
      )}
      {/* A disabled button takes no pointer events, so the reason rides on
          the wrapper. */}
      {!refused && (
        <span title={hasRows ? undefined : disabledReason} className="flex">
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
      onOpenCategories={nothing}
      onSelectItems={nothing}
      onImport={nothing}
      onExport={nothing}
      onAddProduct={nothing}
    />
  );
}

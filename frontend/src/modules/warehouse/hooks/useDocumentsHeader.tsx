import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckSquare, FileSpreadsheet, Plus } from "lucide-react";

import { PHONE_QUERY, PageActions, type PageAction } from "@/module-sdk";
import { Button } from "@/components/ui/Button";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { NewDocumentMenu } from "@/modules/warehouse/components/NewDocumentMenu";
import type { DocumentType } from "@/modules/warehouse/types";

interface DocumentsHeaderOptions {
  canWrite: boolean;
  hasRows: boolean;
  selectedCount: number;
  /** Both must keep their identity between renders: the header is built from
   *  them. */
  clearSelection: () => void;
  onOpeningStock: () => void;
  onNewDocument: (type: DocumentType) => void;
}

/**
 * The documents list's buttons and, on a phone, its selection mode: checkboxes
 * would take the number's room, so they come with "Select".
 */
export function useDocumentsHeader({
  canWrite,
  hasRows,
  selectedCount,
  clearSelection,
  onOpeningStock,
  onNewDocument,
}: DocumentsHeaderOptions) {
  const { t } = useTranslation("warehouse");
  const { setHeader } = useModulePageHeader();
  const isPhone = useMediaQuery(PHONE_QUERY);
  const [pressed, setPressed] = useState(false);
  const selecting = pressed || selectedCount > 0;
  const stopSelecting = useCallback(() => {
    setPressed(false);
    clearSelection();
  }, [clearSelection]);

  const headerActions = useMemo(() => {
    if (isPhone && selecting) {
      return (
        <div data-page-actions="row" className="flex justify-end">
          <Button variant="outline" onClick={stopSelecting}>
            {t("common:actions.cancel")}
          </Button>
        </div>
      );
    }
    // Export and print are reads, so a viewer selects on a phone too.
    const canSelect = isPhone && hasRows;
    if (!canWrite && !canSelect) return undefined;
    const actions: (PageAction | false)[] = [
      // One receipt from a whole spreadsheet, for moving off it.
      canWrite && {
        id: "opening-stock",
        label: t("openingStock.button"),
        icon: <FileSpreadsheet size={16} />,
        variant: "outline",
        onSelect: onOpeningStock,
      },
      canSelect && {
        id: "select",
        label: t("bulk.select"),
        icon: <CheckSquare size={16} />,
        onSelect: () => setPressed(true),
      },
      // One menu for all types: type buttons over the filter tabs would make
      // creating and filtering look alike.
      canWrite && {
        id: "new-document",
        label: isPhone ? t("newShort") : t("newDocument"),
        icon: <Plus size={16} />,
        role: "create",
        opens: (trigger) => (
          <NewDocumentMenu onSelect={onNewDocument} trigger={trigger} />
        ),
      },
    ];
    return (
      <PageActions actions={actions.filter((action) => action !== false)} />
    );
  }, [
    canWrite,
    hasRows,
    isPhone,
    selecting,
    stopSelecting,
    onOpeningStock,
    onNewDocument,
    t,
  ]);

  useEffect(() => {
    setHeader({ actions: headerActions });
  }, [setHeader, headerActions]);

  return {
    /** "Select all" stands over the rows. */
    selectAllShown: !isPhone || selecting,
    /** A tap on a row ticks it instead of opening the document. */
    selectionActive: isPhone ? selecting : selectedCount > 0,
    stopSelecting,
  };
}

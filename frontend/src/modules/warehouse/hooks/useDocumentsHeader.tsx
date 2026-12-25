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
 * The documents list's buttons, and on a phone its selection mode.
 *
 * From `md` up the checkboxes are always there. On a phone they take the room
 * the number needs, so they come once "Select" is pressed, and the header
 * offers the way out.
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
    // Exporting and printing are reads, so a viewer selects on a phone too;
    // from `md` up a viewer has no button here at all.
    const canSelect = isPhone && hasRows;
    if (!canWrite && !canSelect) return undefined;
    const actions: (PageAction | false)[] = [
      // The day a company leaves its spreadsheet: one receipt out of the
      // whole sheet, instead of one line typed at a time.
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
      // One menu for every type, at every width: a row of type buttons above
      // the type filter tabs, under the same words, left creating and
      // filtering looking alike.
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

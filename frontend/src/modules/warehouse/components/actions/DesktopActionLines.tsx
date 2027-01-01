import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import {
  SCANNER_KEEP_ATTRIBUTE,
  hasModalLayerOpen,
  useScannerInput,
} from "@/module-sdk";
import { useDocumentCurrency } from "@/hooks/useDocumentCurrency";
import { DocumentLinesEditor } from "@/modules/warehouse/components/DocumentLinesEditor";
import {
  lineFieldErrors,
  type ReceiptDraftLine,
} from "@/modules/warehouse/components/documentFormShared";
import { useDocumentProfile } from "@/modules/warehouse/hooks/useDocumentProfile";
import { useDocumentScanner } from "@/modules/warehouse/hooks/useDocumentScanner";
import { useQuickAddLine } from "@/modules/warehouse/hooks/useQuickAddLine";
import { useShowDocumentValue } from "@/modules/warehouse/hooks/useShowDocumentValue";
import type { ActionDraft } from "@/modules/warehouse/hooks/useActionDraft";

interface DesktopActionLinesProps {
  draft: ActionDraft;
  /** The chosen source's name, and the way to choose another. */
  sourceName?: string;
  onChangeSource: () => void;
  /** A location label scanned where a product was expected. */
  onLocationScanned?: (locationId: string, name: string) => void;
  /** Other modules' fields under each line, where the screen opens them. */
  renderLineExtra?: (line: ReceiptDraftLine) => ReactNode;
  /** A picked record starts at all it holds (a move) rather than at one. */
  wholeRecord?: boolean;
}

/**
 * The desktop's lines: the document form's line editor. A hardware scanner's
 * code is taken wherever the focus is, unless a dialog lies over the screen.
 * Prices stay behind one button unless the profile requires them; a move never
 * carries any. A phone never shows this editor, so it loads on its own when the
 * screen is wide.
 */
export default function DesktopActionLines({
  draft,
  sourceName,
  onChangeSource,
  onLocationScanned,
  renderLineExtra,
  wholeRecord,
}: DesktopActionLinesProps) {
  const { t } = useTranslation("warehouse");
  const { workspace, errors } = draft;
  const stockLocationId = workspace.sourceLocationId || null;
  const { data: profile } = useDocumentProfile();
  const valueTracked = useShowDocumentValue(workspace.docType);
  const pricesRequired = valueTracked && !!profile?.require_unit_price;
  const [pricesOpen, setPricesOpen] = useState(false);
  const showPrices = pricesRequired || (valueTracked && pricesOpen);
  const currency = useDocumentCurrency(profile?.default_currency);
  const quickAdd = useQuickAddLine(workspace.appendLine);
  const scanner = useDocumentScanner({
    onAddOrIncrementLine: workspace.addOrIncrementLine,
    onOpenQuickAdd: quickAdd.openQuickAdd,
    stock: {
      locationId: stockLocationId,
      merge: workspace.splitsAcrossRecords,
      writeOff: workspace.docType === "SCRAP",
    },
    onLocationScanned,
  });
  useScannerInput((code) => {
    if (!hasModalLayerOpen()) {
      // A number field shows its own typed text until it is left: leaving and
      // re-entering it shows the piece this scan adds to its line.
      const field = document.activeElement;
      if (
        field instanceof HTMLInputElement &&
        field.hasAttribute(SCANNER_KEEP_ATTRIBUTE)
      ) {
        field.blur();
        field.focus();
      }
      scanner.handleCodeScanned(code);
    }
  });

  return (
    <div className="space-y-3">
      {valueTracked && !pricesRequired && (
        <div className="flex justify-end">
          <Button
            variant="ghost"
            size="sm"
            aria-pressed={pricesOpen}
            onClick={() => setPricesOpen((open) => !open)}
          >
            {pricesOpen ? t("action.hidePrices") : t("action.addPrices")}
          </Button>
        </div>
      )}
      <DocumentLinesEditor
        hearsScanner
        lines={workspace.lines}
        {...quickAdd.editorProps}
        hardwareScan
        scanOpen={scanner.scanOpen}
        scanLoading={scanner.scanLoading}
        scannerError={scanner.scannerError}
        isCameraActive={scanner.isCameraActive}
        isTorchOn={scanner.isTorchOn}
        showValueFields={showPrices}
        showTaxField={
          showPrices && (profile?.tax_handling ?? "NONE") !== "NONE"
        }
        currency={currency}
        partnerId={workspace.partnerId}
        documentType={workspace.docType}
        stockLocationId={stockLocationId}
        stockLocationName={sourceName}
        onChangeSource={onChangeSource}
        needsStockRow={workspace.requiresItemId}
        mergeStockRows={workspace.splitsAcrossRecords}
        wholeRecord={wholeRecord}
        lineErrors={lineFieldErrors(errors, workspace.lines, t)}
        onAddEmptyLine={workspace.addEmptyLine}
        onScanToggle={() => {
          const next = !scanner.scanOpen;
          scanner.setScanOpen(next);
          if (next) scanner.restartCamera();
        }}
        onToggleTorch={scanner.toggleTorch}
        onManualCode={scanner.handleCodeScanned}
        onRemoveLine={workspace.removeLine}
        onUpdateLine={workspace.updateLine}
        renderLineExtra={renderLineExtra}
      />
    </div>
  );
}

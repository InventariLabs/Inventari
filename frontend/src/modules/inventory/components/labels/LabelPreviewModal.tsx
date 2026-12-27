import { Download, Loader2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { LabelPool } from "@/types";
import { Button } from "@/components/ui/Button";
import { Sheet, SheetFooter } from "@/components/ui/Sheet";
import { useSettingsStore } from "@/store/settingsStore";
import { useLabelSheetPreview } from "@/modules/inventory/hooks/useLabelSheetPreview";
import { LabelSettingsSidebar } from "./LabelSettingsSidebar";
import { SendToPrinterButton } from "@/modules/shared/components/SendToPrinterButton";

/**
 * Preview pixels per millimetre; the file is 300 dpi (about 12 px/mm), so it shows
 * nearly pixel for pixel.
 *
 * Scaled by the browser, not `imageRendering: pixelated`: on 2x screens
 * nearest-neighbour doubled stair-steps and letters looked torn.
 */
const PREVIEW_PX_PER_MM = 12;

export interface PrintSettings {
  width: number;
  height: number;
  publicUrl: string;
  customDescription: string;
  qrOnly: boolean;
  copiesPerLabel: number;
  /** Print the short code beside the QR. Off by default — see the sidebar. */
  showCode: boolean;
}

interface LabelPreviewModalProps {
  open: boolean;
  onClose: () => void;
  selectedLabels: LabelPool[];
  printSettings: PrintSettings;
  setPrintSettings: React.Dispatch<React.SetStateAction<PrintSettings>>;
  onDownload: () => void;
  /** What can be done with the label itself, before the close button. */
  recordMenu?: React.ReactNode;
}

export function LabelPreviewModal({
  open,
  onClose,
  selectedLabels,
  printSettings,
  setPrintSettings,
  onDownload,
  recordMenu,
}: LabelPreviewModalProps) {
  const { t } = useTranslation(["labels", "common"]);
  const rememberLabelSize = useSettingsStore((s) => s.rememberLabelSize);
  const [sheetPx, setSheetPx] = useState<{ w: number; h: number } | null>(null);
  // The count is what the download produces (labels × copies), the sidebar's "Total
  // labels to print".
  const totalCount = selectedLabels.length * printSettings.copiesPerLabel;
  const sheet = useLabelSheetPreview({
    labelIds: selectedLabels.map((label) => label.id),
    width: printSettings.width,
    height: printSettings.height,
    publicUrl: printSettings.publicUrl,
    description: printSettings.customDescription,
    qrOnly: printSettings.qrOnly,
    copiesPerLabel: printSettings.copiesPerLabel,
    showCode: printSettings.showCode,
    enabled: open,
    fieldNames: {
      width: `${t("previewModal.width")} (mm)`,
      height: `${t("previewModal.height")} (mm)`,
    },
  });

  // A label with no description would print a bare QR with nothing to read if it will
  // not scan, so each opening selects the short code; the reader may still change it.
  const lacksCaption = selectedLabels.some(
    (l) => !l.description && !l.assigned_item_name,
  );
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open && !wasOpen.current) {
      setPrintSettings((prev) => ({ ...prev, showCode: lacksCaption }));
    }
    wasOpen.current = open;
  }, [open, lacksCaption, setPrintSettings]);

  if (!open) return null;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      backdropOpacity={80}
      maxWidth="6xl"
      className="sm:max-w-4xl xl:max-w-6xl 3xl:max-w-7xl h-full max-h-[100dvh] sm:h-auto sm:max-h-[90dvh] rounded-none sm:rounded-2xl bg-surface-raised"
      aria-label={t("previewModal.title", { count: totalCount })}
    >
      <div className="p-4 sm:p-6 bg-surface-card border-b border-border flex items-center justify-between shrink-0">
        <div>
          {/* Named for what it does: the exit is a PNG download, not printing. */}
          <h2 className="text-base md:text-xl font-semibold text-on">
            {t("previewModal.title", { count: totalCount })}
          </h2>
          <p className="text-sm text-on-secondary">
            {t("previewModal.subtitle")}
          </p>
        </div>
        <div className="flex shrink-0 items-center">
          {recordMenu}
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label={t("common:actions.close")}
            className="p-2 hover:bg-surface-raised rounded-full text-on-muted"
          >
            <X size={24} />
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto flex flex-col md:flex-row md:overflow-hidden">
        <LabelSettingsSidebar
          selectedLabels={selectedLabels}
          printSettings={printSettings}
          setPrintSettings={setPrintSettings}
          t={t}
        />

        {/* The PNG the download produces, not a second composition that could drift.
            Above the settings on a phone, or a change shows nothing below the fold. */}
        <div className="order-first md:order-none shrink-0 md:shrink md:flex-1 p-4 md:p-8 bg-surface-raised md:overflow-auto">
          <div className="flex flex-col items-center gap-3">
            {sheet.failed ? (
              <p className="text-sm text-on-muted py-10">
                {sheet.refusal ?? t("previewModal.previewFailed")}
              </p>
            ) : (
              <div className="w-full max-w-full overflow-x-auto">
                {/* Full width, or the image's `100%` width would shrink-wrap and
                    never fill the panel. */}
                {sheet.url ? (
                  <img
                    key={sheet.url}
                    src={sheet.url}
                    alt={t("previewModal.sheetAlt")}
                    // The file's dimensions set the frame: one label shows at the mm
                    // setting, the whole sheet takes that scale and height follows.
                    // Label settings alone do not describe a three-up tape sheet.
                    onLoad={(e) => {
                      const el = e.currentTarget;
                      if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                        setSheetPx({
                          w: el.naturalWidth,
                          h: el.naturalHeight,
                        });
                      }
                    }}
                    className="block mx-auto bg-white shadow-md border border-border"
                    style={
                      sheetPx
                        ? {
                            // The height cap is converted into the width so every clamp
                            // keeps the aspect. The panel width clamp is max-width, not
                            // `%` inside min(), which jsdom's CSS parser drops.
                            width: `${Math.min(
                              Math.round(
                                (sheetPx.w *
                                  printSettings.height *
                                  PREVIEW_PX_PER_MM) /
                                  sheetPx.h,
                              ),
                              Math.round((420 * sheetPx.w) / sheetPx.h),
                            )}px`,
                            maxWidth: "100%",
                            height: "auto",
                            borderRadius: "2px",
                          }
                        : {
                            // Before the file's dimensions are known, the mm box is the
                            // best guess.
                            height: `${printSettings.height * PREVIEW_PX_PER_MM}px`,
                            width: "auto",
                            maxWidth: "100%",
                            maxHeight: "min(52vh, 420px)",
                            objectFit: "contain",
                            borderRadius: "2px",
                          }
                    }
                  />
                ) : (
                  <div
                    className="flex items-center justify-center text-on-muted"
                    style={{
                      height: `${printSettings.height * PREVIEW_PX_PER_MM}px`,
                      width: `${printSettings.width * PREVIEW_PX_PER_MM}px`,
                    }}
                  >
                    <Loader2 size={20} className="animate-spin" />
                  </div>
                )}
              </div>
            )}
            <span className="px-3 py-1 bg-gray-900 text-white text-[10px] font-medium rounded-full">
              {printSettings.width}mm × {printSettings.height}mm
              {printSettings.copiesPerLabel > 1 && (
                <> · ×{printSettings.copiesPerLabel}</>
              )}
            </span>
            {sheet.isLoading && sheet.url && (
              <span className="text-[10px] text-on-muted uppercase tracking-wider">
                {t("previewModal.rerendering")}
              </span>
            )}
          </div>
        </div>
      </div>

      <SheetFooter className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
        <Button variant="ghost" onClick={onClose} className="w-full sm:w-auto">
          {t("common:actions.close")}
        </Button>
        {/* The job carries the preview's size and content; fitting it to the printer
            is the agent's job. */}
        <SendToPrinterButton
          target={{ labelIds: selectedLabels.map((label) => label.id) }}
          options={{
            caption: printSettings.customDescription || undefined,
            qrOnly: printSettings.qrOnly,
            showCode: printSettings.showCode,
            copies: printSettings.copiesPerLabel,
            width: printSettings.width,
            height: printSettings.height,
          }}
          className="w-full sm:w-auto"
          onSent={() => {
            rememberLabelSize(
              !printSettings.qrOnly,
              printSettings.width,
              printSettings.height,
            );
            onClose();
          }}
        />
        <Button onClick={onDownload} className="w-full sm:w-auto">
          <Download size={20} />
          <span>{t("previewModal.downloadBatch", { count: totalCount })}</span>
        </Button>
      </SheetFooter>
    </Sheet>
  );
}

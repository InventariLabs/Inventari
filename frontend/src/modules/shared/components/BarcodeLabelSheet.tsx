import { useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Download, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { Input } from "@/components/ui/Input";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";
import { extractApiError } from "@/lib/errors";
import { downloadBlob } from "@/utils/helpers";
import { SendToPrinterButton } from "@/modules/shared/components/SendToPrinterButton";
import {
  fetchBarcodeLabels,
  LABEL_SIZE_LIMITS,
  labelSideInRange,
  labelSizeInRange,
  useBarcodeLabelPreview,
  type BarcodeLabelOptions,
  type BarcodeLabelTarget,
} from "@/modules/shared/hooks/useBarcodeLabelPreview";

interface LabelPreset {
  word: string;
  width: number;
  height: number;
  /** Let the server take the width from the labels, for 24 mm tape. */
  autoWidth: boolean;
}

/**
 * The pool's wide sizes: a label with bars carries a line of text and a 1D
 * code. The 18 mm tape preset fits a 24 mm cassette and takes the width its
 * longest code needs.
 */
const PRESETS: readonly LabelPreset[] = [
  {
    word: "previewModal.preset.standard",
    width: 50,
    height: 24,
    autoWidth: false,
  },
  { word: "previewModal.preset.tape", width: 0, height: 18, autoWidth: true },
  {
    word: "previewModal.preset.large",
    width: 62,
    height: 29,
    autoWidth: false,
  },
];

function presetIsActive(
  preset: LabelPreset,
  options: BarcodeLabelOptions,
): boolean {
  if (preset.autoWidth)
    return Boolean(options.autoWidth) && options.height === preset.height;
  return (
    !options.autoWidth &&
    options.width === preset.width &&
    options.height === preset.height
  );
}

function presetOptions(
  preset: LabelPreset,
  options: BarcodeLabelOptions,
): BarcodeLabelOptions {
  return preset.autoWidth
    ? { ...options, autoWidth: true, height: preset.height }
    : {
        ...options,
        autoWidth: false,
        width: preset.width,
        height: preset.height,
      };
}

function presetWidth(preset: LabelPreset, resolvedWidth: number): number {
  return preset.autoWidth ? resolvedWidth : preset.width;
}

function resolvedWidthFor(
  options: BarcodeLabelOptions,
  previewWidth: number | null,
): number {
  return options.autoWidth ? (previewWidth ?? options.width) : options.width;
}

function optionsWithSize(
  options: BarcodeLabelOptions,
  key: "width" | "height",
  value: number,
  resolvedWidth: number,
): BarcodeLabelOptions {
  return {
    ...options,
    autoWidth: false,
    ...(options.autoWidth && { width: resolvedWidth }),
    [key]: value,
  };
}

interface LabelSideInputProps {
  side: keyof typeof LABEL_SIZE_LIMITS;
  label: string;
  value: number;
  onChange: (raw: string) => void;
}

/**
 * One side of the label, with its allowed range under the field. A value
 * outside it is an error only once the reader leaves the field: "5" may be on
 * the way to "50".
 */
function LabelSideInput({ side, label, value, onChange }: LabelSideInputProps) {
  const { t } = useTranslation("common");
  const [typing, setTyping] = useState(false);
  const { min, max } = LABEL_SIZE_LIMITS[side];
  const refused = !typing && !labelSideInRange(side, value);
  return (
    <Input
      label={
        <>
          {label} <span className="normal-case">(mm)</span>
        </>
      }
      type="number"
      min={min}
      max={max}
      step="any"
      value={value}
      description={refused ? undefined : `${min}–${max} mm`}
      error={
        refused
          ? t("common:settings.moduleSettings.outOfRangeBetween", { min, max })
          : undefined
      }
      onFocus={() => setTyping(true)}
      onBlur={() => setTyping(false)}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

interface BarcodeLabelSheetProps {
  target: BarcodeLabelTarget;
  onClose: () => void;
  /** How many of each label to start from — a run's batch, one per unit. */
  initialCopies?: number;
  /** The sheet's title when the screen words it its own way ("Jar labels"). */
  title?: string;
}

function targetCount(target: BarcodeLabelTarget): number {
  if ("storageIds" in target) return target.storageIds.length;
  if ("lotIds" in target) return target.lotIds.length;
  return target.itemIds.length;
}

/** The products left out, by name; a mark when there are more than named. */
function namesLeftOut(preview: {
  withoutCode: number;
  namesWithoutCode: string[];
}): string {
  const named = preview.namesWithoutCode.join(", ");
  return preview.withoutCode > preview.namesWithoutCode.length
    ? `${named}, …`
    : named;
}

/** The server would refuse these labels: it said so of the preview, or it
 *  does not take the size. */
function printIsBlocked(
  previewError: string | null,
  options: BarcodeLabelOptions,
): boolean {
  return Boolean(previewError) || !labelSizeInRange(options);
}

/** A refused preview has no file behind it, so there is no label to count. */
function printableLabels(
  preview: { error: string | null; withoutCode: number },
  count: number,
  copies: number,
): number {
  return preview.error ? 0 : (count - preview.withoutCode) * copies;
}

/** Copies of one label: a batch prints one per unit a run made. */
const MAX_COPIES = 20;
const MAX_BATCH_COPIES = 200;

/**
 * The download button's words. With nothing to print it names no count, which
 * would contradict the message above it.
 */
function downloadWord(t: TFunction, printable: number): string {
  return printable > 0
    ? t("labels:previewModal.downloadBatch", { count: printable })
    : t("labels:previewModal.downloadNone");
}

/**
 * Why there is no preview, with the step that helps: another try, or for a product
 * without a code its page, where the code is given.
 */
function PreviewRefusal({
  message,
  noCode,
  target,
  onRetry,
  onClose,
}: {
  message: string;
  noCode: boolean;
  target: BarcodeLabelTarget;
  onRetry: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(["labels", "common"]);
  const navigate = useNavigate();
  const onlyProduct =
    "itemIds" in target && target.itemIds.length === 1
      ? target.itemIds[0]
      : null;
  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-3 self-center text-center"
    >
      <p className="text-sm text-on-muted">{message}</p>
      {!noCode && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onRetry}
          leftIcon={<RefreshCw size={14} />}
        >
          {t("common:actions.retry")}
        </Button>
      )}
      {noCode && onlyProduct && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            onClose();
            navigate(`/inventory/items/${onlyProduct}`);
          }}
        >
          {t("labels:productLabel.openProduct")}
        </Button>
      )}
    </div>
  );
}

/**
 * Labels with bars for a selection of products, shelves (code large, in Code
 * 128) or batches (the batch code). The preview is the file the download gives,
 * except that a batch's one label is repeated in the download. "Send to
 * printer" queues the same labels for an agent.
 */
export function BarcodeLabelSheet({
  target,
  onClose,
  initialCopies = 1,
  title: givenTitle,
}: BarcodeLabelSheetProps) {
  const { t } = useTranslation(["labels", "common"]);
  // Labels with bars need the wide standard label, so the size remembered for
  // QR labels does not apply.
  const [options, setOptions] = useState<BarcodeLabelOptions>({
    width: PRESETS[0].width,
    height: PRESETS[0].height,
    copies: initialCopies,
    details: true,
    qr: false,
    composition: false,
    autoWidth: false,
  });
  const [downloading, setDownloading] = useState(false);
  const shelves = "storageIds" in target;
  const batches = "lotIds" in target;
  const products = "itemIds" in target;
  const maxCopies = batches ? MAX_BATCH_COPIES : MAX_COPIES;
  const count = targetCount(target);
  const fieldNames = {
    width_mm: `${t("labels:previewModal.width")} (mm)`,
    height_mm: `${t("labels:previewModal.height")} (mm)`,
    copies: t("labels:previewModal.copies"),
  };
  const preview = useBarcodeLabelPreview(
    target,
    options,
    t("labels:previewModal.previewFailed"),
    fieldNames,
  );
  const resolvedWidth = resolvedWidthFor(options, preview.width);
  const blocked = printIsBlocked(preview.error, options);
  const printable = printableLabels(preview, count, options.copies);
  // Spelled out, not built: the i18n gate reads the keys a file names.
  let title = t("labels:productLabel.title");
  let previewAlt = t("labels:productLabel.previewAlt");
  let fileName = "product-labels.png";
  if (shelves) {
    title = t("labels:locationLabel.title");
    previewAlt = t("labels:locationLabel.previewAlt");
    fileName = "shelf-labels.png";
  } else if (batches) {
    title = givenTitle ?? t("labels:batchLabel.title");
    previewAlt = t("labels:batchLabel.previewAlt");
    fileName = "batch-labels.png";
  }

  const download = async () => {
    setDownloading(true);
    try {
      const { blob } = await fetchBarcodeLabels(target, {
        ...options,
        width: resolvedWidth,
      });
      downloadBlob(blob, fileName);
    } catch (error) {
      toast.error(
        extractApiError(error, t("labels:errorDownloading"), fieldNames),
      );
    } finally {
      setDownloading(false);
    }
  };

  const setSize = (key: "width" | "height", raw: string) =>
    setOptions((o) =>
      optionsWithSize(o, key, parseFloat(raw) || 0, resolvedWidth),
    );

  return (
    <Sheet open onClose={onClose} maxWidth="3xl" aria-label={title}>
      <SheetHeader title={title} onClose={onClose} />
      <SheetBody className="p-5 space-y-3.5 md:space-y-5">
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((preset) => {
              const shownWidth = presetWidth(preset, resolvedWidth);
              return (
                <Button
                  key={preset.word}
                  size="sm"
                  variant={
                    presetIsActive(preset, options) ? "default" : "outline"
                  }
                  aria-pressed={presetIsActive(preset, options)}
                  onClick={() => setOptions((o) => presetOptions(preset, o))}
                >
                  {`${t(`labels:${preset.word}`)} ${shownWidth}×${preset.height}`}
                </Button>
              );
            })}
          </div>
          {options.autoWidth && (
            <p className="text-sm text-on-muted">
              {t("labels:previewModal.tapeWidthNote")}
            </p>
          )}
        </div>
        {/* Copies has its own line on a phone: in a third of the row its label
            breaks, and the fields would not start level. */}
        <div className="field-row grid grid-cols-2 gap-3 sm:grid-cols-3">
          <LabelSideInput
            side="width"
            label={t("labels:previewModal.width")}
            value={resolvedWidth}
            onChange={(raw) => setSize("width", raw)}
          />
          <LabelSideInput
            side="height"
            label={t("labels:previewModal.height")}
            value={options.height}
            onChange={(raw) => setSize("height", raw)}
          />
          <Input
            label={t("labels:previewModal.copies")}
            wrapperClassName="max-sm:col-span-2"
            type="number"
            min={1}
            max={maxCopies}
            value={options.copies}
            onChange={(e) =>
              setOptions((o) => ({
                ...o,
                copies: Math.min(
                  maxCopies,
                  Math.max(1, parseInt(e.target.value) || 1),
                ),
              }))
            }
            data-testid="label-sheet-copies-input"
          />
        </div>
        {shelves && (
          <Checkbox
            id="location-label-qr"
            label={t("labels:locationLabel.qr")}
            checked={options.qr}
            onChange={(e) =>
              setOptions((o) => ({ ...o, qr: e.target.checked }))
            }
          />
        )}
        {products && (
          <div className="space-y-1">
            <Checkbox
              id="product-label-details"
              label={t("labels:productLabel.details")}
              checked={options.details && preview.withDetails !== 0}
              disabled={preview.withDetails === 0}
              onChange={(e) =>
                setOptions((o) => ({ ...o, details: e.target.checked }))
              }
            />
            {preview.withDetails === 0 && (
              <p className="text-sm text-on-muted">
                {t("labels:productLabel.noDetails")}
              </p>
            )}
          </div>
        )}
        {(products || batches) && (preview.withComposition ?? 0) > 0 && (
          <div className="space-y-1">
            <Checkbox
              id="label-composition"
              label={t("labels:composition.label")}
              checked={options.composition}
              onChange={(e) =>
                setOptions((o) => ({ ...o, composition: e.target.checked }))
              }
              data-testid="label-sheet-composition"
            />
            <p className="text-sm text-on-muted">
              {t("labels:composition.note")}
            </p>
          </div>
        )}
        {preview.withoutCode > 0 && (
          <p className="text-sm text-on-warning bg-amber-100 rounded-lg px-3 py-2">
            {shelves
              ? t("labels:locationLabel.withoutCode", {
                  count: preview.withoutCode,
                })
              : t("labels:productLabel.withoutCode", {
                  count: preview.withoutCode,
                  names: namesLeftOut(preview),
                })}
          </p>
        )}
        <div className="flex justify-center rounded-xl bg-surface-raised p-4 min-h-32">
          {preview.error ? (
            <PreviewRefusal
              message={preview.error}
              noCode={preview.noCode}
              target={target}
              onRetry={preview.retry}
              onClose={onClose}
            />
          ) : preview.url ? (
            <img
              src={preview.url}
              alt={previewAlt}
              className="block max-w-full h-auto bg-white shadow-md border border-border"
            />
          ) : (
            <Loader2
              size={20}
              className="animate-spin text-on-muted self-center"
            />
          )}
        </div>
      </SheetBody>
      <SheetFooter>
        {/* One per line on a phone: side by side their words break. Closing
            is the header's button there. */}
        <SheetActions className="grid grid-cols-1 sm:flex">
          <Button variant="ghost" onClick={onClose} className="max-sm:hidden">
            {t("common:actions.close")}
          </Button>
          <SendToPrinterButton
            target={blocked ? null : target}
            options={{
              copies: options.copies,
              width: resolvedWidth,
              height: options.height,
              autoWidth: options.autoWidth,
              ...(shelves && { bars: true, qr: options.qr }),
              ...(products && { details: options.details }),
              ...((products || batches) && {
                composition: options.composition,
              }),
            }}
            onSent={onClose}
          />
          <Button
            onClick={download}
            isLoading={downloading}
            disabled={blocked || printable <= 0}
            leftIcon={<Download size={16} />}
          >
            {downloadWord(t, printable)}
          </Button>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}

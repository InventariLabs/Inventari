import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { Input } from "@/components/ui/Input";
import { useUomPrecisionBySymbol } from "@/hooks/useUomPrecision";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { useSettingsStore } from "@/store/settingsStore";
import type { LabelPool } from "@/types";
import type { PrintSettings } from "./LabelPreviewModal";
import { PHONE_FORM_SECTION_TITLE } from "@/components/ui/fieldLabel";
import { cn } from "@/lib/utils";

/**
 * Label size presets by content. A QR alone on 50 x 24 leaves three fifths blank and a
 * die-cut sheet cannot be trimmed, so content picks the die. The short code sits under
 * the square: only the description changes the shape.
 *
 * The 18 mm high tape presets fit a 24 mm cassette (18 mm printable): 20 mm wide with
 * the code alone, 50 mm with a description. The narrow one carries no description.
 *
 * Name words are catalogue keys, so no size is baked into a translation; the numbers
 * are ones the fields below accept.
 */
const TAPE_WITH_DESCRIPTION = { width: 50, height: 18 } as const;
const TAPE_WITHOUT_DESCRIPTION = { width: 20, height: 18 } as const;

const DESCRIPTION_PRESETS = [
  { word: "previewModal.preset.standard", width: 50, height: 24 },
  { word: "previewModal.preset.tape", ...TAPE_WITH_DESCRIPTION },
  { word: "previewModal.preset.small", width: 38, height: 15 },
  { word: "previewModal.preset.large", width: 62, height: 29 },
  { word: "previewModal.preset.narrow", width: 50, height: 12 },
] as const;

const NO_DESCRIPTION_PRESETS = [
  { word: "previewModal.preset.square", width: 24, height: 24 },
  {
    word: "previewModal.preset.tapeWithoutDescription",
    ...TAPE_WITHOUT_DESCRIPTION,
  },
  { word: "previewModal.preset.square", width: 30, height: 30 },
  { word: "previewModal.preset.square", width: 40, height: 40 },
] as const;

type LabelPreset = { word: string; width: number; height: number };

const ALL_PRESETS: readonly LabelPreset[] = [
  ...DESCRIPTION_PRESETS,
  ...NO_DESCRIPTION_PRESETS,
];

/** "Wąska 50×12" — the word from the catalogue, the millimetres from here. */
const labelPresetName = (
  t: (key: string, options?: Record<string, unknown>) => string,
  preset: LabelPreset,
): string =>
  `${t(preset.word, { ns: "labels" })} ${preset.width}×${preset.height}`;

/**
 * What goes beside the QR, as one radio group so "code" means one thing: the square or
 * the string STM-K9XP. All four choices always show: a conditional row would move the
 * controls below under the pointer.
 */
type LabelContent =
  "description" | "descriptionAndCode" | "codeOnly" | "qrOnly";

const CONTENT_STATES: Record<
  LabelContent,
  { qrOnly: boolean; showCode: boolean }
> = {
  description: { qrOnly: false, showCode: false },
  descriptionAndCode: { qrOnly: false, showCode: true },
  codeOnly: { qrOnly: true, showCode: true },
  qrOnly: { qrOnly: true, showCode: false },
};

function hasDescription(content: LabelContent): boolean {
  return content === "description" || content === "descriptionAndCode";
}

function presetsFor(content: LabelContent): readonly LabelPreset[] {
  return hasDescription(content) ? DESCRIPTION_PRESETS : NO_DESCRIPTION_PRESETS;
}

/**
 * The size that follows a content change, if any. A preset or the content's remembered
 * size follows; a hand-typed size not yet downloaded or sent stays. The two tape
 * presets map to each other, or a 24 mm tape user would land on a size that shrinks
 * there.
 */
function matchesSize(
  settings: PrintSettings,
  size: { width: number; height: number } | null,
): boolean {
  return (
    size !== null &&
    size.width === settings.width &&
    size.height === settings.height
  );
}

function isPresetSize(settings: PrintSettings): boolean {
  return ALL_PRESETS.some((preset) => matchesSize(settings, preset));
}

function sizeFollowing(
  settings: PrintSettings,
  content: LabelContent,
): { width: number; height: number } | null {
  const next = presetsFor(content);
  const matches = (p: { width: number; height: number }) =>
    p.width === settings.width && p.height === settings.height;
  if (next.some(matches) || !isPresetSize(settings)) return null;
  if (matches(TAPE_WITH_DESCRIPTION)) return { ...TAPE_WITHOUT_DESCRIPTION };
  if (matches(TAPE_WITHOUT_DESCRIPTION)) return { ...TAPE_WITH_DESCRIPTION };
  return { width: next[0].width, height: next[0].height };
}

/**
 * Narrowest label with room for a description: the QR takes a third of the width,
 * nearly 15 mm at 0.5 mm per module, and under 24 mm the caption is left a few
 * millimetres (words split on 20 x 18).
 */
const MIN_DESCRIPTION_WIDTH_MM = 24;

function contentOf(settings: PrintSettings): LabelContent {
  if (settings.qrOnly) return settings.showCode ? "codeOnly" : "qrOnly";
  return settings.showCode ? "descriptionAndCode" : "description";
}

const MAX_COPIES = 200;

/**
 * A lone label's product stock, when it counts whole things: 1.2 kg or 750 g is not a
 * number of stickers.
 */
function copiesSuggestion(labels: LabelPool[], countsWhole: boolean) {
  const [label] = labels;
  const quantity = labels.length === 1 ? label.assigned_item_quantity : null;
  return countsWhole && quantity && Number.isInteger(quantity)
    ? { quantity, unit: label.assigned_item_unit }
    : null;
}

interface LabelSettingsSidebarProps {
  selectedLabels: LabelPool[];
  printSettings: PrintSettings;
  setPrintSettings: React.Dispatch<React.SetStateAction<PrintSettings>>;
  t: (key: string, options?: Record<string, unknown>) => string;
}

export function LabelSettingsSidebar({
  selectedLabels,
  printSettings,
  setPrintSettings,
  t,
}: LabelSettingsSidebarProps) {
  const singleLabel =
    selectedLabels.length === 1 ? selectedLabels[0] : undefined;
  const labelSizeWithDescription = useSettingsStore(
    (s) => s.labelSizeWithDescription,
  );
  const labelSizeWithoutDescription = useSettingsStore(
    (s) => s.labelSizeWithoutDescription,
  );
  // The unit's step says whether it counts whole things; 750 g typed whole still does
  // not.
  const unitPrecision = useUomPrecisionBySymbol(
    singleLabel?.assigned_item_unit,
  );
  const suggestion = copiesSuggestion(selectedLabels, unitPrecision.isInteger);
  const content = contentOf(printSettings);
  const tooNarrowForDescription =
    hasDescription(content) && printSettings.width < MIN_DESCRIPTION_WIDTH_MM;
  return (
    <div className="w-full md:w-96 md:shrink-0 bg-surface-card md:border-r md:border-border p-4 md:p-6 md:overflow-y-auto space-y-4">
      <div>
        <p
          className={cn(
            "block text-[10px] font-medium text-on-muted uppercase tracking-widest mb-3",
            PHONE_FORM_SECTION_TITLE,
          )}
        >
          {t("previewModal.presets", { ns: "labels" })}
        </p>
        <div className="grid grid-cols-2 gap-2">
          {presetsFor(content).map((preset) => (
            <Button
              key={`${preset.width}×${preset.height}`}
              variant={
                printSettings.width === preset.width &&
                printSettings.height === preset.height
                  ? "default"
                  : "outline"
              }
              aria-pressed={
                printSettings.width === preset.width &&
                printSettings.height === preset.height
              }
              size="sm"
              onClick={() =>
                setPrintSettings({
                  ...printSettings,
                  width: preset.width,
                  height: preset.height,
                })
              }
              className="text-left justify-start"
            >
              {labelPresetName(t, preset)}
            </Button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-1 gap-4">
        <div className="space-y-3">
          <p
            className={cn(
              "block text-[10px] font-medium text-on-muted uppercase tracking-widest",
              PHONE_FORM_SECTION_TITLE,
            )}
          >
            {t("previewModal.globalSettings", { ns: "labels" })}
          </p>
          {/* No filled background (it reads as disabled elsewhere); each label names
              its input for screen readers. */}
          <Input
            label={t("previewModal.labelDescription", { ns: "labels" })}
            type="text"
            value={printSettings.customDescription}
            onChange={(e) =>
              setPrintSettings({
                ...printSettings,
                customDescription: e.target.value,
              })
            }
            placeholder={t("previewModal.labelDescriptionPlaceholder", {
              ns: "labels",
              defaultValue: "e.g. Grandma's Jam",
            })}
          />
        </div>

        <div className="space-y-3">
          <p
            className={cn(
              "block text-[10px] font-medium text-on-muted uppercase tracking-widest",
              PHONE_FORM_SECTION_TITLE,
            )}
          >
            {t("previewModal.customSize", { ns: "labels" })}{" "}
            <span className="normal-case">(mm)</span>
          </p>
          {/* items-end: a label wrapping to two lines (Polish) lifts its box instead
              of pushing its input below the neighbour's. */}
          <div className="field-row grid grid-cols-2 gap-3">
            <Input
              label={
                <>
                  {t("previewModal.width", { ns: "labels" })}{" "}
                  <span className="normal-case">(mm)</span>
                </>
              }
              type="number"
              inputMode="decimal"
              value={printSettings.width}
              onChange={(e) =>
                setPrintSettings({
                  ...printSettings,
                  width: parseFloat(e.target.value) || 0,
                })
              }
              className="dark:[color-scheme:dark]"
            />
            <Input
              label={
                <>
                  {t("previewModal.height", { ns: "labels" })}{" "}
                  <span className="normal-case">(mm)</span>
                </>
              }
              type="number"
              inputMode="decimal"
              value={printSettings.height}
              onChange={(e) =>
                setPrintSettings({
                  ...printSettings,
                  height: parseFloat(e.target.value) || 0,
                })
              }
              className="dark:[color-scheme:dark]"
            />
          </div>
          {tooNarrowForDescription && (
            <p className="text-[10px] text-on-muted leading-relaxed">
              {t("previewModal.descriptionTooNarrow", {
                ns: "labels",
                min: MIN_DESCRIPTION_WIDTH_MM,
              })}
            </p>
          )}
        </div>
      </div>

      <ChoiceGroup
        label={t("previewModal.labelContent", { ns: "labels" })}
        // Wrapped, not gridded: three columns in a 288 px panel break labels over three
        // lines.
        layout="wrap"
        value={content}
        onChange={(id) => {
          const next = id as LabelContent;
          // A remembered size applies only when a description comes or goes; toggling
          // the short code keeps the size just picked or typed.
          const descriptionChanged =
            hasDescription(next) !== hasDescription(content);
          const leftRemembered = hasDescription(content)
            ? labelSizeWithDescription
            : labelSizeWithoutDescription;
          const remembered = hasDescription(next)
            ? labelSizeWithDescription
            : labelSizeWithoutDescription;
          // Only a hand-typed size not yet downloaded or sent stays; presets and
          // remembered sizes follow the content.
          const typedSize =
            !isPresetSize(printSettings) &&
            !matchesSize(printSettings, leftRemembered);
          const size = descriptionChanged
            ? typedSize
              ? null
              : (remembered ?? sizeFollowing(printSettings, next))
            : null;
          setPrintSettings({
            ...printSettings,
            ...CONTENT_STATES[next],
            ...(size ?? {}),
          });
        }}
        options={[
          {
            id: "description",
            label: t("previewModal.content.description", { ns: "labels" }),
          },
          {
            id: "descriptionAndCode",
            label: t("previewModal.content.descriptionAndCode", {
              ns: "labels",
            }),
          },
          {
            id: "codeOnly",
            label: t("previewModal.content.codeOnly", { ns: "labels" }),
          },
          {
            id: "qrOnly",
            label: t("previewModal.content.qrOnly", { ns: "labels" }),
          },
        ]}
      />

      <div className="space-y-3">
        <p
          className={cn(
            "block text-[10px] font-medium text-on-muted uppercase tracking-widest",
            PHONE_FORM_SECTION_TITLE,
          )}
        >
          {t("previewModal.copies", {
            ns: "labels",
            defaultValue: "Copies per label",
          })}
        </p>
        {suggestion && (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                setPrintSettings({
                  ...printSettings,
                  copiesPerLabel: Math.min(MAX_COPIES, suggestion.quantity),
                })
              }
              className="w-full text-left justify-start"
            >
              ↑{" "}
              {t("previewModal.copiesSuggest", {
                ns: "labels",
                defaultValue: "Set to product qty",
              })}
              :{" "}
              {formatQuantityLocalized(t, suggestion.quantity, suggestion.unit)}
            </Button>
            {suggestion.quantity > MAX_COPIES && (
              <p className="text-[10px] text-on-muted leading-relaxed">
                {t("previewModal.copiesCapped", {
                  ns: "labels",
                  max: MAX_COPIES,
                })}
              </p>
            )}
          </>
        )}
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="iconSm"
            onClick={() =>
              setPrintSettings({
                ...printSettings,
                copiesPerLabel: Math.max(1, printSettings.copiesPerLabel - 1),
              })
            }
            aria-label={t("actions.decrease", { ns: "common" })}
          >
            <Minus size={14} />
          </Button>
          <Input
            wrapperClassName="flex-1"
            type="number"
            min={1}
            max={MAX_COPIES}
            value={printSettings.copiesPerLabel}
            onChange={(e) =>
              setPrintSettings({
                ...printSettings,
                copiesPerLabel: Math.max(
                  1,
                  Math.min(MAX_COPIES, parseInt(e.target.value) || 1),
                ),
              })
            }
            aria-label={t("previewModal.copies", { ns: "labels" })}
            className="text-center dark:[color-scheme:dark]"
          />
          <Button
            variant="outline"
            size="iconSm"
            onClick={() =>
              setPrintSettings({
                ...printSettings,
                copiesPerLabel: Math.min(
                  MAX_COPIES,
                  printSettings.copiesPerLabel + 1,
                ),
              })
            }
            aria-label={t("actions.increase", { ns: "common" })}
          >
            <Plus size={14} />
          </Button>
        </div>
        {printSettings.copiesPerLabel > 1 && (
          <p className="text-[10px] text-on-muted leading-relaxed">
            {t("previewModal.copiesTotal", {
              ns: "labels",
              defaultValue: "Total labels to print",
            })}
            :{" "}
            <span className="font-semibold text-on">
              {selectedLabels.length * printSettings.copiesPerLabel}
            </span>
          </p>
        )}
      </div>

      <div className="p-4 bg-surface-raised rounded-2xl border border-border md:block hidden">
        <p className="text-[10px] text-on-secondary leading-relaxed font-medium">
          <span className="font-medium uppercase tracking-wider">
            {t("previewModal.tipTitle", { ns: "labels" })}
          </span>
          <br />
          {t("previewModal.tip", { ns: "labels" })}
        </p>
      </div>
    </div>
  );
}

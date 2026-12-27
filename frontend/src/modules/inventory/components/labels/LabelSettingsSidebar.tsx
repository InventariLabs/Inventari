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
 * Sizes worth offering, by what the label is going to carry.
 *
 * The presets with a description suit a label that carries a sentence; they
 * are wrong for one that carries a square. A QR alone on a 50 x 24 die-cut
 * label leaves three fifths of it blank, and on a sheet there is nothing to
 * trim: the label is the size of the die, so the only lever is which die.
 *
 * The short code sits under the square rather than beside it, so a label
 * carrying only the code is as square as one carrying only the QR. What
 * decides the shape is the description, not the code.
 *
 * The 18 mm high tape presets fit a 24 mm cassette, which prints 18 mm
 * across: 20 mm wide beside nothing but the code, and 50 mm when a sentence
 * shares the label. The narrow tape preset carries no description, and its
 * name says so.
 *
 * A preset carries the word and the two numbers separately, and the button
 * joins them. The names are catalogue keys, so each language translates the
 * word on its own and the size is never baked into a translation. The numbers
 * are the same ones the fields below accept.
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
 * What goes on the label besides the QR — one question, four answers.
 *
 * One radio group, because the word "code" has to mean one thing: the square,
 * or the string STM-K9XP beside it. Each arrangement is named as a whole,
 * including the short code with no caption.
 *
 * The whole choice is visible whichever answer is current, and nothing appears
 * or disappears under the pointer: a conditional row would collapse the panel
 * and move every control below it while somebody reaches for one.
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
 * The size that should follow a change of content, if any.
 *
 * A preset is a guess about the labels somebody has, so it follows the
 * content: pick "QR square only" and the sizes on offer become square ones.
 * A remembered size was saved for the content it came from, so it follows
 * too. A size typed by hand and not yet downloaded or sent — neither a preset
 * nor the size remembered for the content being left — stays exactly where
 * it is.
 *
 * The two tape presets switch into each other: jumping to the first size of
 * the other list would put a 24 mm tape user back on a size that shrinks
 * there (50 x 24 or 24 x 24 instead of 20 x 18).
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
 * The narrowest label that leaves room for a description beside the square.
 *
 * The QR starts from a third of the width and, at half a millimetre per
 * module, takes nearly 15 mm; below 24 mm the caption is left only a few
 * millimetres, and on a 20 x 18 label the renderer has to split a word into
 * fragments at its smallest size. The narrow tape preset carries no
 * description for that reason.
 */
const MIN_DESCRIPTION_WIDTH_MM = 24;

function contentOf(settings: PrintSettings): LabelContent {
  if (settings.qrOnly) return settings.showCode ? "codeOnly" : "qrOnly";
  return settings.showCode ? "descriptionAndCode" : "description";
}

const MAX_COPIES = 200;

/**
 * The stock of the one product a label is on, when it is a count of whole
 * things: 1.2 kg and 750 g are not numbers of stickers.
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
  // The unit's own step says whether its quantity counts whole things. A
  // weight typed as a whole number (750 g) is still not a number of copies.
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
          {/* Plain fields: a filled inset background reads as a disabled field
              everywhere else in the app, so these carry none, and each label
              names its input for a reader. */}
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
          {/* items-end so a label that wraps to two lines lifts its own
              box instead of pushing its input below the neighbour's. In
              English neither wraps; in Polish the first one does. */}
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
        // Flowed, not gridded: three columns in a 288 px panel break
        // "Description and short code" across three lines.
        layout="wrap"
        value={content}
        onChange={(id) => {
          const next = id as LabelContent;
          // A remembered size belongs to what the label carries, so it only
          // applies when a description comes or goes. Adding or dropping the
          // short code keeps the size somebody just picked or typed.
          const descriptionChanged =
            hasDescription(next) !== hasDescription(content);
          const leftRemembered = hasDescription(content)
            ? labelSizeWithDescription
            : labelSizeWithoutDescription;
          const remembered = hasDescription(next)
            ? labelSizeWithDescription
            : labelSizeWithoutDescription;
          // A remembered size follows the content it was saved under, and a
          // preset follows the content too; only a size typed by hand and not
          // yet downloaded or sent stays where it is.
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

/**
 * UI pattern detectors, written once for two consumers:
 * `lint-ui-conventions.mjs` runs those in BLOCKING and fails the `lint:ui` step
 * of `make check-frontend`; `scan-ui-patterns.mjs` runs all and prints counts,
 * to compare runs while a class is drained. Neither runs in pre-commit.
 *
 * A detector is a name, a scan and a sentence saying what it looks for and why
 * it is wrong. Both consumers print the sentence.
 */
import borderWeight from "./border-weight.mjs";
import buttonIconSize from "./button-icon-size.mjs";
import buttonSizeOverride from "./button-size-override.mjs";
import contrastWash from "./contrast-wash.mjs";
import controlHeight from "./control-height.mjs";
import contentSizeUnpadded from "./content-size-unpadded.mjs";
import destructiveOutsideConfirm from "./destructive-outside-confirm.mjs";
import destructiveAsNeutral from "./destructive-as-neutral.mjs";
import detailNotFound from "./detail-not-found.mjs";
import disclosureIndicator from "./disclosure-indicator.mjs";
import errorMessageAsCopy from "./error-message-as-copy.mjs";
import failureAsEmpty from "./failure-as-empty.mjs";
import fieldBoxClass from "./field-box-class.mjs";
import formatWithoutLocale from "./format-without-locale.mjs";
import fieldRowBaseline from "./field-row-baseline.mjs";
import flex1InAColumn from "./flex-1-in-a-column.mjs";
import iconButtonUnnamed from "./icon-button-unnamed.mjs";
import focusRingToken from "./focus-ring-token.mjs";
import footerActionRows from "./footer-action-rows.mjs";
import footerHalfWidth from "./footer-half-width.mjs";
import hoverOnlyReveal from "./hover-only-reveal.mjs";
import heavyWeight from "./heavy-weight.mjs";
import labelLineBox from "./label-line-box.mjs";
import labelWithoutField from "./label-without-field.mjs";
import moneyUnformatted from "./money-unformatted.mjs";
import nativeDateInput from "./native-date-input.mjs";
import numericZIndex from "./numeric-z-index.mjs";
import moneyWithoutCurrency from "./money-without-currency.mjs";
import overflowRow from "./overflow-row.mjs";
import sheetScrollLayer from "./sheet-scroll-layer.mjs";
import slatePaletteLiteral from "./slate-palette-literal.mjs";
import successPaletteLiteral from "./success-palette-literal.mjs";
import writeActionUngated from "./write-action-ungated.mjs";

export const DETECTORS = [
  borderWeight,
  buttonIconSize,
  buttonSizeOverride,
  contrastWash,
  contentSizeUnpadded,
  controlHeight,
  sheetScrollLayer,
  footerHalfWidth,
  footerActionRows,
  overflowRow,
  destructiveOutsideConfirm,
  destructiveAsNeutral,
  detailNotFound,
  disclosureIndicator,
  errorMessageAsCopy,
  failureAsEmpty,
  fieldBoxClass,
  fieldRowBaseline,
  formatWithoutLocale,
  flex1InAColumn,
  focusRingToken,
  hoverOnlyReveal,
  heavyWeight,
  iconButtonUnnamed,
  labelLineBox,
  labelWithoutField,
  moneyUnformatted,
  moneyWithoutCurrency,
  nativeDateInput,
  numericZIndex,
  slatePaletteLiteral,
  successPaletteLiteral,
  writeActionUngated,
];

/**
 * The detectors that fail `lint:ui`.
 *
 * A rule joins when its class is at zero: there is no baseline, and a deliberate
 * exception carries its reason at the call site. `money-without-currency` guards
 * only a missing currency: the two-argument call, without a locale, passes.
 *
 * Deliberately not written: a separate `h-auto` guard (`button-size-override`
 * covers it), and one on a raw `<button>` with vertical padding (day cells,
 * swatches and emoji cells are right; `disclosure-indicator` guards the section
 * header, `control-height` a height written as a number).
 */
export const BLOCKING = new Set([
  "border-weight",
  "content-size-unpadded",
  "control-height",
  "button-icon-size",
  "button-size-override",
  "contrast-wash",
  "destructive-as-neutral",
  "destructive-outside-confirm",
  "detail-not-found",
  "disclosure-indicator",
  "error-message-as-copy",
  "failure-as-empty",
  "field-box-class",
  "field-row-baseline",
  "flex-1-in-a-column",
  "focus-ring-token",
  "format-without-locale",
  "footer-action-rows",
  "footer-half-width",
  "heavy-weight",
  "hover-only-reveal",
  "icon-button-unnamed",
  "label-line-box",
  "label-without-field",
  "money-unformatted",
  "money-without-currency",
  "native-date-input",
  "numeric-z-index",
  "overflow-row",
  "sheet-scroll-layer",
  "slate-palette-literal",
  "success-palette-literal",
  "write-action-ungated",
]);

export function byName(name) {
  return DETECTORS.find((d) => d.name === name);
}

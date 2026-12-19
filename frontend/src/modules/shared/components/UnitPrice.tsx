import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type FocusEventHandler,
} from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/Input";
import { unitLabel } from "@/lib/i18nHelpers";
import {
  currencyPlaces,
  currencySymbol,
  decimalForInput,
  formatUnitPrice,
  typedDecimal,
} from "@/utils/formatters";
import { findUom, useUoms } from "@/modules/shared/hooks/useUoms";
import type { Uom, UomCategory } from "@/types";
import { defaultPriceUnit, ratePerUnit } from "@/modules/shared/lib/priceRate";

type InputProps = Omit<
  ComponentProps<typeof Input>,
  "type" | "value" | "onChange" | "suffix" | "step" | "min"
>;

/** A figure with at least the places its currency writes: 24.9 as 24.90.
 *  `decimalMark` is the one a whole figure takes. */
function padToCurrency(
  figure: string,
  currency: string,
  decimalMark: string,
): string {
  const parts = /^(\d+)(?:([.,])(\d*))?$/.exec(figure);
  if (!parts) return figure;
  const [, whole, mark = decimalMark, fraction = ""] = parts;
  let places: number;
  try {
    places = currencyPlaces(currency);
  } catch {
    return figure;
  }
  return fraction.length < places
    ? `${whole}${mark}${fraction.padEnd(places, "0")}`
    : figure;
}

/** The catalogue unit with this symbol, for a record that carries only the symbol. */
function findUomBySymbol(
  categories: UomCategory[] | undefined,
  symbol: string | null | undefined,
): Uom | null {
  if (!categories || !symbol) return null;
  for (const category of categories) {
    const found = category.uoms?.find((u) => u.symbol === symbol);
    if (found) return found;
  }
  return null;
}

export interface UnitPriceInputProps extends InputProps {
  /** The stored price per `uomId`. */
  value: string;
  /** The unit the stored price is per. A product kept in grams is asked per
   *  kilogram; a line already in kilograms is asked as it is. */
  uomId?: string | null;
  /** The unit's symbol, when the record names only its symbol and no id. */
  uomSymbol?: string | null;
  /** The money the figure is in: named beside the field, and the figure
   *  written with its decimal places. */
  currency?: string | null;
  /** `text` reads and writes the figure with the reader's decimal mark, for
   *  a sheet whose numbers take a comma; the number field is the default. */
  type?: "number" | "text";
  /** The stored price after a typed figure is read in the shown unit. */
  onChange: (value: string) => void;
  onBlur?: FocusEventHandler<HTMLInputElement>;
  onFocus?: FocusEventHandler<HTMLInputElement>;
}

/**
 * A stored unit price, typed in the unit people quote it in.
 *
 * A product kept in grams or millilitres has its price stored per gram or
 * millilitre; a buyer types the price of a kilogram or a litre. The field
 * shows the `defaultPriceUnit` figure with that unit beside it and converts
 * what was typed back into the stored unit, so the record and its totals keep
 * their own precision. A unit with no thousandth neighbour is left as it is.
 */
export function UnitPriceInput({
  value,
  uomId,
  uomSymbol,
  currency,
  type = "number",
  onChange,
  onBlur,
  onFocus,
  ...props
}: UnitPriceInputProps) {
  const { t, i18n } = useTranslation("common");
  const { data: categories } = useUoms();
  const base =
    findUom(categories, uomId) ?? findUomBySymbol(categories, uomSymbol);
  const shown = defaultPriceUnit(categories, base?.id) ?? base;
  const showsAnother = Boolean(base && shown && base.id !== shown.id);
  const suffix = [
    currencySymbol(currency, i18n.language),
    showsAnother && shown ? `/ ${unitLabel(t, shown.symbol)}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const toShown = useCallback(
    (stored: string) => {
      const converted =
        showsAnother && base && shown
          ? (ratePerUnit(stored, "1", base, shown) ?? stored)
          : stored;
      const figure =
        type === "text" ? decimalForInput(converted, 6) : converted;
      if (!currency) return figure;
      // A number field reads a dot; a text one the reader's own mark.
      const mark = type === "text" ? decimalForInput("0.5").charAt(1) : ".";
      return padToCurrency(figure, currency, mark);
    },
    [base, shown, showsAnother, type, currency],
  );
  const toStored = useCallback(
    (typed: string) => {
      const text = type === "text" ? typedDecimal(typed) : typed;
      return text.trim() !== "" && showsAnother && base && shown
        ? (ratePerUnit(text, "1", shown, base) ?? text)
        : text;
    },
    [base, shown, showsAnother, type],
  );

  const [text, setText] = useState(() => toShown(value));
  const [focused, setFocused] = useState(false);
  const last = useRef({ value, unit: shown?.id ?? null, currency });

  useEffect(() => {
    // The unit and the currency arrive after the first draw, and each changes
    // how the same stored figure is written.
    const writingChanged =
      last.current.unit !== (shown?.id ?? null) ||
      last.current.currency !== currency;
    const valueChanged = last.current.value !== value;
    last.current = { value, unit: shown?.id ?? null, currency };
    if (writingChanged || (valueChanged && !focused)) setText(toShown(value));
  }, [value, shown?.id, currency, focused, toShown]);

  return (
    <Input
      {...props}
      type={type}
      inputMode="decimal"
      min={type === "number" ? 0 : undefined}
      step={type === "number" ? "any" : undefined}
      suffix={suffix || undefined}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(toStored(e.target.value));
      }}
      onFocus={(e) => {
        setFocused(true);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocused(false);
        setText(toShown(toStored(text)));
        onBlur?.(e);
      }}
    />
  );
}

export interface UnitPriceTextProps {
  /** The stored price per `uomId`. */
  amount: number | string | null | undefined;
  currency?: string | null;
  /** The unit the stored price is per. */
  uomId?: string | null;
  /** Its symbol, when the unit catalogue does not name the unit. */
  uomSymbol?: string | null;
  /** Styling for the money figure. */
  className?: string;
  /** Styling for the `/ kg` part; the screen's own muted text by default. */
  unitClassName?: string;
  /** False leaves the unit off — for a column that already names it. */
  showUnit?: boolean;
}

/**
 * A stored unit price, shown in the unit people quote it in.
 *
 * The figure is restated per `defaultPriceUnit` when the stored unit is a
 * thousandth of one (a gram price reads per kilogram, a millilitre price per
 * litre) and keeps the places of the stored rate through `formatUnitPrice`.
 * The stored value and the line amount behind it are untouched.
 */
export function UnitPriceText({
  amount,
  currency,
  uomId,
  uomSymbol,
  className,
  unitClassName,
  showUnit = true,
}: UnitPriceTextProps) {
  const { t, i18n } = useTranslation("common");
  const { data: categories } = useUoms();
  const base =
    findUom(categories, uomId) ?? findUomBySymbol(categories, uomSymbol);
  const shown = defaultPriceUnit(categories, base?.id) ?? base;
  const rate = ratePerUnit(String(amount ?? ""), "1", base, shown);
  const showsAnother = Boolean(
    base && shown && base.id !== shown.id && rate !== null,
  );
  const empty = amount == null || amount === "";
  const figure = formatUnitPrice(
    showsAnother ? rate : amount,
    currency,
    i18n.language,
  );
  const symbol = showsAnother
    ? shown?.symbol
    : (base?.symbol ?? uomSymbol ?? null);

  return (
    <>
      <span className={className}>{figure}</span>
      {showUnit && !empty && symbol && (
        <span className={unitClassName ?? "text-xs text-on-muted"}>
          {" / "}
          {unitLabel(t, symbol)}
        </span>
      )}
    </>
  );
}

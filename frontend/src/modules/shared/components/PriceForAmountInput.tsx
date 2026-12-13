import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { unitLabel } from "@/lib/i18nHelpers";
import {
  currencySymbol,
  decimalForInput,
  formatUnitPrice,
  typedDecimal,
} from "@/utils/formatters";
import { findUom, useUoms } from "@/modules/shared/hooks/useUoms";
import {
  defaultPriceUnit,
  priceUnits,
  ratePer,
} from "@/modules/shared/lib/priceRate";

/** A price as it was typed, and the rate it makes. */
export interface PriceForAmount {
  /** What was paid, with a decimal point whatever mark was typed. */
  paid: string;
  /** For how much of `uomId`, likewise. */
  amount: string;
  /** The unit the amount is in, and the rate is per. */
  uomId: string | null;
  /** The price of one `uomId`, or null when the two numbers make none. */
  rate: string | null;
}

interface PriceForAmountInputProps {
  /** The unit the price is about — the line's, the product's stock unit, or
   *  the measure a conversion row states. Its category holds the units the
   *  price can be quoted in. */
  baseUomId: string | null;
  /** The unit the price is quoted per. Without one the field asks per
   *  `defaultPriceUnit` of the base: a kilogram for a gram line. `""` leaves
   *  it for the reader to choose. */
  uomId?: string | null;
  /** What the paid field starts with: a rate per `uomId`. Read once. */
  initialRate?: string;
  currency?: string;
  /** The money the rate under the field is in, when it is not the one the
   *  paid field names: a saved amount in a former currency, restated per
   *  another amount or unit, stays in its own. Defaults to `currency`. */
  rateCurrency?: string | null;
  /** The accessible name of the paid field. */
  label: string;
  onChange: (price: PriceForAmount) => void;
  /** Puts the cursor in the paid field as the field opens — for a field the
   *  reader has just asked to edit, never for one that opens with the page. */
  focusOnOpen?: boolean;
  onKeyDown?: React.KeyboardEventHandler<HTMLElement>;
  /** A test id for the paid field. */
  paidTestId?: string;
}

/**
 * "[2,50] zł za [20] [g ▾]" — a price as people know it.
 *
 * Nobody knows the price of a gram: they know what a bag cost and how much
 * was in it. The field takes both and the unit they are in, and answers with
 * the rate per that unit (`ratePer`). The units offered are those of the
 * base unit's category; a unit the price was quoted in before the line moved
 * to another category stays offered, so the select never names a unit the
 * price is not per. A line with no unit has no amount to ask for, so only
 * the price is asked, and the caption says the unit is still to come. Lays
 * out in one line at a phone's width and wraps rather than pushing the unit
 * off the row.
 *
 * Both numbers are text fields: a number field writes the decimal mark of the
 * browser's own language, not the reader's.
 */
export function PriceForAmountInput({
  baseUomId,
  uomId,
  initialRate,
  currency,
  rateCurrency,
  label,
  onChange,
  focusOnOpen,
  onKeyDown,
  paidTestId,
}: PriceForAmountInputProps) {
  const { t, i18n } = useTranslation("common");
  const { data: categories } = useUoms();
  const [paid, setPaid] = useState(() =>
    initialRate ? decimalForInput(initialRate) : "",
  );
  const [amount, setAmount] = useState("1");
  const errorId = useId();
  const paidErrorId = useId();
  const unitNoteId = useId();
  const paidRef = useRef<HTMLInputElement>(null);
  // Read once: a field that opens unfocused is not pulled to the paid field
  // later, when the reader is already typing in another part of it.
  const [focusAtOpen] = useState(focusOnOpen);
  useEffect(() => {
    if (focusAtOpen) paidRef.current?.focus();
  }, [focusAtOpen]);

  const unitId =
    uomId ?? defaultPriceUnit(categories, baseUomId)?.id ?? baseUomId;
  const unit = findUom(categories, unitId);
  const offered = priceUnits(categories, baseUomId);
  const options =
    unit && !offered.some((u) => u.id === unit.id)
      ? [...offered, unit]
      : offered;
  const rate = ratePer(typedDecimal(paid), typedDecimal(amount));
  const started = paid.trim() !== "";
  const paidInvalid = started && !(Number(typedDecimal(paid)) >= 0);
  const amountInvalid = started && !(Number(typedDecimal(amount)) > 0);
  const unitMissing = started && unitId === "" && options.length > 0;

  const emit = (next: Partial<Omit<PriceForAmount, "rate">>) => {
    const value = { paid, amount, uomId: unitId, ...next };
    const numbers = {
      paid: typedDecimal(value.paid),
      amount: typedDecimal(value.amount),
    };
    onChange({
      ...value,
      ...numbers,
      rate: ratePer(numbers.paid, numbers.amount),
    });
  };

  const symbol = currencySymbol(currency, i18n.language);
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
      <Input
        inputMode="decimal"
        ref={paidRef}
        aria-label={label}
        aria-invalid={paidInvalid || undefined}
        aria-describedby={paidInvalid ? paidErrorId : undefined}
        value={paid}
        onChange={(e) => {
          setPaid(e.target.value);
          emit({ paid: e.target.value });
        }}
        onKeyDown={onKeyDown}
        data-testid={paidTestId}
        wrapperClassName="w-20 shrink-0"
        className="px-2 text-xs"
      />
      {options.length > 0 ? (
        <>
          <span className="text-xs text-on-muted shrink-0">
            {t("priceForAmount.for", { currency: symbol }).trim()}
          </span>
          <Input
            inputMode="decimal"
            aria-label={t("priceForAmount.amount")}
            aria-invalid={amountInvalid || undefined}
            aria-describedby={amountInvalid ? errorId : undefined}
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              emit({ amount: e.target.value });
            }}
            onKeyDown={onKeyDown}
            wrapperClassName="w-14 shrink-0"
            className="px-2 text-xs text-center"
          />
          <NativeSelect
            aria-label={t("priceForAmount.unit")}
            value={unitId ?? ""}
            onChange={(e) => emit({ uomId: e.target.value })}
            onKeyDown={onKeyDown}
            aria-describedby={unitMissing ? unitNoteId : undefined}
            wrapperClassName="w-24 shrink-0"
            className="pl-2 pr-8 text-xs"
          >
            {!unit && (
              <option value="" disabled>
                {t("items:form.unitEmpty")}
              </option>
            )}
            {options.map((u) => (
              <option key={u.id} value={u.id}>
                {unitLabel(t, u.symbol)}
              </option>
            ))}
          </NativeSelect>
        </>
      ) : (
        <span className="text-xs text-on-muted shrink-0">
          {`${t("priceForAmount.for", { currency: symbol }).trim()} …`}
        </span>
      )}
      {rate !== null && Number(typedDecimal(amount)) !== 1 && unit && (
        <p
          className="basis-full text-xs text-on-muted tabular-nums"
          data-testid="price-for-amount-rate"
        >
          {t("priceForAmount.rate", {
            price: formatUnitPrice(
              rate,
              rateCurrency ?? currency,
              i18n.language,
            ),
            unit: unitLabel(t, unit.symbol),
          })}
        </p>
      )}
      {paidInvalid && (
        <p
          id={paidErrorId}
          role="alert"
          className="basis-full text-xs text-red-600 font-medium"
        >
          {t("settings.moduleSettings.notANumber")}
        </p>
      )}
      {unitMissing && (
        <p id={unitNoteId} className="basis-full text-xs text-on-warning">
          {t("priceForAmount.chooseUnit")}
        </p>
      )}
      {amountInvalid && (
        <p
          id={errorId}
          role="alert"
          className="basis-full text-xs text-red-600 font-medium"
        >
          {t("priceForAmount.amountInvalid")}
        </p>
      )}
    </div>
  );
}

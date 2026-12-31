import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/Button";
import { DateInput } from "@/components/ui/DateInput";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { QuantityInput } from "@/components/ui/QuantityInput";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { useQuantityStepCheck } from "@/hooks/useUomPrecision";
import { unitLabel } from "@/lib/i18nHelpers";
import type { Uom } from "@/types";
import { currencySymbol } from "@/utils/formatters";

/** What a person says about a pack: how much, until when, and what it cost. */
export interface PackValues {
  quantity: number;
  uomId: string;
  /** `yyyy-MM-dd`, or "" for no date. */
  expiry: string;
  /** For the whole pack; null when not said. */
  price: number | null;
}

/** The three fields of a pack, for adding one and correcting one. */
export function PackDialog({
  title,
  submitLabel,
  units,
  initial,
  openRemainder = false,
  startOnDate = false,
  complete = true,
  expiryHint,
  pending,
  children,
  onSubmit,
  onClose,
}: {
  title: string;
  submitLabel: string;
  /** The units the amount may be said in; one of them stands as a word. */
  units: Uom[];
  initial: Omit<PackValues, "quantity"> & { quantity: number | "" };
  /** The pack is opened, so part of a piece may be left in it. */
  openRemainder?: boolean;
  /** The amount is already right as a rule, so the date is what is asked. */
  startOnDate?: boolean;
  /** Whether what stands under the fields is filled in. */
  complete?: boolean;
  expiryHint?: string;
  pending: boolean;
  /** What stands under the fields. */
  children?: React.ReactNode;
  onSubmit: (values: PackValues) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(["items", "common"]);
  const formId = useId();
  const currency = useOrganizationCurrency();
  const stepCheck = useQuantityStepCheck();
  const [quantity, setQuantity] = useState<number | "">(initial.quantity);
  const [uomId, setUomId] = useState(initial.uomId);
  const [expiry, setExpiry] = useState(initial.expiry);
  const [price, setPrice] = useState(
    initial.price === null ? "" : String(initial.price),
  );
  // The sheet's own focus trap has run by now, having put focus on Close.
  const amountRow = useRef<HTMLDivElement>(null);
  const dateRow = useRef<HTMLDivElement>(null);
  const [startsOnDate] = useState(startOnDate);
  useEffect(() => {
    // A box to type in on a desktop, a button on a phone: the role is on both.
    if (startsOnDate)
      dateRow.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus();
    else amountRow.current?.querySelector("input")?.focus();
  }, [startsOnDate]);
  const ready =
    complete &&
    typeof quantity === "number" &&
    quantity > 0 &&
    (openRemainder || !stepCheck(quantity, { uomId }));

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!ready || pending) return;
    onSubmit({
      quantity,
      uomId,
      expiry,
      price: price === "" ? null : Number(price),
    });
  };

  return (
    <Sheet open onClose={onClose} zIndex="modal-nested" aria-label={title}>
      <SheetHeader title={title} onClose={onClose} />
      <SheetBody className="p-5">
        <form id={formId} onSubmit={submit} className="space-y-4">
          <div ref={amountRow} className="flex items-end gap-2">
            <QuantityInput
              wrapperClassName="flex-1"
              label={t("packs.howMuch")}
              required
              uomId={uomId}
              allowOpenRemainder={openRemainder}
              unitShownBeside={units.length > 1}
              value={quantity}
              onQuantityChange={(value) => setQuantity(value ?? "")}
            />
            {units.length > 1 && (
              <NativeSelect
                wrapperClassName="w-28"
                aria-label={t("packs.unit")}
                value={uomId}
                onChange={(event) => setUomId(event.target.value)}
              >
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {unitLabel(t, u.symbol)}
                  </option>
                ))}
              </NativeSelect>
            )}
          </div>
          <div ref={dateRow}>
            <DateInput
              label={t("packs.bestBefore")}
              value={expiry}
              onChange={setExpiry}
              presets={["plus1Week", "plus1Month", "plus1Year"]}
            />
            {expiryHint && (
              <p className="mt-1 text-xs text-on-muted">{expiryHint}</p>
            )}
          </div>
          <Input
            label={t("packs.price")}
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            suffix={currencySymbol(currency)}
            placeholder={t("packs.pricePlaceholder")}
            value={price}
            onChange={(event) => setPrice(event.target.value)}
          />
          {children}
        </form>
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className="max-sm:!hidden"
          >
            {t("common:actions.cancel")}
          </Button>
          <Button
            type="submit"
            form={formId}
            disabled={!ready}
            isLoading={pending}
          >
            {submitLabel}
          </Button>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}

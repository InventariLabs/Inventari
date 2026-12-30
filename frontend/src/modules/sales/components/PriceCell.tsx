import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import {
  Input,
  extractApiError,
  moneyForInput,
  typedDecimal,
  typedNumberError,
} from "@/module-sdk";

import type { PriceLine } from "../api/sales";
import {
  useRemoveBasePrice,
  useRemoveCustomerPrice,
  useSetBasePrice,
  useSetCustomerPrice,
} from "../hooks/useSales";
import { useUnitMoney } from "../lib/money";
import type { PriceScope } from "../lib/priceLines";

/** A price as a field that saves as it is left. */
export function PriceCell({
  line,
  currency,
  scope,
  partnerId,
  className,
  bare = false,
  onProblem,
  describedBy,
  ...input
}: {
  line: PriceLine;
  /** The list's own currency; the organization's where it names none. */
  currency: string | null | undefined;
  scope: PriceScope;
  partnerId: string;
  /** The box's place in its row; at the end of a table's column by default. */
  className?: string;
  placeholder?: string;
  /** The number alone, where the currency is named over the column. */
  bare?: boolean;
  /** Told why a price was refused, and `null` once that is over. */
  onProblem?: (problem: string | null) => void;
  /** Where the row says why. */
  describedBy?: string;
}) {
  const { t } = useTranslation("sales");
  const money = useUnitMoney();
  const setBase = useSetBasePrice();
  const setCustomer = useSetCustomerPrice();
  const removeBase = useRemoveBasePrice();
  const removeCustomer = useRemoveCustomerPrice();
  // The plain decimal while being typed in, and left there while it is no number;
  // otherwise the stored price in the reader's money format.
  const [draft, setDraft] = useState<string | null>(null);
  const shown =
    line.price === null || line.price === undefined || line.price === ""
      ? ""
      : bare
        ? moneyForInput(line.price)
        : money(line.price, currency);
  const value = draft ?? shown;
  const refuse = (problem: string) => {
    toast.error(problem);
    onProblem?.(problem);
  };
  const startEditing = () => {
    onProblem?.(null);
    setDraft(
      (typed) =>
        typed ??
        (line.price === null || line.price === undefined || line.price === ""
          ? ""
          : moneyForInput(line.price)),
    );
  };
  // Saves on blur with no button, so it reports the result itself. Awaited rather than
  // callbacks of the call, which would be dropped if leaving the field also leaves the
  // screen.
  const save = async (text: string) => {
    const price = typedDecimal(text);
    const productId = line.product_template_id;
    try {
      if (price === "") {
        if (scope === "base" && line.source === "base") {
          await removeBase.mutateAsync(productId);
        } else if (scope === "customer" && line.source === "customer") {
          await removeCustomer.mutateAsync({ partnerId, productId });
        } else {
          return;
        }
        toast.success(t("prices.removed", { name: line.name }));
        return;
      }
      const stored =
        line.price === null || line.price === undefined || line.price === ""
          ? null
          : Number(line.price);
      if (stored !== null && Number(price) === stored) return;
      if (scope === "base") {
        await setBase.mutateAsync({
          productId,
          price,
          version: line.version ?? undefined,
        });
      } else {
        await setCustomer.mutateAsync({
          partnerId,
          productId,
          price,
          version:
            scope === "customer" && line.source === "customer"
              ? (line.version ?? undefined)
              : undefined,
        });
      }
      toast.success(t("prices.saved", { name: line.name }));
    } catch (error) {
      refuse(extractApiError(error, t("common:errors.actionFailed")));
    }
  };
  const commit = () => {
    if (draft === null) return;
    if (typedNumberError(draft)) {
      refuse(
        t("prices.unreadable", {
          name: line.name,
          typed: draft.trim(),
          example: moneyForInput(1200.5),
        }),
      );
      return;
    }
    setDraft(null);
    void save(draft);
  };
  return (
    <Input
      aria-label={t("prices.priceOf", { name: line.name })}
      inputMode="decimal"
      aria-invalid={describedBy ? true : undefined}
      aria-describedby={describedBy}
      wrapperClassName={className ?? "w-28 md:ml-auto"}
      className="text-right"
      value={value}
      // A row that says why in a place of its own has no room under the box.
      error={onProblem || draft === null ? undefined : typedNumberError(draft)}
      {...input}
      onFocus={startEditing}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}

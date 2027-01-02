import { useLayoutEffect, useRef, useState } from "react";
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
  const before = line.price || null;
  const shown =
    before === null
      ? ""
      : bare
        ? moneyForInput(before)
        : money(before, currency);
  const value = draft ?? shown;
  const refuse = (problem: string) => {
    toast.error(problem);
    onProblem?.(problem);
  };
  const startEditing = () => {
    onProblem?.(null);
    setDraft(
      (typed) => typed ?? (before === null ? "" : moneyForInput(before)),
    );
  };
  // Swapping in the plain decimal drops the selection the browser made on focus, and
  // typing would then add digits to the old price. Unreadable text kept to be corrected
  // is not a new edit, so the caret stays in it.
  const field = useRef<HTMLInputElement>(null);
  const editing = draft !== null;
  useLayoutEffect(() => {
    if (editing) field.current?.select();
  }, [editing]);
  // A click puts its caret after the focus; only the click that opens the field reselects.
  const openedByClick = useRef(false);

  const put = (price: string, version?: number) => {
    const productId = line.product_template_id;
    return scope === "base"
      ? setBase.mutateAsync({ productId, price, version })
      : setCustomer.mutateAsync({ partnerId, productId, price, version });
  };
  const remove = (version?: number) => {
    const productId = line.product_template_id;
    return scope === "base"
      ? removeBase.mutateAsync({ productId, version })
      : removeCustomer.mutateAsync({ partnerId, productId, version });
  };
  const refuseError = (error: unknown) =>
    refuse(extractApiError(error, t("common:errors.actionFailed")));
  // Saves on blur with no button, so it reports the result itself. Awaited rather than
  // callbacks of the call, which would be dropped if leaving the field also leaves the
  // screen.
  const save = async (text: string) => {
    const price = typedDecimal(text);
    const name = line.name;
    // A customer may be shown a list's or the base price; it is not theirs to write back.
    const own = line.source === scope ? before : null;
    const version = own === null ? undefined : (line.version ?? undefined);
    const removed = t("prices.removed", { name });
    const undo = async (over?: number) => {
      try {
        if (own === null) {
          await remove(over);
          toast.success(removed);
        } else {
          await put(own, over);
          toast.success(
            t("prices.saved", { name, price: money(own, currency) }),
          );
        }
      } catch (error) {
        refuseError(error);
      }
    };
    const sayWithUndo = (said: string, over?: number) =>
      toast.success(said, {
        action: {
          label: t("common:actions.undo"),
          onClick: () => void undo(over),
        },
      });
    try {
      if (price === "") {
        if (own === null) return;
        await remove(version);
        sayWithUndo(removed);
        return;
      }
      if (before !== null && Number(price) === Number(before)) return;
      const saved = await put(price, version);
      sayWithUndo(
        before === null
          ? t("prices.saved", { name, price: money(price, currency) })
          : t("prices.changed", {
              name,
              price: money(price, currency),
              old: money(before, currency),
            }),
        saved.version ?? undefined,
      );
    } catch (error) {
      refuseError(error);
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
      ref={field}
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
      onMouseDown={(event) => {
        openedByClick.current =
          draft === null && document.activeElement !== event.currentTarget;
      }}
      onMouseUp={(event) => {
        if (!openedByClick.current) return;
        // Safari drops the selection after this event unless told not to.
        event.preventDefault();
        const box = event.currentTarget;
        // A stretch dragged over on purpose stays as it was dragged.
        if (box.selectionStart === box.selectionEnd) box.select();
        openedByClick.current = false;
      }}
      onFocus={startEditing}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}

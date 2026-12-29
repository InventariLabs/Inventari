import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";

import { Button, Input, formatQuantityLocale } from "@/module-sdk";

import type { LineCheck } from "../api/rentals";
import type { useBookingPrices } from "../hooks/useBookingPrices";
import { countedText, useMoney } from "../lib/money";
import type { LineDraft } from "../lib/shelf";
import { LineConflict } from "./LineConflict";
import { PriceSection } from "./PriceSection";

export type BillRow = {
  line: LineDraft;
  name: string;
  /** What tells a unit from its neighbours. */
  mark?: string | null;
  /** The catalogue no longer lists it: it cannot be booked. */
  gone: boolean;
  failure?: LineCheck;
};

function Row({
  row,
  price,
  onUpdate,
  onRemove,
  onMoveWindow,
}: {
  row: BillRow;
  price: ReturnType<typeof useBookingPrices>;
  onUpdate: (patch: Partial<LineDraft>) => void;
  onRemove: () => void;
  onMoveWindow: (startsAt: string, endsAt: string) => void;
}) {
  const { t } = useTranslation("rentals");
  const money = useMoney();
  const { line, name, mark, gone, failure } = row;
  const priced = price.lineOf(line.key);
  return (
    <li className="flex flex-col gap-1.5 py-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 break-words text-sm font-medium">
          {name}
          {mark ? ` · ${mark}` : ""}
          <span className="whitespace-nowrap tabular-nums">
            {" "}
            × {formatQuantityLocale(line.quantity)}
          </span>
        </span>
        {priced ? (
          <span className="whitespace-nowrap text-sm font-medium tabular-nums">
            {money(priced.amount, price.prices?.currency)}
          </span>
        ) : null}
      </div>
      {priced ? (
        <span className="text-xs text-on-muted">
          {countedText(t, priced.counted)}
        </span>
      ) : null}
      {gone ? (
        <p role="alert" className="m-0 text-xs font-medium text-on-danger">
          {t("bill.gone")}
        </p>
      ) : null}
      {failure ? (
        <LineConflict
          line={line}
          check={failure}
          onUpdate={onUpdate}
          onMoveWindow={onMoveWindow}
        />
      ) : null}
      {gone || failure ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          leftIcon={<Trash2 className="h-4 w-4" />}
          onClick={onRemove}
        >
          {t("form.removeLine")}
        </Button>
      ) : null}
    </li>
  );
}

/** Who takes it, what it comes to, and the note: the other half of the page. */
export function NewBookingBill({
  borrower,
  rows,
  price,
  note,
  onNote,
  onUpdate,
  onRemove,
  onMoveWindow,
  footer,
}: {
  borrower: ReactNode;
  rows: BillRow[];
  price: ReturnType<typeof useBookingPrices>;
  note: string;
  onNote: (value: string) => void;
  onUpdate: (key: number, patch: Partial<LineDraft>) => void;
  onRemove: (key: number) => void;
  onMoveWindow: (startsAt: string, endsAt: string) => void;
  /** The button that books, where the page draws it here. */
  footer?: ReactNode;
}) {
  const { t } = useTranslation("rentals");
  return (
    <div className="flex flex-col gap-4 rounded-xl border border-border bg-surface-card p-4">
      {borrower}
      <section aria-label={t("bill.title")} className="flex flex-col gap-2">
        <h2 className="m-0 text-sm font-semibold">{t("bill.title")}</h2>
        {rows.length ? (
          <ul className="m-0 list-none divide-y divide-border p-0">
            {rows.map((row) => (
              <Row
                key={row.line.key}
                row={row}
                price={price}
                onUpdate={(patch) => onUpdate(row.line.key, patch)}
                onRemove={() => onRemove(row.line.key)}
                onMoveWindow={onMoveWindow}
              />
            ))}
          </ul>
        ) : (
          <p className="m-0 text-sm text-on-muted">{t("bill.empty")}</p>
        )}
      </section>
      {price.prices ? (
        <PriceSection
          prices={price.prices}
          manual={price.manual}
          onManual={price.setManual}
        />
      ) : null}
      <Input
        label={t("form.note")}
        value={note}
        onChange={(event) => onNote(event.target.value)}
        placeholder={t("form.notePlaceholder")}
      />
      {footer}
    </div>
  );
}

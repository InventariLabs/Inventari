import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DateInput } from "@/components/ui/DateInput";
import { Input } from "@/components/ui/Input";
import { QuantityInput } from "@/components/ui/QuantityInput";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import type {
  WmsReceiveLine,
  WmsReceiveLotPartInput,
  WmsReceiveTracking,
} from "@/modules/warehouse/api/documents_receiving";
import { ScanToFill } from "../ScanToFill";
import { newUuid } from "@/module-sdk";

interface Props {
  line: WmsReceiveLine;
  /** The count set on the card: what the first lot starts with. */
  initialQuantity: number;
  /** The lot and date the card showed, read off the goods' code. */
  initialLot?: WmsReceiveTracking;
  /** The sheet opened by itself, to ask which lot the added goods are of. */
  asked?: boolean;
  isLoading: boolean;
  serverError?: string | null;
  /** Kept mounted, out of sight, while a question it raised is open. */
  hidden?: boolean;
  /** The line's whole count, and the lots it is in. */
  onConfirm: (total: number, parts: WmsReceiveLotPartInput[]) => void;
  onCancel: () => void;
}

interface LotRow {
  key: string;
  lot: string;
  expiry: string;
  quantity: number | null;
  /** The date is still the product card's suggestion for a new lot. */
  suggested: boolean;
  /** An answer already given about this lot's date, kept with it. */
  rejected: string | null;
}

function blankRow(quantity: number | null = null): LotRow {
  return {
    key: newUuid(),
    lot: "",
    expiry: "",
    quantity,
    suggested: false,
    rejected: null,
  };
}

function withLot(rows: LotRow[], read: WmsReceiveTracking): LotRow[] {
  const lot = read.batch_number ?? "";
  const expiry = read.expiry_date ?? "";
  const suggested = Boolean(read.expiry_suggested && expiry);
  if (rows.some((row) => row.lot === lot && row.expiry === expiry)) return rows;
  const empty = rows.findIndex((row) => !row.lot && !row.expiry);
  return rows.map((row, at) =>
    at === empty ? { ...row, lot, expiry, suggested } : row,
  );
}

/** What the count on the card adds to the lots the line holds. */
function addedTo(line: WmsReceiveLine, quantity: number): number {
  const held = (line.parts ?? []).reduce(
    (sum, part) => sum + Number(part.quantity),
    0,
  );
  return Number(Math.max(0, quantity - held).toFixed(6));
}

/**
 * The lots the line already holds, and one to fill in with what the count adds
 * to them.
 */
function startingRows(line: WmsReceiveLine, quantity: number): LotRow[] {
  const held = (line.parts ?? []).map((part) => ({
    key: newUuid(),
    lot: part.batch_number ?? "",
    expiry: part.expiry_date ?? "",
    quantity: Number(part.quantity),
    suggested: false,
    rejected: part.rejected_expiry_date ?? null,
  }));
  if (held.length === 0) return [blankRow(quantity), blankRow()];
  const added = addedTo(line, quantity);
  if (held.length > 1 && !added) return held;
  return [...held, blankRow(added || null)];
}

/**
 * One line of a delivery shared out between its lots, each with the number and
 * date off its own packs and how many came. Their sum is what arrived on the
 * line.
 */
export default function WmsLotPartsSheet({
  line,
  initialQuantity,
  initialLot,
  asked,
  isLoading,
  serverError,
  hidden,
  onConfirm,
  onCancel,
}: Props) {
  const { t } = useTranslation(["warehouse", "common"]);
  const [rows, setRows] = useState(() => {
    const starting = startingRows(line, initialQuantity);
    return initialLot ? withLot(starting, initialLot) : starting;
  });
  const [incomplete, setIncomplete] = useState(false);
  const total = Number(
    rows.reduce((sum, row) => sum + (row.quantity ?? 0), 0).toFixed(6),
  );
  const error = incomplete ? t("receiving.lots.quantityRequired") : serverError;

  const change = (key: string, patch: Partial<LotRow>) => {
    setIncomplete(false);
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    );
  };

  const confirm = () => {
    if (rows.some((row) => !row.quantity || row.quantity <= 0)) {
      setIncomplete(true);
      return;
    }
    onConfirm(
      total,
      rows.map((row) => ({
        batch_number: row.lot.trim() || null,
        expiry_date: row.expiry || null,
        ...(row.suggested && row.expiry ? { expiry_suggested: true } : {}),
        quantity: String(row.quantity),
        rejected_expiry_date: row.rejected,
      })),
    );
  };

  return (
    <Sheet
      open={!hidden}
      onClose={onCancel}
      dismissible={!isLoading}
      zIndex="modal-nested"
      maxWidth="md"
      aria-label={t("receiving.lots.title")}
    >
      <SheetHeader
        title={t("receiving.lots.title")}
        onClose={onCancel}
        closeDisabled={isLoading}
      />
      <SheetBody className="space-y-4 p-5">
        <p className="text-sm text-on-secondary">
          {line.product_name} —{" "}
          {asked
            ? t("receiving.lots.which", {
                quantity: formatQuantityLocalized(
                  t,
                  addedTo(line, initialQuantity),
                  line.uom_symbol,
                ),
              })
            : t("receiving.lots.hint")}
        </p>
        {rows.map((row, index) => {
          const number = index + 1;
          return (
            <fieldset
              key={row.key}
              className="space-y-3 rounded-lg border border-border p-3"
            >
              <legend className="px-1 text-sm font-medium text-on">
                {t("receiving.lots.group", { number })}
              </legend>
              <Input
                label={t("receiving.lotExpiry.lot")}
                value={row.lot}
                maxLength={100}
                // A new number or date is a new answer to give.
                onChange={(event) =>
                  change(row.key, { lot: event.target.value, rejected: null })
                }
              />
              <ScanToFill
                label={t("receiving.lotExpiry.scanLot")}
                onCode={(code) =>
                  change(row.key, { lot: code.slice(0, 100), rejected: null })
                }
              />
              <DateInput
                label={t("receiving.lotExpiry.expiry")}
                value={row.expiry}
                onChange={(expiry) =>
                  change(row.key, {
                    expiry,
                    suggested: false,
                    rejected: null,
                  })
                }
                presets={["plus1Week", "plus1Month", "plus6Months"]}
              />
              <div className="flex items-end justify-between gap-3">
                <QuantityInput
                  uomSymbol={line.uom_symbol}
                  min={0}
                  label={t("receiving.lots.quantity")}
                  value={row.quantity ?? ""}
                  onQuantityChange={(quantity) => change(row.key, { quantity })}
                  wrapperClassName="w-32"
                />
                {rows.length > 1 && (
                  <Button
                    variant="ghostDanger"
                    size="icon"
                    aria-label={t("receiving.lots.remove", {
                      name: row.lot.trim() ? row.lot.trim() : number,
                    })}
                    onClick={() =>
                      setRows((current) =>
                        current.filter((other) => other.key !== row.key),
                      )
                    }
                  >
                    <Trash2 size={16} />
                  </Button>
                )}
              </div>
            </fieldset>
          );
        })}
        <Button
          variant="ghost"
          className="w-full"
          leftIcon={<Plus size={16} />}
          onClick={() => setRows((current) => [...current, blankRow()])}
        >
          {t("receiving.lots.add")}
        </Button>
      </SheetBody>
      <SheetFooter>
        {error && (
          <p role="alert" className="mb-2 text-sm text-on-danger">
            {error}
          </p>
        )}
        <p role="status" className="mb-2 text-sm font-medium text-on">
          {t("receiving.lots.total", {
            quantity: formatQuantityLocalized(t, total, line.uom_symbol),
          })}
        </p>
        <SheetActions>
          <Button variant="outline" onClick={onCancel} disabled={isLoading}>
            {t("common:form.cancel")}
          </Button>
          <Button saves onClick={confirm} isLoading={isLoading}>
            {t("receiving.lots.confirm")}
          </Button>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}

/**
 * Freight, duty and insurance on a receipt — and what they do to the price.
 *
 * The point of the section is the last column: a person has to see that the
 * unit cost becomes 12.00 instead of 10.00 *before* they post. Afterwards
 * the answer is a refusal, because the goods may already have left and
 * spreading the invoice over what remains needs a general ledger this
 * product deliberately does not have.
 */
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { useCanManage, useCanWrite } from "@/hooks/useCanWrite";
import { useMoney } from "@/hooks/useMoney";
import { UnitPriceText } from "@/modules/shared/components/UnitPrice";
import { TableOrCards, useOrganizationCurrency } from "@/module-sdk";
import { extractApiError } from "@/lib/errors";
import { currencySymbol, typedDecimal } from "@/utils/formatters";
import {
  useAddExtraCost,
  useExtraCosts,
  useRemoveExtraCost,
} from "@/modules/warehouse/hooks/useExtraCosts";
import type {
  ExtraCostAllocation,
  ExtraCostKind,
  ExtraCostsView,
} from "@/modules/warehouse/api/extraCosts";

const KINDS: ExtraCostKind[] = ["freight", "duty", "insurance", "other"];
const METHODS: ExtraCostAllocation[] = ["value", "quantity", "weight"];

export function DocumentExtraCostsSection({
  documentId,
}: {
  documentId: string;
}) {
  const { t, i18n } = useTranslation(["warehouse", "common"]);
  const money = useMoney();
  const orgCurrency = useOrganizationCurrency();
  const canWrite = useCanWrite("warehouse");
  const canManage = useCanManage("warehouse");
  const { data } = useExtraCosts(documentId);
  const add = useAddExtraCost(documentId);
  const remove = useRemoveExtraCost(documentId);

  const [kind, setKind] = useState<ExtraCostKind>("freight");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<ExtraCostAllocation>("value");

  if (!data) return null;
  // The receipt has to be open, and the API takes a cost, or takes one off,
  // only from an account that writes to the warehouse and also manages it.
  const editable = data.editable && canWrite && canManage;
  // With no form and no cost the section would be a list with no rows.
  if (!editable && data.costs.length === 0) return null;

  const submit = () => {
    const value = typedDecimal(amount);
    if (!value) return;
    add.mutate(
      { kind, amount: value, allocation_method: method },
      {
        onSuccess: () => setAmount(""),
        onError: (error) =>
          toast.error(
            extractApiError(error, t("warehouse:extraCosts.addFailed")),
          ),
      },
    );
  };

  return (
    <Card className="p-4 sm:p-6 space-y-4">
      <div>
        <h2 className="text-sm md:text-lg font-semibold text-on">
          {t("warehouse:extraCosts.title")}
        </h2>
        <p className="text-sm text-on-secondary mt-1">
          {t("warehouse:extraCosts.subtitle")}
        </p>
      </div>

      {data.costs.length > 0 && (
        <ul className="divide-y divide-border border border-border rounded-xl overflow-hidden">
          {data.costs.map((cost) => (
            <li
              key={cost.id}
              className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm"
            >
              <span className="text-on">
                {t(`warehouse:extraCosts.kind.${cost.kind}`, {
                  defaultValue: cost.kind,
                })}
                <span className="text-on-muted">
                  {" · "}
                  {t(`warehouse:extraCosts.method.${cost.allocation_method}`, {
                    defaultValue: cost.allocation_method,
                  })}
                </span>
              </span>
              <span className="flex items-center gap-3">
                <span className="tabular-nums text-on">
                  {money(Number(cost.amount), data.currency)}
                </span>
                {editable && (
                  <Button
                    variant="ghostDanger"
                    size="icon"
                    aria-label={t("warehouse:extraCosts.removeLabel")}
                    onClick={() => remove.mutate(cost.id)}
                  >
                    <Trash2 size={16} />
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}

      {editable && (
        <div className="flex flex-wrap items-end gap-3">
          <NativeSelect
            label={t("warehouse:extraCosts.kindLabel")}
            wrapperClassName="w-full sm:w-40"
            value={kind}
            onChange={(event) => setKind(event.target.value as ExtraCostKind)}
          >
            {KINDS.map((value) => (
              <option key={value} value={value}>
                {t(`warehouse:extraCosts.kind.${value}`)}
              </option>
            ))}
          </NativeSelect>
          <Input
            label={t("warehouse:extraCosts.amountLabel")}
            wrapperClassName="w-full sm:w-32"
            inputMode="decimal"
            suffix={
              currencySymbol(data.currency ?? orgCurrency, i18n.language) ||
              undefined
            }
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
          <NativeSelect
            label={t("warehouse:extraCosts.methodLabel")}
            wrapperClassName="w-full sm:w-44"
            value={method}
            onChange={(event) =>
              setMethod(event.target.value as ExtraCostAllocation)
            }
          >
            {METHODS.map((value) => (
              <option key={value} value={value}>
                {t(`warehouse:extraCosts.method.${value}`)}
              </option>
            ))}
          </NativeSelect>
          <Button
            leftIcon={<Plus size={16} />}
            onClick={submit}
            isLoading={add.isPending}
            disabled={!amount.trim()}
          >
            {t("common:actions.add")}
          </Button>
        </div>
      )}

      {data.fell_back.length > 0 && (
        // Value allocation needs values and weight allocation needs weights;
        // a share of a total of zero is a division by zero, not a cost.
        <p className="text-xs text-on-muted">
          {t("warehouse:extraCosts.fellBack")}
        </p>
      )}

      {data.lines.length > 0 && (
        // Four columns of names and prices do not fit a phone, where the last
        // one, the point of the section, would stand off the card.
        <TableOrCards
          below="sm"
          table={<CostLinesTable lines={data.lines} currency={data.currency} />}
          cards={<CostLinesCards lines={data.lines} currency={data.currency} />}
        />
      )}
    </Card>
  );
}

type ExtraCostLine = NonNullable<ExtraCostsView["lines"]>[number];

interface CostLinesProps {
  lines: ExtraCostLine[];
  currency: ExtraCostsView["currency"];
}

/** The three figures of a line, under the headings both layouts print. */
function useLineFigures(currency: ExtraCostsView["currency"]) {
  const { t } = useTranslation("warehouse");
  const money = useMoney();
  const unitPrice = (amount: string | null | undefined, line: ExtraCostLine) =>
    amount != null ? (
      <UnitPriceText
        amount={amount}
        currency={currency}
        uomId={line.uom_id}
        uomSymbol={line.uom_symbol}
      />
    ) : (
      "—"
    );
  return [
    {
      key: "unitPrice",
      label: t("extraCosts.columns.unitPrice"),
      value: (line: ExtraCostLine) => unitPrice(line.unit_price, line),
    },
    {
      key: "share",
      label: t("extraCosts.columns.share"),
      value: (line: ExtraCostLine) =>
        Number(line.surcharge) > 0
          ? money(Number(line.surcharge), currency)
          : "—",
    },
    {
      key: "unitCostAfter",
      label: t("extraCosts.columns.unitCostAfter"),
      value: (line: ExtraCostLine) => unitPrice(line.unit_cost_after, line),
    },
  ];
}

function CostLinesTable({ lines, currency }: CostLinesProps) {
  const { t } = useTranslation("warehouse");
  const figures = useLineFigures(currency);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left border-collapse text-sm">
        <thead>
          <tr className="border-b border-border text-xs font-medium text-on-secondary uppercase tracking-wider">
            <th scope="col" className="py-2 pr-3">
              {t("extraCosts.columns.line")}
            </th>
            {figures.map((figure) => (
              <th
                key={figure.key}
                scope="col"
                className="py-2 px-3 last:pr-0 text-right"
              >
                {figure.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr
              key={line.line_id}
              className="border-b border-border last:border-0"
            >
              <td className="py-2 pr-3 text-on">{line.product_name ?? "—"}</td>
              {figures.map((figure) => (
                <td
                  key={figure.key}
                  className="py-2 px-3 last:pr-0 text-right tabular-nums text-on-secondary last:font-medium last:text-on"
                >
                  {figure.value(line)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CostLinesCards({ lines, currency }: CostLinesProps) {
  const figures = useLineFigures(currency);
  return (
    <ul className="divide-y divide-border text-sm">
      {lines.map((line) => (
        <li key={line.line_id} className="py-2">
          <p className="row-name font-medium text-on">
            {line.product_name ?? "—"}
          </p>
          <dl className="mt-1 grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5">
            {figures.map((figure) => (
              <Fragment key={figure.key}>
                <dt className="text-on-muted">{figure.label}</dt>
                <dd className="text-right tabular-nums text-on">
                  {figure.value(line)}
                </dd>
              </Fragment>
            ))}
          </dl>
        </li>
      ))}
    </ul>
  );
}

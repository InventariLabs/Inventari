/**
 * /inventory/stock/value-movement: stock value at a period's opening, what moved it,
 * and at its closing. Opening and closing are the stock-on-a-date report for the eve of
 * the first day and for the last; the lines between come from cost layers. A period
 * opening before the ledger's first movement is refused with the boundary named,
 * printed where the table would be.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FileDown, Info } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { DateInput } from "@/components/ui/DateInput";
import LoadingSpinner from "@/components/LoadingSpinner";
import { QueryError } from "@/components/ui/QueryResult";
import { useFilteredList } from "@/hooks/useFilteredList";
import { useInventoryValueVisibility } from "@/modules/shared/hooks/useShowInventoryValue";
import { useHasPermission } from "@/hooks/useHasPermission";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useMoney } from "@/hooks/useMoney";
import { extractApiError, isServerRefusal } from "@/lib/errors";
import {
  stockValueMovementApi,
  type StockValueMovement,
} from "../api/stockValueMovement";
import { downloadBlob } from "@/utils/helpers";
import { formatDate, todayIso } from "@/utils/formatters";
import { useStockValueMovement } from "../hooks/useStockValueMovement";

/** Whether the address names a calendar day. */
function isDay(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(new Date(`${value}T00:00`).getTime())
  );
}

type LineKey =
  | "receipts"
  | "internal_receipts"
  | "used"
  | "disposed"
  | "dispatched"
  | "other_issues"
  | "work_in_progress_change"
  | "other_changes";

export default function StockValueMovementPage() {
  const { t } = useTranslation(["inventory", "common"]);
  const { setHeader } = useModulePageHeader();
  const money = useMoney();
  // The statement is all value: where the organization withholds it, say so and offer
  // no period or file.
  const visibility = useInventoryValueVisibility();
  const showInventoryValue = visibility === true;

  // The period lives in the address (refresh and copied links keep it); it opens on the
  // current month.
  const [today] = useState(todayIso);
  const filters = useFilteredList(
    {
      from: { default: "", urlKey: "from" },
      to: { default: today, urlKey: "to" },
    },
    { limit: 1 },
  );
  const to = isDay(String(filters.values.to))
    ? String(filters.values.to)
    : today;
  // With no first day (fresh page, or the as-of screen's link naming only the last),
  // the server opens on the 1st of that day's month, or the ledger's first openable
  // day, so a new organization gets no refusal; the field shows the day returned.
  const pickedFrom = isDay(String(filters.values.from))
    ? String(filters.values.from)
    : null;
  useEffect(() => {
    setHeader({
      title: t("inventory:valueMovement.title"),
      subtitle: t("inventory:valueMovement.subtitle"),
    });
  }, [setHeader, t]);

  const query = pickedFrom
    ? { date_from: pickedFrom, date_to: to }
    : { date_to: to };
  const {
    data: statement,
    isLoading,
    isError,
    error,
    refetch,
  } = useStockValueMovement(query, showInventoryValue);
  // Empty while loading or refused rather than a day of its own.
  const from = pickedFrom ?? statement?.date_from ?? "";

  const download = async () => {
    try {
      toast.loading(t("common:actions.exporting"), { id: "value-movement" });
      const blob = await stockValueMovementApi.exportXlsx(query);
      downloadBlob(blob, `value_movement_${from}_${to}.xlsx`);
      toast.success(t("common:actions.exportSuccess"), {
        id: "value-movement",
      });
    } catch (caught) {
      toast.error(extractApiError(caught, t("common:actions.exportError")), {
        id: "value-movement",
      });
    }
  };

  if (visibility === undefined) return <LoadingSpinner />;
  if (!visibility) return <ValueHidden />;

  return (
    <div className="space-y-4 md:space-y-6">
      <Card className="p-4">
        <div className="flex flex-wrap items-end gap-3">
          <DateInput
            label={t("inventory:valueMovement.from")}
            value={from}
            onChange={(value) => filters.setFilter("from", value)}
            wrapperClassName="w-full sm:w-48"
          />
          <DateInput
            label={t("inventory:valueMovement.to")}
            value={to}
            onChange={(value) => filters.setFilter("to", value || today)}
            presets={["today", "yesterday"]}
            wrapperClassName="w-full sm:w-48"
          />
          <div className="sm:ml-auto">
            <Button
              variant="outline"
              leftIcon={<FileDown size={16} />}
              onClick={() => void download()}
              disabled={!statement || statement.value_source == null}
            >
              {t("common:actions.export")}
            </Button>
          </div>
        </div>
      </Card>

      {isLoading ? (
        <LoadingSpinner />
      ) : isError && !isServerRefusal(error) ? (
        <QueryError error={error} onRetry={() => void refetch()} />
      ) : isError ? (
        // The refusal is the answer: the ledger's start day, or a period ending before
        // it begins.
        <Card className="p-4">
          <div className="flex items-start gap-2 text-on-secondary" role="note">
            <Info size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
            <p className="text-sm">
              {extractApiError(
                error,
                t("inventory:valueMovement.cannotAnswer"),
              )}
            </p>
          </div>
        </Card>
      ) : statement ? (
        <Statement statement={statement} money={money} />
      ) : null}
    </div>
  );
}

/** Why there is no statement, and where the switch that hides it lives. */
function ValueHidden() {
  const { t } = useTranslation(["inventory", "common"]);
  const isAdmin = useHasPermission("admin:access");
  return (
    <Card className="p-4">
      <div className="flex items-start gap-2 text-on-secondary" role="note">
        <Info size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
        <div className="space-y-2 text-sm">
          <p>{t("inventory:valueMovement.valueHidden")}</p>
          {isAdmin ? (
            <Link
              to="/settings/modules/stats"
              className="inline-flex min-h-touch items-center font-medium text-on-primary underline md:min-h-6"
            >
              {t("inventory:valueMovement.openStatsSettings")}
            </Link>
          ) : (
            <p>{t("inventory:valueMovement.askAdministrator")}</p>
          )}
        </div>
      </div>
    </Card>
  );
}

interface StatementProps {
  statement: StockValueMovement;
  money: (amount: number | string | null | undefined) => string;
}

function Statement({ statement, money }: StatementProps) {
  const { t } = useTranslation(["inventory"]);
  const excludedCurrencies = statement.excluded_currencies ?? [];
  const excludedCurrenciesText = excludedCurrencies.join(", ");
  const excludedMovements =
    (statement.excluded_currency_receipts ?? 0) +
    (statement.excluded_currency_issues ?? 0);
  // With no movement, stock in the former currency alone can be what the statement
  // cannot state.
  const excludedProducts = statement.excluded_currency_products ?? 0;

  // No cost history means quantities and no figure: say so. History in another currency
  // is not that case.
  if (statement.value_source == null || statement.opening_value == null) {
    return (
      <Card className="p-4">
        <div className="flex items-start gap-2 text-on-secondary" role="note">
          <Info size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
          <p className="text-sm">
            {excludedMovements > 0
              ? t("inventory:valueMovement.formerCurrency", {
                  count: excludedMovements,
                  currencies: excludedCurrenciesText,
                  currency: statement.currency ?? "",
                })
              : excludedProducts > 0
                ? t("inventory:valueMovement.formerCurrencyProducts", {
                    count: excludedProducts,
                    currencies: excludedCurrenciesText,
                    currency: statement.currency ?? "",
                  })
                : t("inventory:valueMovement.noValueSource")}
          </p>
        </div>
      </Card>
    );
  }

  // The first three lines always print; the rest only when non-zero.
  const lines: { key: LineKey; label: string; always: boolean }[] = [
    {
      key: "receipts",
      label: t("inventory:valueMovement.lines.receipts"),
      always: true,
    },
    {
      key: "internal_receipts",
      label: t("inventory:valueMovement.lines.internal_receipts"),
      always: false,
    },
    {
      key: "used",
      label: t("inventory:valueMovement.lines.used"),
      always: true,
    },
    {
      key: "disposed",
      label: t("inventory:valueMovement.lines.disposed"),
      always: true,
    },
    {
      key: "dispatched",
      label: t("inventory:valueMovement.lines.dispatched"),
      always: false,
    },
    {
      key: "other_issues",
      label: t("inventory:valueMovement.lines.other_issues"),
      always: false,
    },
    {
      key: "work_in_progress_change",
      label: t("inventory:valueMovement.lines.work_in_progress_change"),
      always: false,
    },
    {
      key: "other_changes",
      label: t("inventory:valueMovement.lines.other_changes"),
      always: false,
    },
  ];
  const shown = lines.filter(
    ({ key, always }) => always || Number(statement[key] ?? 0) !== 0,
  );

  return (
    <>
      <div className="bg-surface-card rounded-xl sm:rounded-2xl shadow-sm border border-border overflow-hidden">
        <div className="relative overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <caption className="sr-only">
              {t("inventory:valueMovement.caption", {
                from: formatDate(statement.date_from),
                to: formatDate(statement.date_to),
                organization: statement.organization_name ?? "",
              })}
            </caption>
            <thead>
              <tr className="bg-surface-raised border-b border-border text-xs font-medium text-on-secondary uppercase tracking-wider">
                <th scope="col" className="px-4 py-3">
                  {t("inventory:valueMovement.columns.line")}
                </th>
                <th scope="col" className="px-4 py-3 text-right">
                  {t("inventory:valueMovement.columns.value")}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-border text-sm font-semibold bg-surface-raised">
                <th scope="row" className="px-4 py-3 text-left text-on">
                  {t("inventory:valueMovement.opening", {
                    date: formatDate(statement.date_from),
                  })}
                </th>
                <td className="px-4 py-3 text-right tabular-nums text-on whitespace-nowrap">
                  {money(Number(statement.opening_value))}
                </td>
              </tr>
              {shown.map(({ key, label }) => (
                <tr key={key} className="border-b border-border text-sm">
                  <th
                    scope="row"
                    className="px-4 py-2.5 text-left font-normal text-on"
                  >
                    {label}
                  </th>
                  <td className="px-4 py-2.5 text-right tabular-nums text-on whitespace-nowrap">
                    {money(Number(statement[key] ?? 0))}
                  </td>
                </tr>
              ))}
              <tr className="text-sm font-semibold bg-surface-raised">
                <th scope="row" className="px-4 py-3 text-left text-on">
                  {t("inventory:valueMovement.closing", {
                    date: formatDate(statement.date_to),
                  })}
                </th>
                <td className="px-4 py-3 text-right tabular-nums text-on whitespace-nowrap">
                  {money(Number(statement.closing_value))}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="space-y-1 text-xs text-on-muted px-1">
        <p>
          {t("inventory:valueMovement.completeFrom", {
            date: formatDate(statement.complete_from),
          })}
        </p>
        {excludedMovements > 0 && (
          <p>
            {t("inventory:valueMovement.excludedCurrency", {
              count: excludedMovements,
              currencies: excludedCurrenciesText,
              currency: statement.currency ?? "",
            })}
          </p>
        )}
      </div>
    </>
  );
}

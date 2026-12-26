import { useState } from "react";
import { Link } from "react-router-dom";
import type { TFunction } from "i18next";
import { useCanManage, useCanWrite } from "@/hooks/useCanWrite";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Lock, Unlock } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Select } from "@/components/ui/Select";
import { formatDateTime, formatMonthName } from "@/utils/formatters";
import LoadingSpinner from "@/components/LoadingSpinner";
import { QueryFailure } from "@/components/ui/QueryResult";
import {
  useInventoryPeriods,
  useClosePeriod,
  useReopenPeriod,
  useOpenDocumentsInPeriod,
} from "@/modules/warehouse/hooks/useInventoryPeriods";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import type { InventoryPeriod } from "@/modules/warehouse/types";
import { extractApiError } from "@/lib/errors";

/** One closing or reopening, as a sentence with its moment and its person. */
function eventLine(
  event: InventoryPeriod["history"][number],
  t: TFunction<"warehouse">,
): string {
  const date = formatDateTime(event.at);
  const user = event.by;
  if (event.closed) {
    return user
      ? t("periods.closedTrace", { user, date })
      : t("periods.closedTraceAnon", { date });
  }
  return user
    ? t("periods.reopenedTrace", { user, date })
    : t("periods.reopenedTraceAnon", { date });
}

export default function InventoryPeriodPanel() {
  const { t } = useTranslation("warehouse");
  const canManage = useCanManage("warehouse");
  const canWrite = useCanWrite("warehouse");
  const [selectedYear, setSelectedYear] = useState(() =>
    new Date().getFullYear(),
  );
  const [confirmAction, setConfirmAction] = useState<{
    year: number;
    month: number;
    action: "close" | "reopen";
  } | null>(null);

  const {
    data: periods,
    isLoading,
    isError,
    error,
    refetch,
  } = useInventoryPeriods(selectedYear);
  // Closing is asked about what it would strand: the documents of the month
  // that are not finished stay on Start as work that can only be refused.
  const openDocs = useOpenDocumentsInPeriod(
    confirmAction?.year ?? selectedYear,
    confirmAction?.month ?? 1,
    confirmAction?.action === "close",
  );
  const closePeriod = useClosePeriod();
  const reopenPeriod = useReopenPeriod();

  const months = Array.from({ length: 12 }, (_, i) => i + 1);

  const getPeriodForMonth = (month: number) =>
    periods?.find((p) => p.month === month);

  const handleConfirm = () => {
    if (!confirmAction) return;
    const { year, month, action } = confirmAction;
    const mutation = action === "close" ? closePeriod : reopenPeriod;
    mutation.mutate(
      { year, month },
      {
        onSuccess: () => {
          toast.success(
            action === "close"
              ? t("periods.closeSuccess")
              : t("periods.reopened"),
          );
          setConfirmAction(null);
        },
        onError: (err) => {
          toast.error(
            extractApiError(
              err,
              action === "close"
                ? t("periods.closeFailed")
                : t("periods.reopenFailed"),
            ),
          );
          setConfirmAction(null);
        },
      },
    );
  };

  // An unmarked grid is the same picture as a year with nothing closed.
  if (isError) {
    return (
      <QueryFailure
        error={error}
        message={t("errors.loadPeriodsFailed")}
        onRetry={() => refetch()}
      />
    );
  }

  if (isLoading) {
    return (
      <div className="flex justify-center py-20">
        <LoadingSpinner />
      </div>
    );
  }

  const today = new Date();
  const currentYear = today.getFullYear();
  const currentMonth = today.getMonth() + 1;
  const years = [currentYear - 1, currentYear, currentYear + 1];

  // Closing a month that has not happened yet locks out documents nobody has
  // written, so such a month offers no button.
  const isFuture = (month: number) =>
    selectedYear > currentYear ||
    (selectedYear === currentYear && month > currentMonth);
  const isCurrent = (month: number) =>
    selectedYear === currentYear && month === currentMonth;

  return (
    <div className="space-y-4 md:space-y-6">
      {/* The list of closures is shown to a reader, so an account that may not
          write at all is told it can view it; "use, not reconfigure" is for
          one that writes elsewhere in the module but may not close periods. */}
      <ReadOnlyNotice
        module="warehouse"
        right={canWrite ? "manage" : "write"}
      />
      <Card className="overflow-hidden">
        <div className="px-4 sm:px-6 py-4">
          <div className="flex items-center gap-3 mb-4">
            <Select
              label={t("periods.yearLabel")}
              value={String(selectedYear)}
              onChange={(id) => setSelectedYear(Number(id))}
              options={years.map((y) => ({ id: String(y), name: String(y) }))}
            />
          </div>

          {/* One column below 480px: a month name is a single word that cannot
              break, and two tiles on a phone leave no room for it. */}
          <div className="grid grid-cols-1 min-[480px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {months.map((month) => {
              const period = getPeriodForMonth(month);
              const isClosed = period?.is_closed ?? false;
              const monthName = formatMonthName(selectedYear, month);
              // A month that was closed and then unlocked looks different from
              // one nobody has touched.
              const wasReopened = !isClosed && !!period?.reopened_at;

              return (
                <div
                  key={month}
                  data-testid={`period-month-${month}`}
                  className="space-y-1 rounded-lg border border-border px-3 py-2"
                >
                  {/* The button drops to its own line, still on the right,
                      where the name and the badge leave it no room. */}
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-on capitalize">
                      {monthName}
                    </span>
                    {isClosed && (
                      <Badge variant="danger">{t("periods.closed")}</Badge>
                    )}
                    {wasReopened && (
                      <Badge variant="warning">
                        {t("periods.reopenedBadge")}
                      </Badge>
                    )}
                    {!isClosed && isCurrent(month) && (
                      <Badge variant="info">{t("periods.current")}</Badge>
                    )}
                    {/* A month over with the lock off is shown as open: it
                        takes documents, and it is not left blank like a year
                        with nothing recorded. */}
                    {!isClosed &&
                      !wasReopened &&
                      !isCurrent(month) &&
                      !isFuture(month) && (
                        <Badge variant="success">{t("periods.open")}</Badge>
                      )}
                    {/* Closing and reopening both need warehouse:manage — the
                        key the periods endpoints check. */}
                    {!isFuture(month) && canManage && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="ml-auto"
                        leftIcon={
                          isClosed ? <Unlock size={14} /> : <Lock size={14} />
                        }
                        onClick={() =>
                          setConfirmAction({
                            year: selectedYear,
                            month,
                            action: isClosed ? "reopen" : "close",
                          })
                        }
                        disabled={
                          isClosed
                            ? reopenPeriod.isPending
                            : closePeriod.isPending
                        }
                        aria-label={
                          isClosed
                            ? t("periods.reopenAria", {
                                month: monthName,
                                year: selectedYear,
                              })
                            : t("periods.closeAria", {
                                month: monthName,
                                year: selectedYear,
                              })
                        }
                      >
                        {t(
                          isClosed
                            ? "periods.reopenAction"
                            : "periods.closeAction",
                        )}
                      </Button>
                    )}
                  </div>
                  {isFuture(month) && (
                    <p className="text-xs text-on-muted">
                      {t("periods.notStarted")}
                    </p>
                  )}
                  {period && period.history.length > 0 && (
                    <ul className="space-y-1 text-xs text-on-muted">
                      {period.history.map((event) => (
                        <li key={event.at}>
                          {eventLine(event, t)}
                          {event.notes && (
                            <span className="block italic break-words">
                              {event.notes}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </Card>

      {confirmAction && (
        <ConfirmDialog
          open={!!confirmAction}
          title={
            confirmAction.action === "close"
              ? t("periods.confirmClose")
              : t("periods.confirmReopen")
          }
          message={
            confirmAction.action === "close"
              ? t("periods.confirmCloseMessage", {
                  month: formatMonthName(
                    confirmAction.year,
                    confirmAction.month,
                  ),
                  year: confirmAction.year,
                })
              : t("periods.confirmReopenMessage", {
                  month: formatMonthName(
                    confirmAction.year,
                    confirmAction.month,
                  ),
                  year: confirmAction.year,
                })
          }
          variant={confirmAction.action === "close" ? "default" : "danger"}
          confirmLabel={
            confirmAction.action === "close"
              ? t("periods.closeAction")
              : t("periods.reopenAction")
          }
          onConfirm={handleConfirm}
          onCancel={() => setConfirmAction(null)}
        >
          {confirmAction.action === "close" &&
            openDocs.data &&
            openDocs.data.count > 0 && (
              <div role="note" className="space-y-2 text-sm text-on-secondary">
                <p className="font-medium text-on">
                  {t("periods.openDocuments", {
                    count: openDocs.data.count,
                    month: formatMonthName(
                      confirmAction.year,
                      confirmAction.month,
                    ),
                    year: confirmAction.year,
                  })}
                </p>
                <ul className="space-y-1">
                  {openDocs.data.documents.map((doc) => (
                    <li key={doc.id}>
                      <Link
                        to={`/warehouse/documents/${doc.id}`}
                        className="text-on-primary underline"
                      >
                        {doc.number}
                      </Link>
                    </li>
                  ))}
                </ul>
                {openDocs.data.count > openDocs.data.documents.length && (
                  <p>
                    {t("periods.openDocumentsMore", {
                      count:
                        openDocs.data.count - openDocs.data.documents.length,
                    })}
                  </p>
                )}
              </div>
            )}
        </ConfirmDialog>
      )}
    </div>
  );
}

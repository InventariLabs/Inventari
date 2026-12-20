/**
 * StockLotsPage — /inventory/lots
 *
 * The batches, and which of them may not be touched.
 *
 * `StockLot.status` has carried quarantine, hold, expiry and recall since the
 * warehouse modules were written, and every picking path has obeyed it.
 * Nothing displayed it and nothing could change it: the person holding a
 * supplier's recall notice had no way to say so, and the person who had said
 * so had no way to take it back.
 *
 * Changing it asks why, and the answer is shown under the badge afterwards.
 * A status on its own says a decision was made; the row has to say which
 * decision, or the screen only records that somebody clicked.
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Layers } from "lucide-react";
import { toast } from "sonner";
import { ListControlBar } from "@/components/ui/ListControlBar";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { Pagination } from "@/module-sdk";
import LoadingSpinner from "@/components/LoadingSpinner";
import { QueryFailure } from "@/components/ui/QueryResult";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useFilteredList } from "@/hooks/useFilteredList";
import { Table, Th } from "@/module-sdk";
import { TableOrCards } from "@/module-sdk";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { formatDate, formatDecimalQty } from "@/utils/formatters";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { useStockLots, useSetLotStatus } from "../hooks/useStockLots";
import {
  LotStatusDialog,
  type LotStatusRequest,
} from "../components/lots/LotStatusDialog";
import type { LotStatus } from "@/lib/api/stockLots";

const PAGE_SIZE = 50;

const STATUSES: LotStatus[] = [
  "active",
  "quarantined",
  "held",
  "expired",
  "recalled",
];

/** The five states, spelled out so no translation key is built at run time. */
const STATUS_LABEL_KEY: Record<string, string> = {
  active: "inventory:lot.status.active",
  quarantined: "inventory:lot.status.quarantined",
  held: "inventory:lot.status.held",
  expired: "inventory:lot.status.expired",
  recalled: "inventory:lot.status.recalled",
};

/** Held, quarantined and recalled all mean "do not pick it" — say which. */
const STATUS_TONE: Record<string, "success" | "warning" | "danger"> = {
  active: "success",
  quarantined: "warning",
  held: "warning",
  expired: "danger",
  recalled: "danger",
};

export default function StockLotsPage() {
  const { t } = useTranslation(["inventory", "common"]);
  const { setHeader } = useModulePageHeader();
  const list = useFilteredList(
    { status: { default: "all" } },
    { limit: PAGE_SIZE },
  );
  // An address is typed by hand too: a state no batch has reads as all.
  const statusFilter =
    STATUSES.find((value) => value === list.values.status) ?? "all";
  const [pending, setPending] = useState<LotStatusRequest | null>(null);
  const setStatus = useSetLotStatus();

  useEffect(() => {
    setHeader({
      title: t("inventory:lots.title"),
      subtitle: t("inventory:lots.subtitle"),
    });
  }, [setHeader, t]);

  const filters = useMemo(
    () => ({
      status: statusFilter === "all" ? undefined : statusFilter,
      limit: list.limit,
      offset: list.skip,
    }),
    [statusFilter, list.limit, list.skip],
  );

  // Holding a batch back is a stock write — `PATCH /stock-lots/{id}` asks for
  // `items:write`, the same key the products list is guarded by.
  const canWrite = useCanWrite("items");
  const { data, isLoading, isError, error, refetch } = useStockLots(filters);
  const lots = data?.items ?? [];
  const total = data?.total ?? 0;

  /** A batch's state in the reader's language, or the name the API sent. */
  const statusLabel = (status: string) => {
    const key = STATUS_LABEL_KEY[status];
    return key ? t(key) : status;
  };

  // Returns the promise: the dialog waits on it, and a refusal keeps the
  // dialog open with the reason still typed rather than losing both.
  const change = async (reason: string) => {
    if (!pending) return;
    const { lotId, status } = pending;
    await setStatus.mutateAsync({ lotId, status, reason });
    setPending(null);
    toast.success(
      t("inventory:lots.statusChanged", {
        status: statusLabel(status),
      }),
    );
  };

  /** The states this batch is not in, as the row's ⋯ menu offers them. */
  const statusActions = (lot: (typeof lots)[number]) =>
    STATUSES.filter((value) => value !== lot.status).map((value) => ({
      id: value,
      label: t(`inventory:lots.setTo.${value}`),
      onSelect: () =>
        setPending({
          lotId: lot.id,
          lotName: lot.name,
          status: value,
        }),
    }));

  return (
    <div className="space-y-6">
      <ReadOnlyNotice module="items" />
      <ListControlBar
        primaryTabs={{
          value: statusFilter,
          onChange: (value) => list.setFilter("status", value),
          options: [
            { value: "all", label: t("inventory:moves.direction.all") },
            // The tab names are plural-title friendly ("Active", not the
            // singular-feminine "Aktywna" the status badge carries beside a
            // batch number), and spelled out so each stays a literal key.
            {
              value: "active",
              label: t("inventory:lots.statusFilter.active"),
            },
            {
              value: "quarantined",
              label: t("inventory:lots.statusFilter.quarantined"),
            },
            { value: "held", label: t("inventory:lots.statusFilter.held") },
            {
              value: "expired",
              label: t("inventory:lots.statusFilter.expired"),
            },
            {
              value: "recalled",
              label: t("inventory:lots.statusFilter.recalled"),
            },
          ],
        }}
        resultCount={isError ? undefined : total}
        resultCountLabel={t("inventory:lots.count", { count: total })}
      />

      {isError ? (
        <QueryFailure error={error} onRetry={() => void refetch()} />
      ) : isLoading ? (
        <LoadingSpinner />
      ) : lots.length === 0 ? (
        <EmptyState
          icon={Layers}
          title={
            statusFilter === "all"
              ? t("inventory:lots.empty.title")
              : t("inventory:lots.empty.filteredTitle")
          }
          // The receiving hint answers "why is this empty" for an
          // organization without batches; under a status filter the answer
          // is the filter, not the goods-receiving process.
          description={
            statusFilter === "all"
              ? t("inventory:lots.empty.description")
              : t("inventory:lots.empty.filtered")
          }
        />
      ) : (
        <>
          {/* Six columns, one of them a date and one a quantity, do not fit
              a phone; the table also breaks a batch number at its hyphens. */}
          <TableOrCards
            cards={
              <ul data-testid="lot-cards" className="space-y-3">
                {lots.map((lot) => (
                  <li
                    key={lot.id}
                    data-testid="lot-card"
                    className="bg-surface-card rounded-2xl border border-border shadow-sm p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <Link
                        to={`/inventory/lots/${lot.id}`}
                        className="font-mono font-semibold text-on-primary hover:underline whitespace-nowrap"
                      >
                        {lot.name}
                      </Link>
                      <Badge variant={STATUS_TONE[lot.status] ?? "secondary"}>
                        {statusLabel(lot.status)}
                      </Badge>
                    </div>
                    <div className="text-sm text-on break-words">
                      {lot.product_name ?? "—"}
                    </div>
                    {lot.status_reason && (
                      <p className="text-xs text-on-secondary break-words">
                        {lot.status_reason}
                      </p>
                    )}
                    <dl className="grid grid-cols-2 gap-3 text-sm">
                      <div>
                        <dt className="text-xs font-medium text-on-muted uppercase tracking-wide">
                          {t("inventory:lots.columns.expiry")}
                        </dt>
                        <dd className="mt-0.5 text-on-secondary tabular-nums">
                          {lot.expiry_date ? formatDate(lot.expiry_date) : "—"}
                        </dd>
                      </div>
                      <div className="text-right">
                        <dt className="text-xs font-medium text-on-muted uppercase tracking-wide">
                          {t("inventory:lots.columns.onHand")}
                        </dt>
                        <dd className="mt-0.5 tabular-nums text-on">
                          {formatQuantityLocalized(
                            t,
                            formatDecimalQty(lot.on_hand),
                            lot.uom_symbol,
                          )}
                        </dd>
                      </div>
                    </dl>
                    {canWrite && (
                      <div className="flex justify-end">
                        <ActionMenu
                          label={t("inventory:lots.actionsFor", {
                            name: lot.name,
                          })}
                          actions={statusActions(lot)}
                        />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            }
            table={
              <div className="bg-surface-card rounded-xl sm:rounded-2xl shadow-sm border border-border overflow-hidden">
                <div className="relative overflow-x-auto">
                  <Table
                    caption={t("inventory:lots.title")}
                    className="text-left border-collapse"
                  >
                    <thead>
                      <tr>
                        <Th>{t("inventory:lots.columns.batch")}</Th>
                        <Th>{t("inventory:lots.columns.product")}</Th>
                        <Th>{t("inventory:lots.columns.status")}</Th>
                        <Th>{t("inventory:lots.columns.expiry")}</Th>
                        <Th className="text-right">
                          {t("inventory:lots.columns.onHand")}
                        </Th>
                        {canWrite && (
                          <Th className="w-12">
                            <span className="sr-only">
                              {t("inventory:lots.columns.actions")}
                            </span>
                          </Th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {lots.map((lot) => (
                        <tr
                          key={lot.id}
                          className="border-b border-border last:border-0 text-sm hover:bg-surface-raised/50"
                        >
                          <td className="px-4 py-2.5">
                            <Link
                              to={`/inventory/lots/${lot.id}`}
                              className="text-on-primary hover:underline"
                            >
                              {lot.name}
                            </Link>
                          </td>
                          <td className="px-4 py-2.5 text-on">
                            {lot.product_name ?? "—"}
                          </td>
                          <td className="px-4 py-2.5">
                            <Badge
                              variant={STATUS_TONE[lot.status] ?? "secondary"}
                            >
                              {statusLabel(lot.status)}
                            </Badge>
                            {/* Under the badge, not in a tooltip: "why is this
                            held" is the question the column is opened for,
                            and a hover is not an answer on a phone. */}
                            {lot.status_reason && (
                              <p className="mt-1 min-w-64 max-w-md text-xs text-on-secondary break-words">
                                {lot.status_reason}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-on-secondary whitespace-nowrap">
                            {lot.expiry_date
                              ? formatDate(lot.expiry_date)
                              : "—"}
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums text-on whitespace-nowrap">
                            {formatQuantityLocalized(
                              t,
                              formatDecimalQty(lot.on_hand),
                              lot.uom_symbol,
                            )}
                          </td>
                          {canWrite && (
                            <td className="px-4 py-2.5">
                              {/* The record's own actions live in the ⋯ menu, the
                            same as everywhere else in the app. */}
                              <ActionMenu
                                label={t("inventory:lots.actionsFor", {
                                  name: lot.name,
                                })}
                                actions={statusActions(lot)}
                              />
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </div>
              </div>
            }
          />
          <LotStatusDialog
            request={pending}
            onConfirm={change}
            onCancel={() => setPending(null)}
          />
          <Pagination
            skip={list.skip}
            limit={list.limit}
            total={total}
            onPrev={list.onPrev}
            onNext={list.onNext}
            onPageChange={(next) => list.setSkip((next - 1) * list.limit)}
          />
        </>
      )}
    </div>
  );
}

/**
 * /inventory/lots: the batches and which may not be touched. Picking obeys
 * `StockLot.status`; this page shows and changes it. A change asks why, shown under the
 * badge afterwards.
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
import {
  Pagination,
  PHONE_QUERY,
  PhoneList,
  PhoneListRow,
  PhoneListTop,
  useMediaQuery,
} from "@/module-sdk";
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

/** Held, quarantined and recalled all mean "do not pick"; say which. */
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
  // A hand-typed unknown status reads as all.
  const statusFilter =
    STATUSES.find((value) => value === list.values.status) ?? "all";
  const isPhone = useMediaQuery(PHONE_QUERY);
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

  // Changing a status is a stock write: `PATCH /stock-lots/{id}` needs `items:write`.
  const canWrite = useCanWrite("items");
  const { data, isLoading, isError, error, refetch } = useStockLots(filters);
  const lots = data?.items ?? [];
  const total = data?.total ?? 0;

  /** A batch's state in the reader's language, or the name the API sent. */
  const statusLabel = (status: string) => {
    const key = STATUS_LABEL_KEY[status];
    return key ? t(key) : status;
  };

  // Returns the promise: a refusal keeps the dialog open with the reason typed.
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

  /** The other states, for the row's menu. */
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

  const countLabel = t("inventory:lots.count", { count: total });
  const statusTabs = {
    value: statusFilter,
    onChange: (value: string) => list.setFilter("status", value),
    options: [
      { value: "all", label: t("inventory:moves.direction.all") },
      // Tab names differ in grammar from the badge's ("Active" plural), spelled out to
      // stay literal keys.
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
  };

  return (
    <div className="space-y-2 md:space-y-6">
      <ReadOnlyNotice module="items" />
      {isPhone ? (
        <PhoneListTop
          summary={data && `${total} ${countLabel}`}
          sheet={{
            activeCount: statusFilter === "all" ? 0 : 1,
            onClear: () => list.setFilter("status", "all"),
            children: <ListControlBar primaryTabs={statusTabs} />,
          }}
        />
      ) : (
        <ListControlBar
          primaryTabs={statusTabs}
          resultCount={isError ? undefined : total}
          resultCountLabel={countLabel}
        />
      )}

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
          // The receiving hint is for an organization without batches; under a filter,
          // the filter is why it is empty.
          description={
            statusFilter === "all"
              ? t("inventory:lots.empty.description")
              : t("inventory:lots.empty.filtered")
          }
        />
      ) : (
        <>
          {/* Six columns do not fit a phone, and a table breaks batch numbers at
              hyphens. */}
          <TableOrCards
            cards={
              <PhoneList data-testid="lot-cards">
                {lots.map((lot) => (
                  <PhoneListRow
                    key={lot.id}
                    data-testid="lot-card"
                    to={`/inventory/lots/${lot.id}`}
                    title={lot.name}
                    badges={
                      <Badge variant={STATUS_TONE[lot.status] ?? "secondary"}>
                        {statusLabel(lot.status)}
                      </Badge>
                    }
                    value={formatQuantityLocalized(
                      t,
                      formatDecimalQty(lot.on_hand),
                      lot.uom_symbol,
                    )}
                    action={
                      canWrite && (
                        <ActionMenu
                          label={t("inventory:lots.actionsFor", {
                            name: lot.name,
                          })}
                          actions={statusActions(lot)}
                        />
                      )
                    }
                  >
                    <p className="mt-0.5 break-words text-xs text-on-secondary">
                      {lot.product_name ?? "—"}
                    </p>
                    {lot.expiry_date && (
                      <p className="text-xs text-on-secondary tabular-nums">
                        {t("inventory:moves.expires", {
                          date: formatDate(lot.expiry_date),
                        })}
                      </p>
                    )}
                    {lot.status_reason && (
                      <p className="text-xs text-on-secondary [overflow-wrap:anywhere]">
                        {lot.status_reason}
                      </p>
                    )}
                  </PhoneListRow>
                ))}
              </PhoneList>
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
                            {/* The reason shows under the badge, as phones have no
                                hover. */}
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

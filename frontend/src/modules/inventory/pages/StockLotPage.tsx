/**
 * /inventory/lots/:id, for a recall: what the batch is, its state, how much stands
 * where, and its history. What is left comes from the shelf (quants), the trail from
 * the ledger; kept apart, so a disagreement shows.
 */
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Card } from "@/components/ui/Card";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import LoadingSpinner from "@/components/LoadingSpinner";
import { QueryError, StaleRecordNotice } from "@/components/ui/QueryResult";
import { RecordNotFound } from "@/components/ui/RecordNotFound";
import { isNotFoundError } from "@/lib/errors";
import { formatDate } from "@/utils/formatters";
import { formatDecimalQty } from "@/utils/formatters";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useStorageLocationLabels } from "@/modules/shared/hooks/useStorageLocationLabels";
import { useStockLot } from "../hooks/useStockLot";
import { useSetLotStatus } from "../hooks/useStockLots";
import {
  LotStatusDialog,
  type LotStatusRequest,
} from "../components/lots/LotStatusDialog";
import type { LotStatus } from "@/lib/api/stockLots";
import { RecentStockMoves } from "../components/moves/RecentStockMoves";
import { LotTrace } from "../components/lots/LotTrace";
import { LotStatusBadge } from "../components/lots/LotStatusBadge";
import {
  LotDecisionsPhone,
  LotRecordPhone,
} from "../components/lots/LotRecordPhone";
import { useRecordOnPhone } from "@/module-sdk";

const STATUSES: LotStatus[] = [
  "active",
  "quarantined",
  "held",
  "expired",
  "recalled",
];

function Field({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <div className="py-3 border-b border-border">
      <dt className="text-xs font-medium text-on-muted uppercase tracking-wide">
        {label}
      </dt>
      <dd className="mt-1 text-sm text-on break-words">{value}</dd>
    </div>
  );
}

export default function StockLotPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useTranslation(["inventory", "common"]);
  const { setHeader } = useModulePageHeader();
  const [pending, setPending] = useState<LotStatusRequest | null>(null);
  const setStatus = useSetLotStatus();
  const isPhone = useRecordOnPhone();

  // Holding a batch back is a stock write, the same as the list row.
  const canWrite = useCanWrite("items");

  const {
    data: lot,
    isLoading,
    isError,
    error,
    refetch,
  } = useStockLot(id ?? "");
  const placeName = useStorageLocationLabels(
    lot?.locations.map((place) => place.location_id) ?? [],
  );

  const requestFailed = isError && !isNotFoundError(error) && !lot;
  // A failed request keeps the page's frame — its name and the way back.
  useEffect(() => {
    if (!requestFailed) return;
    setHeader({
      title: t("inventory:lot.pageTitle"),
      backTo: "/inventory/lots",
      backLabel: t("inventory:lots.title"),
    });
    return () => setHeader({});
  }, [requestFailed, setHeader, t]);

  useEffect(() => {
    if (!lot) return;
    setHeader({
      title: lot.name,
      subtitle: lot.product_name ?? undefined,
      backTo: "/inventory/lots",
      backLabel: t("inventory:lots.title"),
    });
    return () => setHeader({});
  }, [lot, setHeader, t]);

  // Returns the promise: a refusal keeps the dialog open with the reason typed.
  const change = async (reason: string) => {
    if (!pending) return;
    const { lotId, status } = pending;
    await setStatus.mutateAsync({ lotId, status, reason });
    setPending(null);
    toast.success(
      t("inventory:lots.statusChanged", {
        status: t(`inventory:lot.status.${status}`),
      }),
    );
  };

  if (isLoading) return <LoadingSpinner />;

  if (requestFailed) {
    return <QueryError error={error} onRetry={() => void refetch()} />;
  }

  if (!lot) {
    return (
      <RecordNotFound
        title={t("inventory:lot.notFound")}
        pageTitle={t("inventory:lot.pageTitle")}
        backTo="/inventory/lots"
        backLabel={t("inventory:lot.backToLots")}
      />
    );
  }

  const quantity = (value: string | number) =>
    formatQuantityLocalized(t, formatDecimalQty(value), lot.uom_symbol);

  const statusMenu = canWrite && (
    <ActionMenu
      label={t("inventory:lots.actionsFor", { name: lot.name })}
      actions={STATUSES.filter((value) => value !== lot.status).map(
        (value) => ({
          id: value,
          label: t(`inventory:lots.setTo.${value}`),
          onSelect: () =>
            setPending({
              lotId: lot.id,
              lotName: lot.name,
              status: value,
            }),
        }),
      )}
    />
  );
  const moves = (
    <RecentStockMoves
      showProduct={false}
      filters={{ lot_id: lot.id }}
      caption={t("inventory:lot.trailCaption")}
      emptyTitle={t("inventory:lot.empty.title")}
      emptyDescription={t("inventory:lot.empty.description")}
      phoneFrame={{ title: t("inventory:lot.trailHeading") }}
    />
  );
  const dialog = (
    <LotStatusDialog
      request={pending}
      onConfirm={change}
      onCancel={() => setPending(null)}
    />
  );

  if (isPhone) {
    return (
      <div className="flex flex-col gap-4">
        <ReadOnlyNotice module="items" />
        <StaleRecordNotice error={error} onRetry={() => void refetch()} />
        <LotRecordPhone
          lot={lot}
          quantity={quantity}
          placeName={placeName}
          statusMenu={statusMenu}
        />
        <LotTrace lotId={lot.id} />
        <LotDecisionsPhone lot={lot} />
        {moves}
        {dialog}
      </div>
    );
  }

  return (
    <div className="space-y-4 md:space-y-6">
      <ReadOnlyNotice module="items" />
      <StaleRecordNotice error={error} onRetry={() => void refetch()} />
      <Card className="p-6 space-y-3.5 md:space-y-5">
        <div className="flex flex-wrap items-center gap-3">
          <LotStatusBadge status={lot.status} />
          {/* The reason beside the state: a recall reader needs the notice number. */}
          {lot.status_reason && (
            <span className="text-sm text-on-secondary break-words">
              {lot.status_reason}
            </span>
          )}
          {/* The recall's batch number and the stock to act on, on one line. */}
          <span className="text-sm text-on-secondary">
            {t("inventory:lot.onHand")}:{" "}
            <span className="font-medium text-on tabular-nums">
              {quantity(lot.on_hand)}
            </span>
          </span>
          {/* Status changes start here too, beside the state; in the header the menu
              floated on its own line on a phone. */}
          {statusMenu && <div className="ml-auto">{statusMenu}</div>}
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-10">
          <Field
            label={t("inventory:lot.fields.expiry")}
            value={lot.expiry_date ? formatDate(lot.expiry_date) : null}
          />
          <Field
            label={t("inventory:lot.fields.production")}
            value={lot.production_date ? formatDate(lot.production_date) : null}
          />
          <Field
            label={t("inventory:lot.fields.useBy")}
            value={lot.use_by_date ? formatDate(lot.use_by_date) : null}
          />
          <Field
            label={t("inventory:lot.fields.kind")}
            value={
              lot.is_serial
                ? t("inventory:lot.serial")
                : t("inventory:lot.batch")
            }
          />
        </dl>
      </Card>

      <section>
        <h2 className="text-sm md:text-lg font-semibold text-on mb-4 px-1">
          {t("inventory:lot.whereHeading")}
        </h2>
        {lot.locations.length === 0 ? (
          // Not an error: a fully shipped batch is normal, and its trail is what a
          // recall asks for.
          <Card className="p-4 text-sm text-on-secondary">
            {t("inventory:lot.nothingLeft")}
          </Card>
        ) : (
          <Card className="p-0 overflow-hidden">
            <ul className="divide-y divide-border">
              {lot.locations.map((place) => (
                <li
                  key={place.location_id}
                  className="flex items-center justify-between gap-4 px-4 py-3"
                >
                  <span className="text-sm text-on">
                    {placeName(place.location_id, place.location_name) ?? "—"}
                  </span>
                  <span className="text-sm tabular-nums text-on whitespace-nowrap">
                    {quantity(place.quantity)}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </section>

      {/* The recall view by supplier and customer; the full ledger stays below. */}
      <LotTrace lotId={lot.id} />

      <section>
        <h2 className="text-sm md:text-lg font-semibold text-on mb-4 px-1">
          {t("inventory:lot.trailHeading")}
        </h2>
        {/* Status decisions (reason, author, day) come first; they live on the
            batch, not in the movement ledger. */}
        {lot.status_history.length > 0 && (
          <Card className="p-0 overflow-hidden mb-4">
            <div className="px-4 py-3 bg-surface-raised border-b border-border text-xs font-medium text-on-secondary uppercase tracking-wider">
              {t("inventory:lot.decisionsHeading")}
            </div>
            <ul className="divide-y divide-border">
              {lot.status_history.map((entry, index) => (
                <li
                  key={`${entry.at ?? "undated"}-${entry.status}-${index}`}
                  className="px-4 py-3 flex flex-wrap items-center gap-x-3 gap-y-1"
                >
                  <span className="text-sm tabular-nums text-on-secondary whitespace-nowrap">
                    {entry.at ? formatDate(entry.at) : "—"}
                  </span>
                  <LotStatusBadge status={entry.status} />
                  {entry.reason && (
                    <span className="text-sm text-on break-words">
                      {entry.reason}
                    </span>
                  )}
                  {entry.by_name && (
                    <span className="text-sm text-on-secondary">
                      {entry.by_name}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        )}
        {moves}
      </section>

      {dialog}
    </div>
  );
}

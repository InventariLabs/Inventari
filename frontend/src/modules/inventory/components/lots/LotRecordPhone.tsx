import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  FieldRow,
  FieldRows,
  LineRow,
  LinkRow,
  RecordFrame,
  StatStrip,
} from "@/module-sdk";
import type { StockLotDetail } from "@/lib/api/stockLots";
import { formatDate } from "@/utils/formatters";
import { LotStatusBadge } from "./LotStatusBadge";

interface LotPhoneProps {
  lot: StockLotDetail;
  quantity: (value: string | number) => string;
  placeName: (id: string, fallback?: string | null) => string | null;
}

const day = (value: string | null | undefined) =>
  value ? formatDate(value) : null;

/** What a batch is on a phone: its figures, its state, its fields, its places. */
export function LotRecordPhone({
  lot,
  quantity,
  placeName,
  statusMenu,
}: LotPhoneProps & {
  /** The way to change the state, beside the state. */
  statusMenu: ReactNode;
}) {
  const { t } = useTranslation("inventory");
  return (
    <>
      <StatStrip
        items={[
          {
            key: "on-hand",
            label: t("lot.onHand"),
            value: quantity(lot.on_hand),
          },
          ...(lot.expiry_date
            ? [
                {
                  key: "expiry",
                  label: t("lot.fields.expiry"),
                  value: formatDate(lot.expiry_date),
                },
              ]
            : []),
        ]}
      />
      <RecordFrame data-testid="lot-fields">
        {/* Whose batch it is comes first: a reader sent here by a scan is
            about to put it on hold. */}
        {lot.product_name && (
          <LinkRow
            title={lot.product_name}
            to={`/inventory/stock?template=${lot.product_template_id}`}
          />
        )}
        <dl>
          <FieldRow
            label={t("lots.columns.status")}
            note={lot.status_reason}
            testId="lot-status"
          >
            <span className="flex items-center gap-2">
              <LotStatusBadge status={lot.status} />
              {statusMenu}
            </span>
          </FieldRow>
        </dl>
        <FieldRows
          fields={[
            {
              key: "kind",
              label: t("lot.fields.kind"),
              value: lot.is_serial ? t("lot.serial") : t("lot.batch"),
            },
            {
              key: "production",
              label: t("lot.fields.production"),
              value: day(lot.production_date),
            },
            {
              key: "use-by",
              label: t("lot.fields.useBy"),
              value: day(lot.use_by_date),
            },
            // The date stands among the figures; only its absence is a field.
            ...(lot.expiry_date
              ? []
              : [
                  {
                    key: "expiry",
                    label: t("lot.fields.expiry"),
                    value: null,
                  },
                ]),
          ]}
        />
      </RecordFrame>
      <RecordFrame title={t("lot.whereHeading")} data-testid="lot-places">
        {lot.locations.length === 0 ? (
          <p className="py-3 text-sm text-on-secondary">
            {t("lot.nothingLeft")}
          </p>
        ) : (
          lot.locations.map((place) => (
            <LineRow
              key={place.location_id}
              name={placeName(place.location_id, place.location_name) ?? "—"}
              amount={quantity(place.quantity)}
            />
          ))
        )}
      </RecordFrame>
    </>
  );
}

/** The decisions about a batch's state, newest first as the batch keeps them. */
export function LotDecisionsPhone({ lot }: Pick<LotPhoneProps, "lot">) {
  const { t } = useTranslation("inventory");
  if (lot.status_history.length === 0) return null;
  return (
    <RecordFrame title={t("lot.decisionsHeading")} data-testid="lot-decisions">
      {lot.status_history.map((entry, index) => (
        <LineRow
          key={`${entry.at ?? "undated"}-${entry.status}-${index}`}
          name={<LotStatusBadge status={entry.status} />}
          detail={[entry.reason, entry.by_name].filter(Boolean).join(" · ")}
          amount={entry.at ? formatDate(entry.at) : "—"}
        />
      ))}
    </RecordFrame>
  );
}

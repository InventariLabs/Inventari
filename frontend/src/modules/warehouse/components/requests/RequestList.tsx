import { useTranslation } from "react-i18next";
import { PhoneList, PhoneListRow, Table, TableOrCards, Th } from "@/module-sdk";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import type { TranslateFn } from "@/types/i18n";
import { formatDate } from "@/utils/formatters";
import type {
  GoodsRequest,
  GoodsRequestLine,
} from "@/modules/warehouse/api/requests";

type State = GoodsRequest["state"];

const STATE_VARIANTS: Record<
  State,
  "secondary" | "warning" | "info" | "success" | "danger"
> = {
  waiting: "secondary",
  waiting_approval: "warning",
  approved: "info",
  accepted: "info",
  picking: "info",
  issued: "success",
  rejected: "danger",
  cancelled: "secondary",
};

/** Where the request stands, in literal keys so the unused-key check sees them. */
function stateWords(t: TranslateFn, state: State): string {
  switch (state) {
    case "waiting":
      return t("warehouse:requests.state.waiting");
    case "waiting_approval":
      return t("warehouse:requests.state.waitingApproval");
    case "approved":
      return t("warehouse:requests.state.approved");
    case "accepted":
      return t("warehouse:requests.state.accepted");
    case "picking":
      return t("warehouse:requests.state.picking");
    case "issued":
      return t("warehouse:requests.state.issued");
    case "rejected":
      return t("warehouse:requests.state.rejected");
    case "cancelled":
      return t("warehouse:requests.state.cancelled");
  }
}

function StateBadge({ state }: { state: State }) {
  const { t } = useTranslation("warehouse");
  return (
    <StatusBadge
      status={state}
      label={stateWords(t, state)}
      variants={STATE_VARIANTS}
    />
  );
}

/** A product and how much of it, and how much went out where that differs. */
function AskedProduct({
  line,
  issued,
}: {
  line: GoodsRequestLine;
  issued: boolean;
}) {
  const { t } = useTranslation("warehouse");
  const short =
    issued &&
    line.issued_quantity != null &&
    Number(line.issued_quantity) !== Number(line.quantity);
  return (
    <span className="block break-words">
      {line.name}
      {" · "}
      <span className="whitespace-nowrap">
        {formatQuantityLocalized(t, line.quantity, line.uom_symbol)}
      </span>
      {short && (
        <span className="text-on-warning">
          {" "}
          {t("requests.issuedOnly", {
            quantity: formatQuantityLocalized(
              t,
              line.issued_quantity,
              line.uom_symbol,
            ),
          })}
        </span>
      )}
    </span>
  );
}

function Products({ request }: { request: GoodsRequest }) {
  return request.lines.map((line, index) => (
    <AskedProduct key={index} line={line} issued={request.state === "issued"} />
  ));
}

/** What it is for, and why it was turned down. */
function Notes({ request }: { request: GoodsRequest }) {
  const { t } = useTranslation("warehouse");
  return (
    <>
      {request.purpose && (
        <span className="block break-words text-xs text-on-secondary">
          {request.purpose}
        </span>
      )}
      {request.rejection_reason && (
        <span className="block break-words text-xs text-on-danger">
          {t("requests.reason", { reason: request.rejection_reason })}
        </span>
      )}
    </>
  );
}

function RequestTable({ requests }: { requests: GoodsRequest[] }) {
  const { t } = useTranslation("warehouse");
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface-card">
      <Table caption={t("requests.title")}>
        <thead>
          <tr>
            <Th>{t("requests.what")}</Th>
            <Th>{t("requests.askedOn")}</Th>
            <Th>{t("requests.neededBy")}</Th>
            <Th>{t("requests.status")}</Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {requests.map((request) => (
            <tr key={request.id} data-testid="goods-request">
              <td className="px-4 py-3 align-top text-sm text-on">
                <Products request={request} />
                <Notes request={request} />
              </td>
              <td className="px-4 py-3 align-top text-sm text-on-secondary">
                <span className="whitespace-nowrap">
                  {formatDate(request.created_at)}
                </span>
                {request.number && (
                  <span className="block break-all text-xs">
                    {request.number}
                  </span>
                )}
              </td>
              <td className="whitespace-nowrap px-4 py-3 align-top text-sm text-on-secondary">
                {request.needed_by ? formatDate(request.needed_by) : "—"}
              </td>
              <td className="px-4 py-3 align-top">
                <StateBadge state={request.state} />
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

function RequestPhoneList({ requests }: { requests: GoodsRequest[] }) {
  const { t } = useTranslation("warehouse");
  return (
    <PhoneList>
      {requests.map((request) => (
        <PhoneListRow
          key={request.id}
          data-testid="goods-request"
          title={<Products request={request} />}
          badges={<StateBadge state={request.state} />}
          below={<Notes request={request} />}
        >
          <p className="mt-0.5 text-xs text-on-muted">
            {[
              t("requests.askedOnDay", {
                date: formatDate(request.created_at),
              }),
              request.needed_by &&
                t("requests.neededByDay", {
                  date: formatDate(request.needed_by),
                }),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </PhoneListRow>
      ))}
    </PhoneList>
  );
}

export function RequestList({ requests }: { requests: GoodsRequest[] }) {
  return (
    <TableOrCards
      table={<RequestTable requests={requests} />}
      cards={<RequestPhoneList requests={requests} />}
    />
  );
}

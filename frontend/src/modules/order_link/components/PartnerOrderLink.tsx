import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Link2 } from "lucide-react";

import {
  Badge,
  Button,
  buttonVariants,
  Card,
  ConfirmDialog,
  copyTextOrExplain,
  formatDateInZone,
  QueryResult,
  useOrganizationTimezone,
  type SlotDataMap,
} from "@/module-sdk";

import type { LinkDetail, PartnerLink } from "../api/orderLink";
import {
  useCopyLink,
  useIssueLink,
  usePartnerLink,
  useSendLink,
  useSwitchLinkOff,
} from "../hooks/useOrderLink";
import { formatMoney, formatStamp } from "../lib/format";

const SELLER_STATES = {
  waiting: "tab.orderStates.waiting",
  confirmed: "tab.orderStates.confirmed",
  partly_shipped: "tab.orderStates.partly_shipped",
  shipped: "tab.orderStates.shipped",
  closed: "tab.orderStates.closed",
  refused: "tab.orderStates.refused",
  withdrawn: "tab.orderStates.withdrawn",
  cancelled: "tab.orderStates.cancelled",
} as const;

const ACTS = {
  issued: "tab.acts.issued",
  replaced: "tab.acts.replaced",
  switched_off: "tab.acts.switched_off",
  sent: "tab.acts.sent",
  order_received: "tab.acts.order_received",
  order_withdrawn: "tab.acts.order_withdrawn",
} as const;

const STATE = {
  active: "state.active",
  off: "state.off",
  none: "state.none",
} as const;

const BLOCKED = {
  no_email: "tab.noEmail",
  no_mail: "tab.noMail",
} as const;

/** A customer's link: its state, what can be done with it and what it was used for. */
export function PartnerOrderLink({
  data,
}: {
  data: SlotDataMap["partner_tab"];
}) {
  const { partner } = data;
  const link = usePartnerLink(partner.id);

  return (
    <QueryResult query={link}>
      {(shown) => (
        <div
          className={
            shown.link
              ? "grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"
              : "flex flex-col"
          }
        >
          <State partnerId={partner.id} shown={shown} />
          {shown.link ? (
            <div className="flex min-w-0 flex-col gap-4">
              <Orders orders={shown.orders} partnerId={partner.id} />
              <History history={shown.history} />
            </div>
          ) : null}
        </div>
      )}
    </QueryResult>
  );
}

function State({
  partnerId,
  shown,
}: {
  partnerId: string;
  shown: PartnerLink;
}) {
  const { t } = useTranslation("order_link");
  const issue = useIssueLink(partnerId);
  const copy = useCopyLink(partnerId);
  const send = useSendLink(partnerId);
  const switchOff = useSwitchLinkOff(partnerId);
  const [asking, setAsking] = useState<"replace" | "off" | null>(null);
  const { link, send_blocked: blocked, partner_active: active } = shown;
  const works = link?.state === "active";

  const hand = async (url: string) => {
    if (await copyTextOrExplain(url, t("common:copy.failed"))) {
      toast.success(t("tab.copied"));
    }
  };
  const issueAndCopy = () =>
    issue.mutate(false, { onSuccess: (url) => void hand(url) });
  const issueAndSend = () =>
    issue.mutate(true, {
      onSuccess: () => void toast.success(t("tab.sent")),
    });

  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="m-0 text-base font-semibold">{t("tab.title")}</h2>
        <Badge variant={works ? "success" : "secondary"}>
          {t(STATE[link?.state ?? "none"])}
        </Badge>
      </div>

      {!active ? (
        <p className="m-0 text-sm text-on-warning">
          {t("tab.partnerInactive")}
        </p>
      ) : null}

      {!link ? (
        <p className="m-0 max-w-prose text-sm text-on-secondary">
          {t("tab.intro")}
        </p>
      ) : (
        <Facts link={link} />
      )}
      {link && works ? (
        <p className="m-0 flex items-start gap-2 rounded-lg bg-surface-raised p-3 text-sm text-on">
          <Link2 size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-all">
            <span className="sr-only">{t("tab.address")}: </span>
            {link.masked_url}
          </span>
        </p>
      ) : null}
      {works ? (
        <p className="m-0 max-w-prose text-xs text-on-muted">
          {t("tab.seenBy")}
        </p>
      ) : null}
      {active && blocked && (!link || works) ? (
        <p className="m-0 rounded-lg bg-amber-100 p-3 text-sm text-on-warning">
          {t(BLOCKED[blocked])}
        </p>
      ) : null}

      <div className="flex flex-wrap justify-end gap-2">
        {works ? (
          <>
            <Button variant="ghostDanger" onClick={() => setAsking("off")}>
              {t("tab.switchOff")}
            </Button>
            <span
              aria-hidden
              className="hidden w-px self-stretch bg-border sm:block"
            />
            <Button
              variant="outline"
              disabled={!active}
              onClick={() => setAsking("replace")}
            >
              {t("tab.newLink")}
            </Button>
            <Button
              variant="outline"
              disabled={!active}
              isLoading={copy.isPending}
              onClick={() =>
                copy.mutate(undefined, { onSuccess: (url) => void hand(url) })
              }
            >
              {t("tab.copy")}
            </Button>
            <Button
              disabled={!active || blocked !== null}
              isLoading={send.isPending}
              onClick={() =>
                send.mutate(undefined, {
                  onSuccess: () => void toast.success(t("tab.sent")),
                })
              }
            >
              {t("tab.send")}
            </Button>
          </>
        ) : link ? (
          <Button
            disabled={!active}
            isLoading={issue.isPending}
            onClick={issueAndCopy}
          >
            {t("tab.issueNew")}
          </Button>
        ) : (
          <>
            <Button
              variant="outline"
              disabled={!active}
              isLoading={issue.isPending}
              onClick={issueAndCopy}
            >
              {t("tab.issueCopy")}
            </Button>
            <Button
              disabled={!active || blocked !== null}
              isLoading={issue.isPending}
              onClick={issueAndSend}
            >
              {t("tab.issueSend")}
            </Button>
          </>
        )}
      </div>

      <ConfirmDialog
        open={asking === "replace"}
        title={t("tab.replaceTitle")}
        message={t("tab.replaceMessage")}
        confirmLabel={t("tab.newLink")}
        variant="warning"
        onConfirm={async () => {
          const url = await issue.mutateAsync(false);
          await hand(url);
          setAsking(null);
        }}
        onCancel={() => setAsking(null)}
      />
      <ConfirmDialog
        open={asking === "off"}
        title={t("tab.offTitle")}
        message={t("tab.offMessage")}
        confirmLabel={t("tab.switchOff")}
        variant="danger"
        onConfirm={async () => {
          await switchOff.mutateAsync(undefined);
          toast.success(t("tab.switchedOff"));
          setAsking(null);
        }}
        onCancel={() => setAsking(null)}
      />
    </Card>
  );
}

function Facts({ link }: { link: LinkDetail }) {
  const { t, i18n } = useTranslation("order_link");
  const zone = useOrganizationTimezone();
  const stamp = (instant: string | null) =>
    instant ? formatStamp(instant, i18n.language, zone) : t("tab.never");
  const dated = (instant: string | null, by: string | null) =>
    [formatDateInZone(instant, zone), by].filter(Boolean).join(", ");

  const facts: [string, ReactNode][] =
    link.state === "active"
      ? [
          [t("tab.issued"), dated(link.issued_at, link.issued_by)],
          [t("tab.lastOpened"), stamp(link.last_opened_at)],
          [
            t("tab.lastUsed"),
            <>
              {stamp(link.last_used_at)}
              {link.last_order_number ? (
                <>
                  {", "}
                  <span className="whitespace-nowrap">
                    {link.last_order_number}
                  </span>
                </>
              ) : null}
            </>,
          ],
          ...(link.sent_to
            ? [[t("tab.sentTo"), link.sent_to] as [string, string]]
            : []),
          [
            t("tab.waiting"),
            t("tab.waitingOf", {
              waiting: link.waiting,
              limit: link.waiting_limit,
            }),
          ],
        ]
      : [
          [t("tab.ended"), dated(link.ended_at, link.ended_by)],
          [t("tab.lastUsed"), stamp(link.last_used_at)],
        ];

  return (
    <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2 xl:grid-cols-3">
      {facts.map(([label, value]) => (
        <div key={label} className="flex min-w-0 flex-col">
          <dt className="text-on-muted">{label}</dt>
          <dd className="m-0 break-words text-on">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Orders({
  orders,
  partnerId,
}: {
  orders: PartnerLink["orders"];
  partnerId: string;
}) {
  const { t, i18n } = useTranslation("order_link");
  const zone = useOrganizationTimezone();

  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
        <h2 className="m-0 text-base font-semibold">{t("tab.orders")}</h2>
        <Link
          to={`/partners/${partnerId}?tab=sales`}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          {t("tab.inSales")}
        </Link>
      </div>
      {orders.length === 0 ? (
        <p className="m-0 px-4 py-3 text-sm text-on-muted">
          {t("tab.noOrders")}
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-4">
          {orders.map((order) => (
            <li
              key={order.order_id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm"
            >
              <div className="flex min-w-0 flex-col">
                <span className="font-semibold">{order.number}</span>
                <span className="text-xs tabular-nums text-on-muted">
                  {[
                    formatStamp(order.sent_at, i18n.language, zone),
                    t("tab.lines", { count: order.line_count }),
                    formatMoney(
                      order.total_gross,
                      order.currency,
                      i18n.language,
                    ),
                  ].join(" · ")}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Badge
                  variant={order.state === "waiting" ? "warning" : "secondary"}
                >
                  {t(SELLER_STATES[order.state as keyof typeof SELLER_STATES])}
                </Badge>
                <Link
                  to={`/sales/orders/${order.order_id}`}
                  aria-label={t("links.openOne", { name: order.number })}
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  {t("links.open")}
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function History({ history }: { history: PartnerLink["history"] }) {
  const { t, i18n } = useTranslation("order_link");
  const zone = useOrganizationTimezone();

  return (
    <Card className="flex flex-col gap-2 p-4">
      <h2 className="m-0 text-base font-semibold">{t("tab.history")}</h2>
      <ul className="m-0 list-none p-0">
        {history.map((entry, index) => (
          <li
            key={index}
            className="flex flex-wrap gap-x-3 border-t border-border py-2 text-sm first:border-t-0"
          >
            <span className="tabular-nums text-on-muted">
              {formatStamp(entry.at, i18n.language, zone)}
            </span>
            <span className="min-w-0 break-words text-on">
              {t(ACTS[entry.act], {
                email: entry.email ?? "",
                number: entry.number ?? "",
              })}
              {entry.by ? ` · ${entry.by}` : ""}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

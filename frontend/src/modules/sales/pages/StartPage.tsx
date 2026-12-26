import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  BookOpen,
  ClipboardList,
  ClipboardPaste,
  Plus,
  Upload,
} from "lucide-react";

import {
  Badge,
  Card,
  EmptyState,
  NativeSelect,
  PHONE_QUERY,
  PageActions,
  QueryResult,
  ReadOnlyNotice,
  StatStrip,
  formatDateInZone,
  formatDateTime,
  useCanWrite,
  useMediaQuery,
  useModulePageHeader,
  type PageAction,
  type StatItem,
} from "@/module-sdk";

import type { Start, StartTodo } from "../api/sales";
import { PromiseText } from "../components/Promises";
import { PhoneTodoRow } from "../components/PhoneTodoRow";
import { UrgentBadge } from "../components/Urgent";
import { useDraftInputs, useStart } from "../hooks/useSales";
import { useMoney } from "../lib/money";

const FILTER_KEYS = {
  all: "start.filters.all",
  confirm: "start.filters.confirm",
  late: "start.filters.late",
  waiting: "start.filters.waiting",
} as const;
const FILTERS = Object.keys(FILTER_KEYS) as Array<keyof typeof FILTER_KEYS>;
type Filter = keyof typeof FILTER_KEYS;

const TODO_KEYS = {
  late: { title: "todo.late", badge: "todoBadge.late" },
  arrived: { title: "todo.arrived", badge: "todoBadge.arrived" },
  waiting: { title: "todo.waiting", badge: "todoBadge.waiting" },
  changed: { title: "todo.changed", badge: "todoBadge.changed" },
  ready: { title: "todo.ready", badge: "todoBadge.ready" },
  sent_back: { title: "todo.sent_back", badge: "todoBadge.sent_back" },
  invoice_failed: {
    title: "todo.invoice_failed",
    badge: "todoBadge.invoice_failed",
  },
} as const;

function matches(filter: Filter, todo: StartTodo): boolean {
  if (filter === "all") return true;
  if (filter === "confirm") return todo.kind === "confirm";
  if (filter === "late") return todo.late;
  return todo.waiting;
}

function startActions(
  t: TFunction<"sales">,
  canWrite: boolean,
  canDraft: boolean,
  isPhone: boolean,
): PageAction[] {
  const guide: PageAction = {
    id: "guide",
    label: t("start.guide"),
    menuIcon: <BookOpen size={16} />,
    variant: "outline",
    to: "/sales/guide",
  };
  if (!canWrite) return [guide];
  const fromMessage: PageAction = {
    id: "message",
    label: t("message.button"),
    icon: <ClipboardPaste size={16} />,
    variant: "outline",
    to: "/sales/orders/new?from_message=1",
  };
  return [
    guide,
    ...(canDraft ? [fromMessage] : []),
    {
      id: "import",
      label: t("start.import"),
      menuIcon: <Upload size={16} />,
      variant: "outline",
      to: "/sales/import",
    },
    {
      id: "new",
      // Beside the title and the menu a phone has room for one word.
      label: isPhone ? t("start.newShort") : t("start.newOrder"),
      icon: <Plus size={16} aria-hidden="true" />,
      role: "create",
      variant: "primary",
      to: "/sales/orders/new",
    },
  ];
}

export default function StartPage() {
  const { t } = useTranslation("sales");
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("sales");
  const start = useStart();
  const [filter, setFilter] = useState<Filter>("all");
  const inputs = useDraftInputs();
  const canDraft = inputs.text || inputs.photo;
  const isPhone = useMediaQuery(PHONE_QUERY);

  useEffect(() => {
    setHeader({
      title: t("title"),
      subtitle: t("description"),
      actions: (
        <PageActions
          size="default"
          actions={startActions(t, canWrite, canDraft, isPhone)}
        />
      ),
    });
  }, [setHeader, t, canWrite, canDraft, isPhone]);

  return (
    <div className="flex flex-col gap-3.5 md:gap-5">
      <ReadOnlyNotice module="sales" />
      <QueryResult query={start}>
        {(data) => (
          <StartBody
            data={data}
            filter={filter}
            onFilter={setFilter}
            canWrite={canWrite}
            isPhone={isPhone}
          />
        )}
      </QueryResult>
    </div>
  );
}

function StartBody({
  data,
  filter,
  onFilter,
  canWrite,
  isPhone,
}: {
  data: Start;
  filter: Filter;
  onFilter: (filter: Filter) => void;
  canWrite: boolean;
  isPhone: boolean;
}) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  const toConfirm = data.counts.to_confirm;
  // The tile and the filter exist only while a customer's order waits.
  const shown = filter === "confirm" && !toConfirm ? "all" : filter;
  const todo = data.todo.filter((item) => matches(shown, item));
  const standing = data.standing_problems ?? [];
  const nothingAtAll =
    standing.length === 0 && data.todo.length === 0 && data.owed.length === 0;
  return (
    <>
      <Counters counts={data.counts} phone={isPhone} />

      {nothingAtAll ? (
        <EmptyState
          icon={ClipboardList}
          title={
            data.has_orders ? t("start.nothingWaits") : t("start.nothingYet")
          }
          description={
            data.has_orders
              ? t("start.nothingWaitsHint")
              : canWrite
                ? t("start.nothingYetHint")
                : t("start.nothingYetHintReadOnly")
          }
        />
      ) : null}

      {standing.length > 0 ? (
        <Card className="p-0">
          <h2 className="px-4 pt-4 text-sm md:text-base font-semibold">
            {t("start.standing")}
          </h2>
          <ul className="m-0 mt-2 list-none p-0">
            {standing.map((row, index) => (
              <li key={index} className="border-t border-border">
                <Link
                  to={`/partners/${row.partner_id}`}
                  className="block px-4 py-3 text-inherit no-underline hover:bg-surface-raised"
                >
                  <span className="block text-sm font-semibold">
                    {row.partner_name ?? "—"}
                  </span>
                  <span className="block text-sm text-on-warning break-words">
                    {row.problem}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {data.todo.length > 0 ? (
        <Card className="p-0">
          {/* The hint stays under its heading: the filter stands beside the
              two, so its height moves neither. A phone has the heading and the
              filter on one line, and the hint under both. */}
          <div className="flex flex-wrap items-start justify-between gap-3 px-4 pb-2 pt-4 max-md:items-center max-md:gap-y-0">
            <div className="min-w-0 flex-[1_1_240px] max-md:contents">
              <h2 className="m-0 text-sm md:text-base font-semibold max-md:flex-1 max-md:whitespace-nowrap">
                {t("start.todo")}{" "}
                <span className="text-on-muted">{data.todo.length}</span>
              </h2>
              <p className="m-0 mt-1 text-sm text-on-muted max-md:order-last max-md:basis-full">
                {t("start.todoHint")}
              </p>
            </div>
            <div className={isPhone ? "ml-auto" : "w-48"}>
              <NativeSelect
                label={isPhone ? undefined : t("start.filter")}
                aria-label={isPhone ? t("start.filter") : undefined}
                plain={isPhone}
                value={shown}
                onChange={(event) => onFilter(event.target.value as Filter)}
              >
                {FILTERS.filter(
                  (value) => value !== "confirm" || toConfirm,
                ).map((value) => (
                  <option key={value} value={value}>
                    {t(FILTER_KEYS[value])}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>
          <ul className="m-0 list-none p-0">
            {todo.map((item) =>
              item.kind === "confirm" ? (
                <ConfirmRow
                  key={`${item.order_id}-confirm`}
                  item={item}
                  canWrite={canWrite}
                  phone={isPhone}
                />
              ) : (
                <TodoRow
                  key={`${item.order_id}-${item.kind}-${item.document_number}`}
                  item={item}
                  canWrite={canWrite}
                  phone={isPhone}
                />
              ),
            )}
          </ul>
          {todo.some((item) => item.kind === "confirm") ? (
            <p className="m-0 border-t border-border px-4 py-3 text-sm text-on-muted">
              {t("start.confirmHint")}
            </p>
          ) : null}
        </Card>
      ) : null}

      {data.owed.length > 0 ? (
        <Card className="p-0">
          <h2 className="px-4 pt-4 text-sm md:text-base font-semibold">
            {t("start.owedTitle")}
          </h2>
          <p className="px-4 pb-2 text-sm text-on-muted">
            {t("start.owedHint")}
          </p>
          <ul className="m-0 list-none p-0">
            {data.owed.map((row) => (
              <li key={row.order_id} className="border-t border-border">
                <Link
                  to={`/sales/orders/${row.order_id}`}
                  className="flex flex-wrap items-center gap-3 px-4 py-3 text-inherit no-underline hover:bg-surface-raised"
                >
                  {/* The basis sends the money to its own line on a narrow
                      phone rather than break the order's number apart. */}
                  <span className="min-w-0 flex-1 basis-32">
                    <span className="block text-sm font-semibold">
                      {row.partner_name ?? "—"}
                    </span>
                    <span className="block text-sm text-on-muted break-words">
                      {row.number}
                      {row.due_on
                        ? ` · ${t("start.dueOn", { date: formatDateInZone(row.due_on, undefined) })}`
                        : ""}
                    </span>
                  </span>
                  <span className="text-sm font-semibold tabular-nums max-md:ml-auto">
                    {money(row.owed_now, row.currency)}
                  </span>
                  {canWrite && (
                    <span className="text-sm text-on-secondary">
                      {t("start.recordPayment")}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </>
  );
}

/** The figures over the list: cards from `md` up, one strip on a phone, where
 * a late order is red only while there is one. */
function Counters({
  counts,
  phone,
}: {
  counts: Start["counts"];
  phone: boolean;
}) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  const toConfirm = counts.to_confirm;
  const figures: StatItem[] = [
    ...(toConfirm
      ? [
          {
            key: "confirm",
            label: t("start.toConfirm"),
            value: toConfirm,
            note: t("start.toConfirmNote"),
          },
        ]
      : []),
    {
      key: "late",
      label: t("start.late"),
      value: counts.late,
      tone: counts.late > 0 ? "danger" : "default",
    },
    { key: "ready", label: t("start.ready"), value: counts.ready_to_ship },
    {
      key: "waiting",
      label: t("start.waiting"),
      value: counts.waiting_for_goods,
      note:
        counts.goods_arrived > 0
          ? t("start.goodsArrived", { arrived: counts.goods_arrived })
          : undefined,
    },
    {
      key: "owed",
      label: t("start.owedNow"),
      value: money(counts.owed_now, null),
      note: t("start.owedCustomers", { orders: counts.owed_orders }),
    },
  ];
  if (phone) return <StatStrip items={figures} />;
  return (
    <div
      className={`grid grid-cols-2 gap-3 ${toConfirm ? "lg:grid-cols-5" : "lg:grid-cols-4"}`}
    >
      {figures.map(({ key, label, value, note }) => (
        <Counter key={key} label={label} value={value} note={note} />
      ))}
    </div>
  );
}

function Counter({
  label,
  value,
  note,
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
}) {
  return (
    <Card className="p-4">
      <p className="m-0 text-sm text-on-muted">{label}</p>
      <p className="m-0 mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {note ? <p className="m-0 mt-0.5 text-sm text-on-muted">{note}</p> : null}
    </Card>
  );
}

function TodoRow({
  item,
  canWrite,
  phone,
}: {
  item: StartTodo;
  canWrite: boolean;
  phone: boolean;
}) {
  const { t } = useTranslation("sales");
  const kind = Object.hasOwn(TODO_KEYS, item.kind)
    ? (item.kind as keyof typeof TODO_KEYS)
    : "ready";
  const title =
    kind === "arrived" && !canWrite
      ? t("todo.arrivedReadOnly", { who: item.partner_name ?? "—" })
      : kind === "ready" && item.fulfillment === "pickup"
        ? t("todo.readyPickup", { who: item.partner_name ?? "—" })
        : t(TODO_KEYS[kind].title, { who: item.partner_name ?? "—" });
  const badge = t(TODO_KEYS[kind].badge);
  const tone =
    kind === "late" || kind === "invoice_failed"
      ? "danger"
      : kind === "changed"
        ? "warning"
        : "info";
  const meta = [
    item.number,
    item.document_number,
    item.promised_date
      ? t("start.promised", {
          date: formatDateInZone(item.promised_date, undefined),
        })
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const warnings = (
    <>
      {item.waiting && (kind === "ready" || kind === "late") ? (
        <span className="block text-sm text-on-warning">
          {t("todo.partlyShort")}
        </span>
      ) : null}
      {(item.promises ?? []).map((promise) => (
        <PromiseText key={promise.id} promise={promise} />
      ))}
    </>
  );
  if (phone)
    return (
      <PhoneTodoRow
        orderId={item.order_id}
        title={title}
        meta={meta}
        status={badge}
        tone={tone}
        urgent={item.urgent}
      >
        {warnings}
      </PhoneTodoRow>
    );
  return (
    <li className="border-t border-border">
      <Link
        to={`/sales/orders/${item.order_id}`}
        className="flex flex-wrap items-center gap-3 px-4 py-3 text-inherit no-underline hover:bg-surface-raised"
      >
        <span className="min-w-0 flex-[1_1_240px]">
          <span className="block text-sm font-semibold">{title}</span>
          <span className="block text-sm text-on-muted break-words">
            {meta}
          </span>
          {warnings}
        </span>
        {item.urgent ? <UrgentBadge /> : null}
        <Badge variant={tone}>{badge}</Badge>
      </Link>
    </li>
  );
}

/** An order a customer sent: the day they want it and what there is less of. */
function ConfirmRow({
  item,
  canWrite,
  phone,
}: {
  item: StartTodo;
  canWrite: boolean;
  phone: boolean;
}) {
  const { t } = useTranslation("sales");
  const who = item.partner_name ?? "—";
  const count = item.line_count ?? 0;
  const meta = [
    item.number,
    // A phone's title ends at the customer; the line count stands here.
    phone ? t("start.lines", { count }) : null,
    formatDateTime(item.received_at),
    item.wanted_date
      ? t("start.wants", {
          date: formatDateInZone(item.wanted_date, undefined),
        })
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const warnings = (item.short_lines ?? []).map((product, index) => (
    <span key={index} className="block text-sm text-on-warning">
      {t("start.lessThanAsked", { product })}
    </span>
  ));
  if (phone)
    return (
      <PhoneTodoRow
        orderId={item.order_id}
        title={
          canWrite
            ? t("start.confirmTitle", { who })
            : t("start.confirmTitleReadOnly", { who })
        }
        meta={meta}
        status={t("todoBadge.confirm")}
        tone="warning"
        urgent={item.urgent}
      >
        {warnings}
      </PhoneTodoRow>
    );
  return (
    <li className="border-t border-border">
      <Link
        to={`/sales/orders/${item.order_id}`}
        className="flex flex-wrap items-center gap-3 px-4 py-3 text-inherit no-underline hover:bg-surface-raised"
      >
        <span className="min-w-0 flex-[1_1_240px]">
          <span className="block text-sm font-semibold">
            {canWrite
              ? t("start.confirmFrom", { who, count })
              : t("start.confirmFromReadOnly", { who, count })}
          </span>
          <span className="block text-sm text-on-muted break-words">
            {meta}
          </span>
          {warnings}
        </span>
        {item.urgent ? <UrgentBadge /> : null}
        <Badge variant="warning">{t("todoBadge.confirm")}</Badge>
        {canWrite ? (
          <span className="text-sm text-on-secondary">
            {t("start.checkAndConfirm")}
          </span>
        ) : null}
      </Link>
    </li>
  );
}

import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Globe, Inbox, Phone, Trash2 } from "lucide-react";
import { toast } from "sonner";

import {
  ActionMenu,
  Button,
  buttonVariants,
  ConfirmDialog,
  EmptyState,
  formatDateInZone,
  PageActions,
  Pagination,
  PhoneList,
  PhoneListRow,
  PhoneListTop,
  QueryResult,
  ReadOnlyNotice,
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
  Table,
  TableOrCards,
  Th,
  useCanWrite,
  useModulePageHeader,
  useOrganizationTimezone,
} from "@/module-sdk";

import type { RentalRequest, RequestAnswer } from "../api/customerPage";
import { PassAnswerSheet } from "../components/PassAnswerSheet";
import {
  Clashes,
  RequestStatusBadge,
  thingsText,
  useRequesterName,
  useRequestKind,
} from "../components/RequestFacts";
import {
  REQUESTS_PER_PAGE,
  useDeclineRequest,
  useDeleteRequest,
  useRequests,
} from "../hooks/useCustomerPage";
import { dayRange } from "../lib/days";
import { useMoney } from "../lib/money";

interface Actions {
  accept: (request: RentalRequest) => void;
  decline: (request: RentalRequest) => void;
  remove: (request: RentalRequest) => void;
}

/** What customers ask for through the page, waiting first. */
export default function RequestsPage() {
  const { t, i18n } = useTranslation("rentals");
  const navigate = useNavigate();
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("rentals");
  const [waitingPage, setWaitingPage] = useState(0);
  const [closedPage, setClosedPage] = useState(0);
  const waiting = useRequests(false, waitingPage);
  const closed = useRequests(true, closedPage);
  const decline = useDeclineRequest();
  const remove = useDeleteRequest();
  const nameOf = useRequesterName();
  const [declining, setDeclining] = useState<RentalRequest | null>(null);
  const [removing, setRemoving] = useState<RentalRequest | null>(null);
  const [answer, setAnswer] = useState<RequestAnswer | null>(null);

  useEffect(() => {
    setHeader({
      title: t("title"),
      actions: (
        <PageActions
          size="default"
          actions={[
            {
              id: "customer-page",
              label: t("requests.customerPage"),
              icon: <Globe size={16} aria-hidden="true" />,
              role: "create",
              variant: "outline",
              to: "/rentals/customer-page",
            },
          ]}
        />
      ),
    });
  }, [setHeader, t]);

  const actions: Actions = {
    accept: (request) =>
      navigate(`/rentals/bookings/new?request=${request.id}`),
    decline: setDeclining,
    remove: setRemoving,
  };

  return (
    <div className="space-y-4 md:space-y-6">
      <ReadOnlyNotice module="rentals" />
      <QueryResult query={waiting}>
        {(page) => (
          <RequestSection
            title={t("requests.waiting", { total: page.total })}
            requests={page.items}
            total={page.total}
            page={waitingPage}
            onPage={setWaitingPage}
            canWrite={canWrite}
            actions={actions}
            empty={
              <EmptyState
                variant="compact"
                icon={Inbox}
                title={t("requests.empty")}
                description={t("requests.emptyHint")}
              />
            }
          />
        )}
      </QueryResult>
      <QueryResult query={closed}>
        {(page) =>
          page.total ? (
            <RequestSection
              title={t("requests.closed", { total: page.total })}
              requests={page.items}
              total={page.total}
              page={closedPage}
              onPage={setClosedPage}
              canWrite={canWrite}
              actions={actions}
              closed
            />
          ) : null
        }
      </QueryResult>

      <ConfirmDialog
        open={declining !== null}
        title={t("requests.declineTitle")}
        message={
          declining
            ? t("requests.declineMessage", {
                name: nameOf(declining),
                things: thingsText(declining.lines),
                days: dayRange(
                  declining.start_date,
                  declining.end_date,
                  i18n.language,
                ),
              })
            : ""
        }
        confirmLabel={t("requests.decline")}
        variant="danger"
        errorFallback={t("errors.generic")}
        onConfirm={async () => {
          if (!declining) return;
          const told = await decline.mutateAsync(declining.id);
          setDeclining(null);
          if (told.emailed) {
            toast.success(t("requests.answer.sent", { email: told.email }));
          } else {
            setAnswer(told);
          }
        }}
        onCancel={() => setDeclining(null)}
      />
      <ConfirmDialog
        open={removing !== null}
        title={t("requests.deleteTitle")}
        message={t("requests.deleteMessage")}
        confirmLabel={t("requests.delete")}
        variant="danger"
        errorFallback={t("errors.generic")}
        onConfirm={async () => {
          if (!removing) return;
          await remove.mutateAsync(removing.id);
          setRemoving(null);
        }}
        onCancel={() => setRemoving(null)}
      />
      {answer ? (
        <PassAnswerSheet answer={answer} onClose={() => setAnswer(null)} />
      ) : null}
    </div>
  );
}

interface SectionProps {
  title: string;
  requests: RentalRequest[];
  total: number;
  page: number;
  onPage: (page: number) => void;
  canWrite: boolean;
  actions: Actions;
  closed?: boolean;
  /** What stands in place of an empty list. */
  empty?: React.ReactNode;
}

function RequestSection(props: SectionProps) {
  const { requests, total, page, onPage, empty } = props;
  if (!requests.length && empty) return <>{empty}</>;
  return (
    <section className="space-y-2">
      <TableOrCards
        below="lg"
        table={<RequestTable {...props} />}
        cards={<RequestCards {...props} />}
      />
      {total > REQUESTS_PER_PAGE ? (
        <Pagination
          skip={page * REQUESTS_PER_PAGE}
          limit={REQUESTS_PER_PAGE}
          total={total}
          onPrev={() => onPage(page - 1)}
          onNext={() => onPage(page + 1)}
          onPageChange={(next) => onPage(next - 1)}
        />
      ) : null}
    </section>
  );
}

function RequestTable({
  title,
  requests,
  canWrite,
  actions,
  closed,
}: SectionProps) {
  const { t } = useTranslation("rentals");
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface-card">
      <h2 className="m-0 border-b border-border px-4 py-3.5 text-sm md:text-base font-semibold">
        {title}
      </h2>
      <Table caption={title}>
        <thead>
          <tr>
            <Th>{t("requests.column.customer")}</Th>
            <Th>{t("requests.column.days")}</Th>
            <Th>{t("requests.column.things")}</Th>
            <Th className="text-right">{t("requests.column.value")}</Th>
            <Th>
              {closed
                ? t("requests.column.outcome")
                : t("requests.column.sent")}
            </Th>
            <Th>
              <span className="sr-only">{t("requests.column.actions")}</span>
            </Th>
          </tr>
        </thead>
        <tbody>
          {requests.map((request) => (
            <RequestRow
              key={request.id}
              request={request}
              canWrite={canWrite}
              actions={actions}
              closed={closed}
            />
          ))}
        </tbody>
      </Table>
    </div>
  );
}

function RequestRow({
  request,
  canWrite,
  actions,
  closed,
}: {
  request: RentalRequest;
  canWrite: boolean;
  actions: Actions;
  closed?: boolean;
}) {
  const { t, i18n } = useTranslation("rentals");
  const timezone = useOrganizationTimezone();
  const money = useMoney();
  const nameOf = useRequesterName();
  const kindOf = useRequestKind();
  const name = nameOf(request);
  return (
    <tr className="border-b border-border align-top last:border-b-0">
      <td className="px-4 py-3">
        <span className="block font-semibold [overflow-wrap:anywhere]">
          {name}
        </span>
        <span className="block text-on-muted">{kindOf(request)}</span>
        <span className="block text-on-muted [overflow-wrap:anywhere]">
          {[request.phone, request.email].filter(Boolean).join(" · ")}
        </span>
      </td>
      <td className="whitespace-nowrap px-4 py-3">
        {dayRange(request.start_date, request.end_date, i18n.language)}
      </td>
      <td className="px-4 py-3 [overflow-wrap:anywhere]">
        <span className="block">{thingsText(request.lines)}</span>
        {request.delivery ? (
          <span className="block text-on-muted">
            {t("requests.delivery", {
              address: request.delivery_address ?? "",
            })}
          </span>
        ) : null}
        <Clashes request={request} />
        {request.note ? (
          <span className="block text-on-secondary">„{request.note}”</span>
        ) : null}
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
        {request.total == null ? (
          <span className="text-on-muted">{t("requests.noPrice")}</span>
        ) : (
          <>
            <span className="block font-semibold">
              {money(request.total, request.currency)}
            </span>
            {Number(request.deposit) > 0 ? (
              <span className="block text-xs text-on-muted">
                {t("requests.deposit", {
                  amount: money(request.deposit ?? 0, request.currency),
                })}
              </span>
            ) : null}
          </>
        )}
      </td>
      <td className="whitespace-nowrap px-4 py-3">
        {closed ? (
          <RequestStatusBadge request={request} />
        ) : (
          formatDateInZone(request.created_at, timezone, {
            variant: "datetime",
          })
        )}
      </td>
      <td className="px-4 py-3">
        <div className="flex justify-end gap-2">
          {!closed && canWrite ? (
            <>
              <Button
                type="button"
                variant="ghostDanger"
                size="sm"
                onClick={() => actions.decline(request)}
              >
                {t("requests.decline")}
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => actions.accept(request)}
              >
                {t("requests.accept")}
              </Button>
            </>
          ) : null}
          {closed && request.booking_id ? (
            <Link
              to={`/rentals/bookings/${request.booking_id}`}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              {t("requests.openBooking")}
            </Link>
          ) : null}
          {closed && canWrite ? (
            <Button
              type="button"
              variant="ghostDanger"
              size="icon"
              aria-label={t("requests.deleteNamed", { name })}
              onClick={() => actions.remove(request)}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          ) : null}
        </div>
      </td>
    </tr>
  );
}

function RequestCards({
  title,
  requests,
  canWrite,
  actions,
  closed,
}: SectionProps) {
  const { t, i18n } = useTranslation(["rentals", "common"]);
  const money = useMoney();
  const nameOf = useRequesterName();
  const [openId, setOpenId] = useState<string | null>(null);
  const opened = requests.find((request) => request.id === openId);
  return (
    <>
      <PhoneListTop summary={title} />
      <PhoneList>
        {requests.map((request) => (
          <PhoneListRow
            key={request.id}
            title={nameOf(request)}
            onOpen={() => setOpenId(request.id)}
            value={
              request.total == null
                ? undefined
                : money(request.total, request.currency)
            }
            action={
              closed && canWrite ? (
                <ActionMenu
                  label={t("common:a11y.actionsNamed", {
                    name: nameOf(request),
                  })}
                  actions={[
                    {
                      id: "delete",
                      label: t("requests.delete"),
                      icon: <Trash2 size={16} />,
                      destructive: true,
                      onSelect: () => actions.remove(request),
                    },
                  ]}
                />
              ) : undefined
            }
          >
            <div className="mt-0.5 text-xs text-on-muted">
              <p className="m-0">
                {dayRange(request.start_date, request.end_date, i18n.language)}
              </p>
              <p className="m-0 [overflow-wrap:anywhere]">
                {thingsText(request.lines)}
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                {closed ? <RequestStatusBadge request={request} /> : null}
                {request.delivery ? (
                  <span>{t("requests.deliveryShort")}</span>
                ) : null}
              </div>
              <Clashes request={request} />
            </div>
          </PhoneListRow>
        ))}
      </PhoneList>
      {opened ? (
        <RequestSheet
          request={opened}
          canWrite={canWrite}
          actions={actions}
          onClose={() => setOpenId(null)}
        />
      ) : null}
    </>
  );
}

/** One request on a phone, with its answers. */
function RequestSheet({
  request,
  canWrite,
  actions,
  onClose,
}: {
  request: RentalRequest;
  canWrite: boolean;
  actions: Actions;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation("rentals");
  const money = useMoney();
  const nameOf = useRequesterName();
  const kindOf = useRequestKind();
  const waiting = request.status === "WAITING";
  return (
    <Sheet open onClose={onClose} maxWidth="md" aria-label={t("requests.one")}>
      <SheetHeader title={t("requests.one")} onClose={onClose} />
      <SheetBody className="flex flex-col gap-3 p-5 text-sm [overflow-wrap:anywhere]">
        <div>
          <p className="m-0 text-base font-semibold">{nameOf(request)}</p>
          <p className="m-0 text-on-muted">{kindOf(request)}</p>
          <p className="m-0 text-on-muted">
            {[request.phone, request.email].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div>
          <p className="m-0 font-semibold">
            {dayRange(request.start_date, request.end_date, i18n.language)}
          </p>
          <p className="m-0">{thingsText(request.lines)}</p>
          {request.total == null ? null : (
            <p className="m-0 tabular-nums">
              {money(request.total, request.currency)}
              {Number(request.deposit) > 0
                ? ` · ${t("requests.deposit", {
                    amount: money(request.deposit ?? 0, request.currency),
                  })}`
                : null}
            </p>
          )}
        </div>
        {request.delivery ? (
          <p className="m-0">
            {t("requests.delivery", {
              address: request.delivery_address ?? "",
            })}
          </p>
        ) : null}
        <Clashes request={request} />
        {request.note ? (
          <p className="m-0 text-on-secondary">„{request.note}”</p>
        ) : null}
        {request.phone ? (
          <a
            href={`tel:${request.phone.replace(/\s/g, "")}`}
            className={buttonVariants({ variant: "outline" })}
          >
            <Phone size={16} aria-hidden />
            {t("requests.call")}
          </a>
        ) : null}
        {request.booking_id ? (
          <Link
            to={`/rentals/bookings/${request.booking_id}`}
            className={buttonVariants({ variant: "outline" })}
          >
            {t("requests.openBooking")}
          </Link>
        ) : null}
      </SheetBody>
      {waiting && canWrite ? (
        <SheetFooter>
          <SheetActions>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onClose();
                actions.decline(request);
              }}
            >
              {t("requests.decline")}
            </Button>
            <Button
              type="button"
              variant="primary"
              onClick={() => actions.accept(request)}
            >
              {t("requests.accept")}
            </Button>
          </SheetActions>
        </SheetFooter>
      ) : null}
    </Sheet>
  );
}

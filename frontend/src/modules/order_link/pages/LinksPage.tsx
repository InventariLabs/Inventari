import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Link2, Plus, SearchX } from "lucide-react";

import {
  Badge,
  Button,
  buttonVariants,
  Card,
  copyTextOrExplain,
  EmptyState,
  formatDateInZone,
  Input,
  Pagination,
  QueryResult,
  ReadOnlyNotice,
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
  Table,
  TableOrCards,
  Tabs,
  TabsList,
  TabsTrigger,
  Th,
  useDebounce,
  useHasPermission,
  useModulePageHeader,
  useOrganizationTimezone,
} from "@/module-sdk";
import {
  CustomerPicker,
  type CustomerPickerHandle,
} from "@/modules/partners/moduleApi";

import type { LinkRow } from "../api/orderLink";
import { OrderLinkTabs } from "../components/OrderLinkTabs";
import { useIssueLink, useLinks, usePartnerLink } from "../hooks/useOrderLink";
import { formatStamp } from "../lib/format";

const PAGE_SIZE = 25;
type LinkFilter = "active" | "off" | "all";
const tabOf = (partnerId: string) => `/partners/${partnerId}?tab=order_link`;

/** Every customer's link at once; each is worked on in the customer's own tab. */
export default function LinksPage() {
  // Reading the list takes the same key as issuing a link.
  const canManage = useHasPermission("order_link:manage");
  return canManage ? <Links /> : <LinksRefused />;
}

function LinksRefused() {
  const { t } = useTranslation("order_link");
  const { setHeader } = useModulePageHeader();
  useEffect(() => {
    setHeader({ title: t("links.title") });
  }, [setHeader, t]);
  return <ReadOnlyNotice module="order_link" right="manage" />;
}

function Links() {
  const { t } = useTranslation("order_link");
  const { setHeader } = useModulePageHeader();
  const [search, setSearch] = useState("");
  const [state, setState] = useState<LinkFilter>("active");
  const [skip, setSkip] = useState(0);
  const [picking, setPicking] = useState(false);
  const debounced = useDebounce(search.trim(), 250);
  const links = useLinks({
    search: debounced || undefined,
    state: state === "all" ? undefined : state,
    skip,
    limit: PAGE_SIZE,
  });

  useEffect(() => {
    setHeader({
      title: t("links.title"),
      subtitle: t("links.subtitle"),
      actions: (
        <div className="flex flex-wrap gap-2">
          <Link
            to="/order-link/guide"
            className={buttonVariants({ variant: "outline" })}
          >
            {t("links.guide")}
          </Link>
          <Button
            leftIcon={<Plus size={16} />}
            onClick={() => setPicking(true)}
          >
            {t("links.issue")}
          </Button>
        </div>
      ),
    });
  }, [setHeader, t]);

  return (
    <div className="space-y-6">
      <OrderLinkTabs />
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <Input
            type="search"
            aria-label={t("links.search")}
            placeholder={t("links.search")}
            value={search}
            maxLength={100}
            onChange={(event) => {
              setSearch(event.target.value);
              setSkip(0);
            }}
          />
        </div>
        <Tabs
          defaultValue="active"
          value={state}
          onValueChange={(value) => {
            setState(value as LinkFilter);
            setSkip(0);
          }}
        >
          <TabsList aria-label={t("links.state")}>
            <TabsTrigger value="active" size="sm">
              {t("links.filters.active")}
            </TabsTrigger>
            <TabsTrigger value="off" size="sm">
              {t("links.filters.off")}
            </TabsTrigger>
            <TabsTrigger value="all" size="sm">
              {t("links.filters.all")}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      <QueryResult query={links}>
        {(page) =>
          page.items.length === 0 ? (
            debounced || state !== "active" ? (
              <EmptyState
                icon={SearchX}
                title={t("links.noMatch")}
                description={t("links.noMatchHint")}
              />
            ) : (
              <EmptyState
                icon={Link2}
                title={t("links.empty")}
                description={t("links.emptyHint")}
                primaryAction={
                  <Button onClick={() => setPicking(true)}>
                    {t("links.issue")}
                  </Button>
                }
              />
            )
          ) : (
            <>
              <TableOrCards
                below="lg"
                table={<LinksTable rows={page.items} />}
                cards={<LinkCards rows={page.items} />}
              />
              {page.total > PAGE_SIZE ? (
                <Pagination
                  skip={skip}
                  limit={PAGE_SIZE}
                  total={page.total}
                  onPrev={() => setSkip(Math.max(0, skip - PAGE_SIZE))}
                  onNext={() => setSkip(skip + PAGE_SIZE)}
                />
              ) : null}
              <p className="m-0 text-xs text-on-muted">{t("links.footnote")}</p>
            </>
          )
        }
      </QueryResult>

      {picking ? <PickCustomer onClose={() => setPicking(false)} /> : null}
    </div>
  );
}

function useRowText() {
  const { t, i18n } = useTranslation("order_link");
  const zone = useOrganizationTimezone();
  return {
    t,
    issued: (row: LinkRow) => formatDateInZone(row.issued_at, zone),
    stamp: (instant: string | null) =>
      instant ? formatStamp(instant, i18n.language) : t("tab.never"),
  };
}

function StateBadge({ state }: { state: LinkRow["state"] }) {
  const { t } = useTranslation("order_link");
  return (
    <Badge variant={state === "active" ? "success" : "secondary"}>
      {t(state === "active" ? "state.active" : "state.off")}
    </Badge>
  );
}

function Waiting({ count }: { count: number }) {
  return count ? <Badge variant="warning">{count}</Badge> : <>0</>;
}

function LinksTable({ rows }: { rows: LinkRow[] }) {
  const { t, issued, stamp } = useRowText();
  return (
    <Card className="p-0">
      <Table caption={t("links.title")}>
        <thead>
          <tr>
            <Th>{t("links.columns.customer")}</Th>
            <Th>{t("links.columns.state")}</Th>
            <Th>{t("tab.issued")}</Th>
            <Th>{t("tab.lastOpened")}</Th>
            <Th>{t("tab.lastUsed")}</Th>
            <Th>{t("links.columns.waiting")}</Th>
            <Th className="text-right">{t("links.columns.actions")}</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.partner_id} className="border-t border-border">
              <td className="px-4 py-3 font-semibold">{row.partner_name}</td>
              <td className="px-4 py-3">
                <StateBadge state={row.state} />
              </td>
              <td className="px-4 py-3">{issued(row)}</td>
              <td className="px-4 py-3">{stamp(row.last_opened_at)}</td>
              <td className="px-4 py-3">{stamp(row.last_used_at)}</td>
              <td className="px-4 py-3 tabular-nums">
                <Waiting count={row.waiting} />
              </td>
              <td className="px-4 py-3 text-right">
                <Link
                  to={tabOf(row.partner_id)}
                  aria-label={t("links.openOne", { name: row.partner_name })}
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  {t("links.open")}
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}

function LinkCards({ rows }: { rows: LinkRow[] }) {
  const { t, issued, stamp } = useRowText();
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      {rows.map((row) => (
        <li key={row.partner_id}>
          <Card className="p-0">
            <Link
              to={tabOf(row.partner_id)}
              className="flex flex-col gap-2 p-4 text-sm no-underline"
            >
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 break-words font-semibold text-on">
                  {row.partner_name}
                </span>
                <StateBadge state={row.state} />
              </span>
              <span className="text-on-muted">
                {t("tab.issued")}: {issued(row)}
              </span>
              <span className="text-on-muted">
                {t("tab.lastOpened")}: {stamp(row.last_opened_at)}
              </span>
              <span className="text-on-muted">
                {t("tab.lastUsed")}: {stamp(row.last_used_at)}
              </span>
              <span className="text-on-muted">
                {t("links.columns.waiting")}: <Waiting count={row.waiting} />
              </span>
            </Link>
          </Card>
        </li>
      ))}
    </ul>
  );
}

function PickCustomer({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation("order_link");
  const navigate = useNavigate();
  const [partnerId, setPartnerId] = useState("");
  const link = usePartnerLink(partnerId);
  const issue = useIssueLink(partnerId);
  // A working link is never replaced from here: the customer's tab asks first.
  const issues = Boolean(
    partnerId &&
    link.data?.partner_active &&
    link.data.link?.state !== "active",
  );
  // The button promises the link until the chosen customer proves to have one.
  const opens = Boolean(partnerId) && !link.isLoading && !issues;
  const issueAndOpen = () =>
    issue.mutate(false, {
      onSuccess: async (url) => {
        if (await copyTextOrExplain(url, t("common:copy.failed"))) {
          toast.success(t("tab.copied"));
        }
        navigate(tabOf(partnerId));
      },
    });

  const customer = useRef<CustomerPickerHandle>(null);
  // Escape and a press beside the dialog close the new-customer form first.
  const closeTopmost = useCallback(() => {
    if (!customer.current?.dismissCreate()) onClose();
  }, [onClose]);

  return (
    <Sheet
      open
      onClose={closeTopmost}
      maxWidth="md"
      aria-label={t("links.issue")}
    >
      <SheetHeader title={t("links.issue")} onClose={onClose} />
      <SheetBody className="p-5">
        <div className="flex flex-col gap-3">
          <CustomerPicker
            ref={customer}
            id="order-link-customer"
            label={t("links.columns.customer")}
            value={partnerId}
            onChange={setPartnerId}
            placeholder={t("links.pickCustomer")}
            searchPlaceholder={t("links.search")}
          />
          <p className="m-0 text-sm text-on-muted">{t("links.pickHint")}</p>
        </div>
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button variant="outline" onClick={onClose}>
            {t("common:actions.cancel")}
          </Button>
          <Button
            disabled={!partnerId || link.isLoading}
            isLoading={issue.isPending}
            onClick={opens ? () => navigate(tabOf(partnerId)) : issueAndOpen}
          >
            {t(opens ? "links.pickContinue" : "tab.issueCopy")}
          </Button>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}

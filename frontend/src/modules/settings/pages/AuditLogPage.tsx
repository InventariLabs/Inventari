/**
 * /settings/audit-log, admin-only: the organization's immutable audit log with
 * filters and a client-side CSV export.
 *
 * Rows show readable names. The ids stay in tooltips and in the CSV, because a
 * name can change later.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { format, subWeeks } from "date-fns";
import { isUnreachableError } from "@/lib/errors";
import { downloadCsv, toCsv } from "@/lib/csv";
import { Calendar, Download, History, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { InlineQueryError, QueryFailure } from "@/components/ui/QueryResult";
import { Badge } from "@/components/ui/Badge";
import { DateInput } from "@/components/ui/DateInput";
import Pagination from "@/components/ui/Pagination";
import { useListedPermissionLabel } from "@/modules/shared/hooks/permissionLabel";
import { useAllCategories } from "@/modules/shared/hooks/useCategories";
import { useUoms } from "@/modules/shared/hooks/useUoms";
import { useKeysetPaging } from "@/hooks/useKeysetPaging";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import {
  useAuditLog,
  useAuditMembers,
  useAuditTargetTypes,
} from "@/modules/settings/hooks/useAuditLog";
import {
  auditChanges,
  auditFieldTitles,
  bufferRuleTitle,
  hasUnnamedCategory,
  snapshotIdentity,
  type AuditChange,
} from "@/modules/settings/utils/auditChanges";
import { useOrganization } from "@/modules/settings/hooks/useOrganization";
import { referenceTargetType } from "@/modules/settings/utils/auditChanges";
import {
  formatDate,
  formatDateRange,
  getTodayFilename,
} from "@/utils/formatters";
import { toast } from "sonner";
import { copyTextOrExplain } from "@/lib/clipboard";
import type { AuditLogEntry } from "@/types/core";
import type { BadgeProps } from "@/components/ui/Badge";
import { formatDateTime } from "@/utils/helpers";
import {
  AuditActor,
  AuditDetail,
  AuditPhoneRow,
  AuditTarget,
  apiKeyActor,
  importFileOf,
  reasonTextOf,
  removedCollectionNames,
  targetTypeLabel,
} from "@/modules/settings/components/AuditLogEntry";
import { useModuleSettingTitles } from "@/modules/settings/hooks/useModuleSettingTitles";
import {
  placeIdsOf,
  placeTitle,
  withReadablePlaces,
} from "@/modules/settings/utils/auditPlaces";
import {
  PHONE_QUERY,
  PageActions,
  PhoneList,
  PhoneListTop,
  useLocationsById,
  useMediaQuery,
} from "@/module-sdk";
import { categoryLabel } from "@/lib/i18nHelpers";
import type { AuditActorFilter } from "@/lib/api/auditLog";

const PAGE_SIZE = 100;

/**
 * Words for an act on one kind of record, where the stock vocabulary says
 * nothing: the log files a revoked invitation or API key as a soft delete and
 * an accepted invitation as a "use".
 */
const TARGET_ACTION_LABELS: Record<
  string,
  Record<string, (t: (key: string) => string) => string>
> = {
  invitation: {
    SOFT_DELETE: (t) => t("settings.audit.revoked"),
    USE: (t) => t("settings.audit.invitationAccepted"),
  },
  api_key: {
    SOFT_DELETE: (t) => t("settings.audit.revoked"),
  },
  // Taking these away is an administrative act, not a stock "hard delete".
  role: { HARD_DELETE: (t) => t("settings.audit.removed") },
  webhook_endpoint: { HARD_DELETE: (t) => t("settings.audit.removed") },
  ai_connection: { HARD_DELETE: (t) => t("settings.audit.removed") },
};

/**
 * A rental booking's act, in the words of its own screen. The row's audit
 * action is UPDATE; the snapshot's `action` says which act it was.
 */
const RENTAL_ACTION_LABELS: Record<string, string> = {
  PICKUP: "settings.audit.rentalActions.PICKUP",
  RETURN: "settings.audit.rentalActions.RETURN",
  EXTEND: "settings.audit.rentalActions.EXTEND",
  CANCEL: "settings.audit.rentalActions.CANCEL",
};

/**
 * What a sales order or price list row's `act` says happened, in the words of
 * its own screen. The row's audit action is only CREATE or UPDATE.
 */
const SALES_ACTION_LABELS: Record<string, string> = {
  create: "settings.audit.salesActions.create",
  edit: "settings.audit.salesActions.edit",
  confirm: "settings.audit.salesActions.confirm",
  reserve: "settings.audit.salesActions.reserve",
  return: "settings.audit.salesActions.return",
  add_line: "settings.audit.salesActions.add_line",
  edit_line: "settings.audit.salesActions.edit_line",
  remove_line: "settings.audit.salesActions.remove_line",
  payment: "settings.audit.salesActions.payment",
  send: "settings.audit.salesActions.send",
  cancel: "settings.audit.salesActions.cancel",
  close: "settings.audit.salesActions.close",
  refuse: "settings.audit.salesActions.refuse",
  promise: "settings.audit.salesActions.promise",
  invoice_outcome: "settings.audit.salesActions.invoice_outcome",
  invoice_reopen: "settings.audit.salesActions.invoice_reopen",
  add_row: "settings.audit.salesActions.add_row",
  remove_row: "settings.audit.salesActions.remove_row",
};

/**
 * What an order link row's `act` says happened, in the words of its owner's
 * screen. The row's audit action is only CREATE or UPDATE.
 */
const ORDER_LINK_ACTION_LABELS: Record<string, string> = {
  issued: "settings.audit.orderLinkActions.issued",
  replaced: "settings.audit.orderLinkActions.replaced",
  switched_off: "settings.audit.orderLinkActions.switched_off",
  sent: "settings.audit.orderLinkActions.sent",
  order_received: "settings.audit.orderLinkActions.order_received",
  order_withdrawn: "settings.audit.orderLinkActions.order_withdrawn",
};

type ActionVariant = NonNullable<BadgeProps["variant"]>;

const ACTION_VARIANT: Record<string, ActionVariant> = {
  CREATE: "success",
  UPDATE: "secondary",
  QUANTITY_CHANGE: "secondary",
  MOVE: "secondary",
  USE: "secondary",
  IMPORT: "secondary",
  DOWNLOAD: "secondary",
  DISPOSE: "warning",
  RESTORE: "success",
  SOFT_DELETE: "warning",
  PURGE: "danger",
  HARD_DELETE: "danger",
};

/** What a module's row switched it to, when the row is the switch itself. */
function switchedTo(row: Pick<AuditLogEntry, "snapshot">): boolean | null {
  const after = row.snapshot?.after as Record<string, unknown> | undefined;
  return typeof after?.enabled === "boolean" ? after.enabled : null;
}

/** The word for a change of a module itself, when the row is one. */
function moduleAction(
  action: string,
  t: (key: string) => string,
  row?: Pick<AuditLogEntry, "target_type" | "snapshot">,
): string | null {
  if (action !== "UPDATE" || row?.target_type !== "module") return null;
  const switched = switchedTo(row);
  if (switched !== null) {
    return switched
      ? t("settings.audit.moduleEnabled")
      : t("settings.audit.moduleDisabled");
  }
  // A profile writes its module settings when it is applied, under the person
  // who chose it. The row must not pass for that person's own edit.
  return String(row.snapshot?.subject ?? "").startsWith("profile:")
    ? t("settings.audit.profileDefault")
    : null;
}

function actionLabel(
  action: string,
  t: (key: string) => string,
  row?: Pick<AuditLogEntry, "target_type" | "snapshot">,
): string {
  const ofModule = moduleAction(action, t, row);
  if (ofModule) return ofModule;
  if (row?.target_type === "rental_booking") {
    const verb = row.snapshot?.action;
    if (typeof verb === "string" && RENTAL_ACTION_LABELS[verb]) {
      return t(RENTAL_ACTION_LABELS[verb]);
    }
  }
  const act = row?.snapshot?.act;
  if (typeof act === "string") {
    const labelKey = SALES_ACTION_LABELS[act] ?? ORDER_LINK_ACTION_LABELS[act];
    if (labelKey) return t(labelKey);
  }
  const own = row && TARGET_ACTION_LABELS[row.target_type]?.[action];
  if (own) return own(t);
  const translated = t(`settings.audit.actions.${action}`);
  return translated === `settings.audit.actions.${action}`
    ? action
    : translated;
}

/**
 * The module a row is about, or null. A module's entries carry its name in the
 * snapshot, where the Target column reads it too.
 */
function moduleOf(row: AuditLogEntry): string | null {
  return row.target_type === "module" ? snapshotIdentity(row.snapshot) : null;
}

/**
 * The exported journal: the row's columns plus the key's prefix, without which
 * an auditor could not tell a key's work from its owner's.
 */
function auditLogCsv(rows: AuditLogEntry[]): string {
  const header = [
    "id",
    "created_at",
    "user_id",
    "user_email",
    "api_key",
    "action",
    "target_type",
    "target_id",
    "target_label",
    "reason",
    "reason_text",
    "snapshot",
    "removed_collections",
    "import_file",
  ];
  const pickName = (r: AuditLogEntry): string =>
    snapshotIdentity(r.snapshot, r.target_type) ?? "";
  const body = rows.map((r) => [
    r.id,
    r.created_at,
    r.user_id ?? "",
    r.user_email ?? "",
    apiKeyActor(r) ?? "",
    r.action,
    r.target_type,
    r.target_id,
    pickName(r),
    r.reason ?? "",
    reasonTextOf(r) ?? "",
    r.snapshot ? JSON.stringify(r.snapshot) : "",
    removedCollectionNames(r).join("; "),
    importFileOf(r) ?? "",
  ]);
  return toCsv([header, ...body]);
}

/**
 * What the filters are built from: the kinds of record in the log itself, and
 * the members. Either failing leaves its select with nothing to offer, which
 * the page says.
 *
 * The members query is settings' own; useOrgMembers belongs to the approvals
 * module, whose internals are off-limits (frontend/AGENTS.md §2).
 */
function useAuditFilterLookups() {
  const targetTypesQuery = useAuditTargetTypes();
  const membersQuery = useAuditMembers();
  const failed = targetTypesQuery.isError ? targetTypesQuery : membersQuery;
  return {
    targetTypes: targetTypesQuery.data ?? [],
    members: membersQuery.data ?? [],
    lookupError: failed.isError ? failed.error : null,
    retryLookups: () => {
      if (targetTypesQuery.isError) void targetTypesQuery.refetch();
      if (membersQuery.isError) void membersQuery.refetch();
    },
  };
}

/** The period in force, in the words of a phone's button. */
function periodName(
  since: string,
  until: string,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  if (since && until) {
    return since === until ? formatDate(since) : formatDateRange(since, until);
  }
  // The date field's own "A week ago".
  if (since === format(subWeeks(new Date(), 1), "yyyy-MM-dd")) {
    return t("settings.audit.period.lastWeek");
  }
  if (since) {
    return t("settings.audit.period.from", { date: formatDate(since) });
  }
  return until
    ? t("settings.audit.period.to", { date: formatDate(until) })
    : t("settings.audit.period.all");
}

export default function AuditLogPage() {
  const { t } = useTranslation("common");
  const isPhone = useMediaQuery(PHONE_QUERY);
  const { setHeader } = useModulePageHeader();

  const [targetType, setTargetType] = useState<string>("");
  const [userId, setUserId] = useState<string>("");
  const [actor, setActor] = useState<AuditActorFilter | "">("");
  const [since, setSince] = useState<string>("");
  const [until, setUntil] = useState<string>("");
  // An empty journal means either that nothing has happened yet or that the
  // filter matched nothing.
  const hasFilters = Boolean(targetType || userId || actor || since || until);
  // Rows shown in full. A change list is short by default, so a product's
  // nutrition document does not decide the height of its row.
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  // A phone's list opens one row at a time.
  const [openId, setOpenId] = useState<string | null>(null);

  const { targetTypes, members, lookupError, retryLookups } =
    useAuditFilterLookups();

  // Names an `organization_id` in a snapshot. The shell has already loaded it,
  // so this reads the cache.
  const { data: organization } = useOrganization();

  const question = useMemo(
    () => ({
      target_type: targetType || undefined,
      user_id: userId || undefined,
      actor: actor || undefined,
      since: since || undefined,
      until: until || undefined,
    }),
    [targetType, userId, actor, since, until],
  );

  // A new question starts from the first page: a position in one list means
  // nothing in another.
  const paging = useKeysetPaging(question);

  const filters = useMemo(
    () => ({ ...question, limit: PAGE_SIZE, cursor: paging.cursor }),
    [question, paging.cursor],
  );

  const { data, isLoading, isError, error, isPlaceholderData, refetch } =
    useAuditLog(filters);
  // Memoised because `resolveId` depends on it, and `?? []` is a fresh array on
  // every render.
  const rows: AuditLogEntry[] = useMemo(() => data?.items ?? [], [data]);
  const total = data?.total ?? 0;
  // The server counts only up to a cap; past it the bar says "more than".
  const totalCapped = data?.total_capped ?? false;

  /**
   * A name for an id, from what this page can vouch for, in this order:
   *
   * 1. The organization, whose name does not depend on the rows shown.
   * 2. The category list, asked for only when an entry points at a category
   *   without naming it.
   * 3. Rows of the same kind as the field asks for. By kind, because a module's
   *   row has the organization's id as its target and a module's name in its
   *   snapshot.
   * 4. The members, loaded for the filter.
   *
   * Anything else has no name here.
   */
  // Both list permissions; the catalogue that names them is read only when such
  // a row is on the page.
  const showsPermissions = rows.some(
    (row) => row.target_type === "api_key" || row.target_type === "role",
  );
  const permissionLabel = useListedPermissionLabel(showsPermissions);
  const { data: categories } = useAllCategories({
    enabled: rows.some((row) => hasUnnamedCategory(row.snapshot)),
  });
  const resolveId = useMemo(() => {
    const namesByKind = new Map<string, Map<string, string>>();
    for (const row of rows) {
      const label = snapshotIdentity(row.snapshot, row.target_type);
      if (!label) continue;
      const ofKind = namesByKind.get(row.target_type) ?? new Map();
      ofKind.set(row.target_id, label);
      namesByKind.set(row.target_type, ofKind);
    }
    // An assistant has no address; it goes by its name.
    const memberLabels = new Map<string, string>();
    for (const member of members) {
      const label = member.email ?? member.name;
      if (label) memberLabels.set(member.id, label);
    }
    return (uuid: string, kind?: string) => {
      if (kind === "permission") {
        // One the catalogue does not list is left to the caller.
        return permissionLabel(uuid);
      }
      if (kind === "organization" && organization?.id === uuid) {
        return organization.name ?? null;
      }
      if (kind === "category") {
        const category = categories?.find(({ id }) => id === uuid);
        if (category) return categoryLabel(t, category.code, category.name);
      }
      const named = kind
        ? namesByKind.get(referenceTargetType(kind))?.get(uuid)
        : undefined;
      return named ?? memberLabels.get(uuid) ?? null;
    };
  }, [members, rows, organization, permissionLabel, categories, t]);

  const { data: units } = useUoms();
  // Places that share a name are told apart by their paths; the system's own
  // places are named as the product screens name them.
  const { byId: places } = useLocationsById(
    useMemo(() => placeIdsOf(rows), [rows]),
  );

  const titleOf = (row: AuditLogEntry): string | null =>
    placeTitle(row, places) ??
    bufferRuleTitle(row.target_type, row.snapshot, resolveId, t);

  const changesOf = (row: AuditLogEntry): AuditChange[] =>
    auditChanges(
      withReadablePlaces(row, places, t).snapshot,
      row.action,
      resolveId,
      t,
      row.target_type,
      units,
    );

  // The names a module gives its own settings, for the rows that changed one.
  const moduleTitles = useModuleSettingTitles(rows.map(moduleOf));
  const titlesOf = (row: AuditLogEntry) =>
    auditFieldTitles(
      row.target_type,
      moduleTitles[moduleOf(row) ?? ""],
      row.snapshot,
    );

  const toggleExpanded = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const onExport = useCallback(() => {
    // Dated the day the reader took it out, in their own zone.
    downloadCsv(auditLogCsv(rows), `audit-log-${getTodayFilename()}.csv`);
  }, [rows]);

  useEffect(() => {
    setHeader({
      title: t("settings.audit.title"),
      subtitle: t("settings.audit.subtitle"),
      actionsInPhoneBar: true,
      // Wider screens have it beside the filters.
      actions: (
        <PageActions
          actions={[
            {
              id: "refresh",
              label: t("actions.refresh"),
              icon: <RefreshCw size={16} />,
              only: "phone",
              disabled: isLoading,
              onSelect: () => void refetch(),
            },
          ]}
        />
      ),
    });
  }, [setHeader, t, isLoading, refetch]);

  const onCopy = async (uuid: string) => {
    if (await copyTextOrExplain(uuid, t("common:copy.failed"))) {
      toast.success(t("actions.copied"));
    }
  };

  const recordFields = (
    <>
      <NativeSelect
        label={t("settings.audit.targetType")}
        wrapperClassName="w-full sm:w-48"
        value={targetType}
        onChange={(e) => setTargetType(e.target.value)}
      >
        <option value="">{t("settings.audit.anyTarget")}</option>
        {targetTypes.map((tt) => (
          <option key={tt} value={tt}>
            {targetTypeLabel(tt, t)}
          </option>
        ))}
      </NativeSelect>
      <NativeSelect
        label={t("settings.audit.userId")}
        wrapperClassName="w-full sm:w-56"
        value={userId}
        onChange={(e) => setUserId(e.target.value)}
      >
        <option value="">{t("settings.audit.allUsers")}</option>
        {members.map((m) => (
          <option key={m.id} value={m.id}>
            {m.email ?? m.name}
          </option>
        ))}
      </NativeSelect>
    </>
  );
  // What the organization did, or what its machine credentials did.
  const actorField = (
    <NativeSelect
      label={t("settings.audit.actor.label")}
      wrapperClassName="w-full sm:w-44"
      value={actor}
      onChange={(e) => setActor(e.target.value as AuditActorFilter | "")}
    >
      <option value="">{t("settings.audit.actor.everyone")}</option>
      <option value="human">{t("settings.audit.actor.people")}</option>
      <option value="api_key">{t("settings.audit.actor.apiKeys")}</option>
    </NativeSelect>
  );
  const clearPeriod = () => {
    setSince("");
    setUntil("");
  };
  const dateFields = (
    <>
      {/* Both ends: "since" alone cannot answer what happened that
          afternoon. */}
      <DateInput
        label={t("settings.audit.since")}
        value={since}
        onChange={setSince}
        presets={["minus1Week", "minus1Month"]}
        wrapperClassName="w-full sm:w-44"
      />
      <DateInput
        label={t("settings.audit.until")}
        value={until}
        onChange={setUntil}
        presets={["today", "yesterday"]}
        wrapperClassName="w-full sm:w-44"
      />
    </>
  );
  const lookupNotice = lookupError != null && (
    <InlineQueryError
      error={lookupError}
      message={
        isUnreachableError(lookupError)
          ? undefined
          : t("settings.audit.filtersLoadFailed")
      }
      onRetry={retryLookups}
    />
  );
  // What stands in the rows' place while there are none to show.
  const placeholder = isLoading ? (
    <div className="p-8 text-center text-sm text-on-muted">
      {t("messages.loading")}
    </div>
  ) : isError ? (
    <QueryFailure
      error={error}
      title={t("settings.audit.loadFailed")}
      onRetry={() => void refetch()}
    />
  ) : rows.length === 0 ? (
    <div className="p-8 text-center text-sm text-on-muted">
      <History size={28} className="mx-auto mb-2 opacity-40" />
      {hasFilters
        ? t("settings.audit.empty")
        : t("settings.audit.emptyNoFilters")}
    </div>
  ) : null;

  return (
    <div className="space-y-2 md:space-y-4">
      {isPhone ? (
        <>
          <PhoneListTop
            sheet={{
              activeCount: [targetType, userId, actor, since || until].filter(
                Boolean,
              ).length,
              onClear: () => {
                setTargetType("");
                setUserId("");
                setActor("");
                clearPeriod();
              },
              children: (
                <>
                  {recordFields}
                  {actorField}
                  {dateFields}
                  {lookupNotice}
                </>
              ),
            }}
            shortcut={{
              icon: <Calendar size={16} aria-hidden="true" />,
              title: t("settings.audit.period.label"),
              value: periodName(since, until, t),
              active: Boolean(since || until),
              onClear: clearPeriod,
              children: dateFields,
            }}
            end={
              <Button
                variant="outline"
                size="icon"
                onClick={onExport}
                disabled={rows.length === 0}
                aria-label={t("settings.audit.exportCsv")}
                title={t("settings.audit.exportCsv")}
              >
                <Download size={16} aria-hidden="true" />
              </Button>
            }
          />
          {placeholder ?? (
            <PhoneList>
              {rows.map((r) => (
                <AuditPhoneRow
                  key={r.id}
                  row={r}
                  changes={changesOf(r)}
                  actionLabel={actionLabel(r.action, t, r)}
                  expanded={openId === r.id}
                  onToggle={() => setOpenId(openId === r.id ? null : r.id)}
                  onCopy={onCopy}
                  t={t}
                  titles={titlesOf(r)}
                  title={titleOf(r)}
                />
              ))}
            </PhoneList>
          )}
        </>
      ) : (
        <>
          <Card className="p-4">
            <div className="flex flex-wrap items-end gap-3">
              {recordFields}
              {actorField}
              {dateFields}
              <div className="flex w-full flex-wrap gap-2 sm:ml-auto sm:w-auto">
                <Button
                  variant="outline"
                  className="flex-1 sm:flex-none"
                  onClick={() => void refetch()}
                  disabled={isLoading}
                  leftIcon={<RefreshCw size={16} />}
                >
                  {t("actions.refresh")}
                </Button>
                <Button
                  variant="outline"
                  className="flex-1 whitespace-nowrap sm:flex-none"
                  onClick={onExport}
                  disabled={rows.length === 0}
                  leftIcon={<Download size={16} />}
                >
                  {t("settings.audit.exportCsv")}
                </Button>
              </div>
            </div>
            {lookupNotice && <div className="mt-3">{lookupNotice}</div>}
          </Card>

          <Card className="p-0 overflow-hidden">
            {placeholder ?? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-surface-raised border-b border-border">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium text-on-secondary">
                        {t("settings.audit.columns.timestamp")}
                      </th>
                      <th className="px-3 py-2 text-left font-medium text-on-secondary">
                        {t("settings.audit.columns.user")}
                      </th>
                      <th className="px-3 py-2 text-left font-medium text-on-secondary">
                        {t("settings.audit.columns.action")}
                      </th>
                      <th className="px-3 py-2 text-left font-medium text-on-secondary">
                        {t("settings.audit.columns.target")}
                      </th>
                      <th className="px-3 py-2 text-left font-medium text-on-secondary">
                        {t("settings.audit.columns.detail")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr
                        key={r.id}
                        className="border-b border-border/60 hover:bg-surface-raised/50"
                      >
                        <td className="px-3 py-2 whitespace-nowrap font-mono text-xs text-on-secondary">
                          {formatDateTime(r.created_at)}
                        </td>
                        <td className="px-3 py-2 text-xs">
                          <AuditActor row={r} t={t} />
                        </td>
                        <td className="px-3 py-2">
                          <Badge
                            variant={ACTION_VARIANT[r.action] ?? "outline"}
                          >
                            {actionLabel(r.action, t, r)}
                          </Badge>
                        </td>
                        <td className="px-3 py-2 text-xs">
                          <AuditTarget
                            row={r}
                            t={t}
                            onCopy={onCopy}
                            title={titleOf(r)}
                          />
                        </td>
                        <td className="px-3 py-2 align-top text-on-secondary text-xs">
                          <AuditDetail
                            row={r}
                            changes={changesOf(r)}
                            expanded={expanded.has(r.id)}
                            onToggle={() => toggleExpanded(r.id)}
                            t={t}
                            titles={titlesOf(r)}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}

      {/* With the error card in place of the rows, a count or a pager would
          describe what is not there. */}
      {!isError && (
        <Pagination
          skip={paging.page * PAGE_SIZE}
          limit={PAGE_SIZE}
          total={total}
          totalCapped={totalCapped}
          keyset={{ rows: rows.length, hasNext: Boolean(data?.next_cursor) }}
          onPrev={paging.goPrev}
          // While the next page loads the old rows are still shown, and their
          // cursor must not be taken for the new page's.
          onNext={() => !isPlaceholderData && paging.goNext(data?.next_cursor)}
        />
      )}
    </div>
  );
}

/**
 * AuditLogPage — /settings/audit-log
 *
 * Lists immutable AuditLog rows for the current org
 * with client-side filters (target_type, user_id, since) and a
 * client-side CSV export. Reads from GET /api/v1/audit-log via
 * ``useAuditLog``. Admin-only (SettingsShell group is gated on
 * isAdmin).
 *
 * The table now shows
 * human-readable labels — user_email (LEFT JOIN in backend),
 * snapshot.name for the target, i18n-mapped action/reason badges,
 * and a user picker instead of raw-UUID input. The UUID is retained
 * in tooltips and in CSV export (audit log must stay precise even
 * when names mutate).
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
 * An act can have a word of its own for one kind of record. The log files a
 * revoked invitation or API key as a soft delete and an accepted invitation as
 * a "use" — words of the stock vocabulary that say nothing about an access
 * that was taken back or given. Each entry is a pair the writers produce; the
 * rest of the actions read the same on every record.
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
  // Taking a role, a webhook channel or an AI connection away is an
  // administrative act on the organization's setup, not a stock "hard delete".
  role: { HARD_DELETE: (t) => t("settings.audit.removed") },
  webhook_endpoint: { HARD_DELETE: (t) => t("settings.audit.removed") },
  ai_connection: { HARD_DELETE: (t) => t("settings.audit.removed") },
};

/**
 * The act a rental booking journal row carries, in the words its own screen
 * uses. The row's audit action is UPDATE; the snapshot's `action` is what
 * says whether it was a hand-out, a return, an extension or a cancellation.
 */
const RENTAL_ACTION_LABELS: Record<string, string> = {
  PICKUP: "settings.audit.rentalActions.PICKUP",
  RETURN: "settings.audit.rentalActions.RETURN",
  EXTEND: "settings.audit.rentalActions.EXTEND",
  CANCEL: "settings.audit.rentalActions.CANCEL",
};

/**
 * What a sales order or price list row's `act` says happened, in the words
 * its own screen uses. The row's audit action is CREATE or UPDATE; the act
 * is the verb the person performed — "Close", "Payment", "Add price".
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
 * What an order link row's `act` says happened, in the words its owner's
 * screen uses. The row's audit action is CREATE or UPDATE; the act is the
 * event the link recorded — issued, replaced, sent, switched off, or an
 * order the customer sent or withdrew through it.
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
  // A profile writes its module settings when it is applied (onboarding, a
  // switch), under the person who chose it. The row says so instead of
  // passing for that person's own edit of a setting.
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
 * Which module a row is about, when it is about one.
 *
 * A module's entries carry the module's name where a record carries its name —
 * the toggle and the settings write both put it in the snapshot — which is
 * also what the Target column reads. It is the key to asking that module how
 * its settings call themselves.
 */
function moduleOf(row: AuditLogEntry): string | null {
  return row.target_type === "module" ? snapshotIdentity(row.snapshot) : null;
}

/**
 * The exported journal, columns matching the row plus the key's prefix.
 *
 * The export is the copy an auditor takes away, and the one place a revoked
 * key can still be asked about: keeping the prefix out of it would leave the
 * file unable to tell a key's work from its owner's.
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
 * What the filters are built from: the kinds of record in the log (built from
 * the log itself — a hand-typed list offered modules this profile does not
 * install and left out the things that actually changed) and the members.
 * Either failing leaves its select with nothing to offer, which the page says.
 *
 * The members query is local — settings owns its own member picker rather
 * than importing useOrgMembers from the approvals module (frontend/AGENTS.md §2:
 * a module's internals are off-limits).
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
  // An empty journal answers two different questions: an organization that
  // has not done anything yet, and a filter that matched nothing. The first
  // is the state of the data; the second is the state of the ask (the same
  // distinction `ItemsEmptyState` draws with its `hasFilters`).
  const hasFilters = Boolean(targetType || userId || actor || since || until);
  // Rows the reader asked to see in full. A change list is short by default
  // so that the size of a product's nutrition document stops deciding the
  // height of the row it changed.
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  // A phone's list opens one row at a time.
  const [openId, setOpenId] = useState<string | null>(null);

  const { targetTypes, members, lookupError, retryLookups } =
    useAuditFilterLookups();

  // The organization the journal belongs to. Every row here is about it, and
  // its name is what an `organization_id` in a snapshot means — the shell has
  // already loaded it, so this asks the cache rather than the network.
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

  // Any change to the question starts the journal again from its first page:
  // a position in one list means nothing in another.
  const paging = useKeysetPaging(question);

  const filters = useMemo(
    () => ({ ...question, limit: PAGE_SIZE, cursor: paging.cursor }),
    [question, paging.cursor],
  );

  const { data, isLoading, isError, error, isPlaceholderData, refetch } =
    useAuditLog(filters);
  // Memoised because `resolveId` reads it: `?? []` is a fresh array on every
  // render, and a dependency that always changes is a memo that never holds.
  const rows: AuditLogEntry[] = useMemo(() => data?.items ?? [], [data]);
  const total = data?.total ?? 0;
  // The journal counts only as far as the server's cap, as every list that
  // grows with the organization does; past it the bar says "more than".
  const totalCapped = data?.total_capped ?? false;

  /**
   * A name for an id, from what this page can vouch for.
   *
   * Four sources, in the order they can be trusted:
   *
   * 1. Rows of the *same* kind as the field asks for. A module switch-on puts
   *    the organization's id in its target column while its snapshot names the
   *    module — the one map this replaced held both by id alone, so a product
   *    row on the same page read `Organization: stats`. Names are kept by
   *    kind now, and only the kind the field names is asked for.
   * 2. The organization this page belongs to, which the settings shell has
   *    already loaded: every entry in the journal is about it, and its name
   *    does not depend on which rows the page is showing.
   * 3. The members, loaded above for the filter — a user id is a user id.
   * 4. The category list, asked for only when an entry on the page points at
   *    a category without naming it.
   *
   * Anything else is an id this page has no name for, and it says so.
   */
  // A key's row and a role's row both list permissions; the catalogue that
  // names them is read only when such a row is on the page.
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
        // A permission is named by what the key's dialog calls it; one the
        // catalogue does not list is left to the caller.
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
  // Places that share a name are told apart by their paths, and the system's
  // own places are named as the product screens name them.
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
    // The file is dated the day the reader took it out, in their own zone.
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

      {/* The error card replaces the rows, so a count of rows or a pager
          over them would describe what is not there. */}
      {!isError && (
        <Pagination
          skip={paging.page * PAGE_SIZE}
          limit={PAGE_SIZE}
          total={total}
          totalCapped={totalCapped}
          keyset={{ rows: rows.length, hasNext: Boolean(data?.next_cursor) }}
          onPrev={paging.goPrev}
          // The cursor on screen belongs to the page it came with; while the
          // next page loads the old rows are still shown, and their cursor must
          // not be taken for the new page's.
          onNext={() => !isPlaceholderData && paging.goNext(data?.next_cursor)}
        />
      )}
    </div>
  );
}

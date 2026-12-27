/**
 * The parts of one audit entry, shared by the table and a phone's row so the
 * two say the same.
 */
import { Fragment } from "react";
import type { TFunction } from "i18next";
import { Copy, KeyRound } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { useEnabledModulesOptional } from "@/contexts/ModulesContext";
import { useHasPermission } from "@/hooks/useHasPermission";
import { cn } from "@/lib/utils";
import { PhoneListRow } from "@/module-sdk";
import { documentTitle } from "@/modules/warehouse/moduleApi";
import { formatDateTime, formatDayMonthTime } from "@/utils/formatters";
import type { AuditLogEntry } from "@/types/core";
import {
  auditFieldLabel,
  auditModuleName,
  auditProfileName,
  snapshotIdentity,
  withoutRepeatedFields,
  type AuditChange,
} from "@/modules/settings/utils/auditChanges";
import type { TranslateFn } from "@/types/i18n";

function shortUuid(uuid: string): string {
  return uuid.slice(0, 8);
}

/** How many changed fields a row shows before it offers the rest. */
const CHANGES_SHOWN = 2;

/**
 * The number of the record an approval entry is about, when the entry carries
 * one. The request's own uuid names nothing a reader can look up.
 */
function approvedTargetNumber(row: AuditLogEntry): string | null {
  if (row.target_type !== "approval_request") return null;
  const approves = row.snapshot?.approves;
  if (typeof approves !== "object" || approves === null) return null;
  const number = (approves as Record<string, unknown>).number;
  return typeof number === "string" && number !== "" ? number : null;
}

/**
 * The label of a module, workspace mode or invitation. The snapshot carries the
 * code's key (`maker`, `equipment_wms`), so modules and modes read as the App
 * Store and Settings print them, and an invitation as its address and role.
 */
function codedTargetLabel(row: AuditLogEntry, t: TranslateFn): string | null {
  const snapshot = row.snapshot;
  if (typeof snapshot !== "object" || snapshot === null) return null;
  const record = snapshot as Record<string, unknown>;
  const name = snapshotIdentity(snapshot);
  if (row.target_type === "module" && name) return auditModuleName(t, name);
  if (row.target_type === "product_profile" && name) {
    return auditProfileName(t, name);
  }
  if (row.target_type === "invitation") {
    const { invited_email: email, role } = record;
    if (typeof email !== "string" || email === "") return null;
    const label =
      typeof role === "string" && role !== ""
        ? t(`common:settings.organization.memberRoles.${role}`, {
            defaultValue: role,
          })
        : null;
    return label ? `${email} · ${label}` : email;
  }
  return null;
}

/**
 * The booking's borrower, for rows written before the target carried the
 * borrower and the equipment together.
 */
function rentalBookingTarget(snapshot: unknown): string | null {
  if (typeof snapshot !== "object" || snapshot === null) return null;
  const borrower = (snapshot as Record<string, unknown>).borrower_name;
  return typeof borrower === "string" && borrower !== "" ? borrower : null;
}

/**
 * The number of a document, or of what an approval is about. A draft is named
 * by its kind, not by the identifier it carries until it is numbered.
 */
function numberedTargetLabel(
  row: AuditLogEntry,
  t: TranslateFn,
): string | null {
  const isDocument = row.target_type === "document";
  const number = isDocument
    ? snapshotIdentity(row.snapshot, row.target_type)
    : approvedTargetNumber(row);
  if (number === null) return null;
  // An approval's entry names the record and not the document's type.
  const type = isDocument ? row.snapshot?.type : null;
  return documentTitle(t, {
    number,
    type: typeof type === "string" ? type : targetTypeLabel("document", t),
  });
}

function targetLabel(row: AuditLogEntry, t: TranslateFn): string {
  return (
    numberedTargetLabel(row, t) ??
    codedTargetLabel(row, t) ??
    snapshotIdentity(row.snapshot) ??
    (row.target_type === "rental_booking"
      ? rentalBookingTarget(row.snapshot)
      : null) ??
    shortUuid(row.target_id)
  );
}

function reasonLabel(reason: string, t: (key: string) => string): string {
  const translated = t(`settings.audit.reasons.${reason}`);
  return translated === `settings.audit.reasons.${reason}`
    ? reason
    : translated;
}

/**
 * The prefix of the API key an entry was written by, or null when a person
 * wrote it on a screen. A revoked key leaves the list of keys, so this is all
 * that still ties the row to the credential.
 */
export function apiKeyActor(row: AuditLogEntry): string | null {
  const actor = row.meta_data?.actor;
  if (typeof actor !== "object" || actor === null) return null;
  const { type, key_prefix: prefix } = actor as Record<string, unknown>;
  return type === "api_key" && typeof prefix === "string" && prefix !== ""
    ? prefix
    : null;
}

/** What the key was called, on the entries that recorded it. */
function apiKeyName(row: AuditLogEntry): string | null {
  const actor = row.meta_data?.actor as Record<string, unknown> | undefined;
  const name = actor?.key_name;
  return typeof name === "string" && name !== "" ? name : null;
}

/**
 * What a stock count found (damaged, lost, …), from the correction's meta_data.
 * The entry's own `reason` says why the write happened.
 */
function discrepancyCodeOf(row: AuditLogEntry): string | null {
  const code = row.meta_data?.discrepancy_reason_code;
  return typeof code === "string" && code !== "" ? code : null;
}

/**
 * The sub-collections deleted together with a recipe collection, from
 * `meta_data.removed_collections` (a list of `{id, name}`). Nothing else in the
 * log names them.
 */
export function removedCollectionNames(row: AuditLogEntry): string[] {
  const removed = row.meta_data?.removed_collections;
  if (!Array.isArray(removed)) return [];
  return removed.flatMap((entry) => {
    const name = (entry as { name?: unknown } | null)?.name;
    return typeof name === "string" && name !== "" ? [name] : [];
  });
}

/**
 * The kind an entry's Target column names. An asset's create and edit entries
 * are written as `item` and its status changes as `equipment_asset`, so a
 * product entry owned by the equipment module, or carrying the equipment block
 * without naming an owner, reads as the asset it is.
 */
function targetKindOf(row: AuditLogEntry): string {
  if (row.target_type !== "item") return row.target_type;
  const snapshot = row.snapshot as Record<string, unknown> | null | undefined;
  if (snapshot?.module_name === "equipment") return "equipment_asset";
  const sides = [snapshot, snapshot?.before, snapshot?.after];
  const isAsset = sides.some((side) => {
    const meta = (side as { meta_data?: unknown } | null | undefined)
      ?.meta_data;
    return typeof meta === "object" && meta !== null && "equipment" in meta;
  });
  return isAsset ? "equipment_asset" : row.target_type;
}

export function targetTypeLabel(targetType: string, t: TranslateFn): string {
  const translated = t(`settings.audit.targetTypes.${targetType}`);
  // A module that journals records under its own name has no entry here; the
  // module catalogue names it, switched on or not.
  return translated === `settings.audit.targetTypes.${targetType}`
    ? auditModuleName(t, targetType)
    : translated;
}

/** One changed field: its name, then the value or both sides of it. */
function AuditChangeText({
  change,
  t,
  titles,
}: {
  change: AuditChange;
  t: TFunction;
  titles?: Record<string, string>;
}) {
  return (
    <>
      <span className="text-on-muted">
        {auditFieldLabel(change.path, t, titles)}:{" "}
      </span>
      {change.from === null ? change.to : `${change.from} → ${change.to}`}
    </>
  );
}

/**
 * The change list in one cell: two entries, then the rest on request. A
 * product's nutrition data is a JSON document that would otherwise fill half a
 * screen.
 */
function AuditChanges({
  changes,
  expanded,
  onToggle,
  t,
  titles,
}: {
  changes: AuditChange[];
  expanded: boolean;
  onToggle?: () => void;
  t: TFunction;
  /** A module's own names for its settings, when the entry is about them. */
  titles?: Record<string, string>;
}) {
  // No dash here: the row adds one only when it has no reason or code either.
  if (changes.length === 0) return null;
  const shown = expanded ? changes : changes.slice(0, CHANGES_SHOWN);
  return (
    <div className="space-y-0.5">
      {shown.map((change) => (
        <div key={change.path} className={expanded ? "" : "line-clamp-2"}>
          <AuditChangeText change={change} t={t} titles={titles} />
        </div>
      ))}
      {onToggle && changes.length > CHANGES_SHOWN && (
        <Button
          type="button"
          variant="ghost"
          size="inline"
          className="min-h-6 text-xs underline"
          onClick={onToggle}
        >
          {t(
            expanded
              ? "settings.audit.showLess"
              : "settings.audit.showWholeChange",
          )}
        </Button>
      )}
    </div>
  );
}

/** The record an entry is about: what it is called, its kind, its id. */
export function AuditTarget({
  row,
  t,
  onCopy,
  title,
}: {
  row: AuditLogEntry;
  t: TFunction;
  onCopy: (id: string) => void;
  /** What the page calls the record, where the entry's own name is not
      enough: a place's whole path, the category a rule is for. */
  title?: string | null;
}) {
  return (
    <div className="text-xs">
      <div className="text-on break-words max-w-[16rem]">
        {title ?? targetLabel(row, t)}
      </div>
      <div className="text-on-muted flex items-center gap-1 whitespace-nowrap">
        <span>{targetTypeLabel(targetKindOf(row), t)}</span>
        {/* A module's row has the organization's own id, the same on all of
            them. */}
        {row.target_type !== "module" && (
          <Button
            type="button"
            variant="ghost"
            size="contentSm"
            onClick={() => onCopy(row.target_id)}
            className="min-h-6 min-w-6 p-0.5 text-on-muted hover:text-on hover:bg-transparent active:bg-transparent"
            title={row.target_id}
            aria-label={t("common:settings.audit.copyId")}
          >
            <Copy size={11} aria-hidden="true" />
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * Who did it: the account, the key it used, or the system.
 *
 * Both the account and the key are named, because the key's name and prefix
 * still answer after it has been revoked. An entry of the circuit breaker names
 * the system, not an unknown user.
 */
export function AuditActor({ row, t }: { row: AuditLogEntry; t: TFunction }) {
  const prefix = apiKeyActor(row);
  const name = apiKeyName(row);
  return (
    <div className="text-xs">
      <div
        className="truncate"
        title={row.user_id ?? holderActor(row) ?? undefined}
      >
        {actorName(row, t)}
      </div>
      {prefix && (
        <div className="text-on-muted flex items-center gap-1 whitespace-nowrap">
          {name ? (
            <>
              {/* The icon stands for the word, to leave the line to the
                  name. */}
              <KeyRound size={11} className="shrink-0" aria-hidden="true" />
              <span className="sr-only">
                {t("common:settings.audit.actor.key")}
              </span>
              <span className="min-w-0 max-w-[10rem] truncate" title={name}>
                {name}
              </span>
            </>
          ) : (
            <span>{t("common:settings.audit.actor.key")}</span>
          )}
          <span>·</span>
          <span className="font-mono">{prefix}</span>
        </div>
      )}
    </div>
  );
}

/** The account, or whoever acted without one. */
function actorName(row: AuditLogEntry, t: TFunction): string {
  const known = row.user_email ?? holderActor(row);
  if (known) return known;
  if (systemActor(row)) return t("common:settings.audit.actor.system");
  return customerLinkActor(row)
    ? t("common:settings.audit.actor.customerLink")
    : t("common:settings.audit.unknownUser");
}

/**
 * The person without an account who confirmed or reported an asset from the
 * public link. The entry has no user; `meta_data.actor` carries who they are.
 */
function holderActor(row: AuditLogEntry): string | null {
  const actor = row.meta_data?.actor;
  if (typeof actor !== "object" || actor === null) return null;
  const { type, name, email } = actor as Record<string, unknown>;
  if (type !== "holder") return null;
  const text = [name, email].find((v) => typeof v === "string" && v !== "");
  return typeof text === "string" ? text : null;
}

/**
 * Whether the customer acted through their order link from the public page. The
 * entry has no user; only `meta_data.actor` says where it came from.
 */
function customerLinkActor(row: AuditLogEntry): boolean {
  const actor = row.meta_data?.actor;
  if (typeof actor !== "object" || actor === null) return false;
  const { type } = actor as Record<string, unknown>;
  return type === "customer_link";
}

/**
 * Whether the system, not a person, wrote this entry: the structured actor
 * (`meta_data.actor.type`), or the `auto_disabled` mark of the circuit
 * breaker's older rows.
 */
function systemActor(row: AuditLogEntry): boolean {
  const actor = row.meta_data?.actor;
  if (typeof actor === "object" && actor !== null) {
    const { type } = actor as Record<string, unknown>;
    if (type === "system") return true;
  }
  return row.meta_data?.auto_disabled === true;
}

/** A string field of an entry's meta_data, or null when it is absent. */
function stringMeta(row: AuditLogEntry, key: string): string | null {
  const value = row.meta_data?.[key];
  return typeof value === "string" && value !== "" ? value : null;
}

/** The file an import wrote this entry's record from, or null. */
export function importFileOf(row: AuditLogEntry): string | null {
  const run = row.meta_data?.import;
  if (typeof run !== "object" || run === null) return null;
  const { file } = run as Record<string, unknown>;
  return typeof file === "string" && file !== "" ? file : null;
}

/**
 * The caller's own words, when the write asked for a reason. The Detail column
 * prints it, and the CSV export keeps it for the auditor.
 */
export function reasonTextOf(row: AuditLogEntry): string | null {
  return stringMeta(row, "reason_text");
}

/**
 * The document behind the entry; a correction names both itself and the
 * document it corrects.
 *
 * The number is a link only where the module is enabled and the account may
 * read documents, else following it would be refused. A row from before the
 * document id was recorded shows the number as plain text.
 */
function AuditDocumentReference({
  row,
  t,
}: {
  row: AuditLogEntry;
  t: TFunction;
}) {
  const number = stringMeta(row, "document_number");
  const enabledModules = useEnabledModulesOptional();
  const mayRead = useHasPermission("warehouse:read");
  if (!number) return null;
  const documentId = stringMeta(row, "source_document_id");
  const corrects = stringMeta(row, "corrects_document_number");
  const reachable =
    documentId !== null && enabledModules.includes("warehouse") && mayRead;
  return (
    <span className="text-on-muted">
      {t("common:settings.audit.document")}:{" "}
      {reachable ? (
        <Link
          to={`/warehouse/documents/${documentId}`}
          className={cn(
            "inline-flex min-h-6 items-center text-on-primary hover:underline",
            // On a phone the press area runs down over the entry's padding, and
            // up over the reason: 44 px. With no reason above, it must not
            // cover the next control's area and stays at 37 px.
            "max-md:relative max-md:after:absolute max-md:after:inset-x-0 max-md:after:-top-px max-md:after:-bottom-3",
            (row.reason || reasonTextOf(row)) && "max-md:after:-top-2",
          )}
        >
          {number}
        </Link>
      ) : (
        number
      )}
      {corrects && (
        <span>
          {" · "}
          {t("common:settings.audit.corrects", { number: corrects })}
        </span>
      )}
    </span>
  );
}

/** What changed, and why: one under the other. */
export function AuditDetail({
  row,
  changes,
  expanded,
  onToggle,
  t,
  titles,
}: {
  row: AuditLogEntry;
  /** Resolved by the page: naming a uuid needs the members it has loaded. */
  changes: AuditChange[];
  expanded: boolean;
  /** Absent where the changes are always shown in full. */
  onToggle?: () => void;
  t: TFunction;
  /** A module's own names for its settings, when the entry is about them. */
  titles?: Record<string, string>;
}) {
  const code = discrepancyCodeOf(row);
  const document = stringMeta(row, "document_number");
  const reasonText = reasonTextOf(row);
  const importFile = importFileOf(row);
  // A production run's reason is a code without a number; naming the run tells
  // two runs on one day apart.
  const runNumber = stringMeta(row, "production_order_number");
  // Someone switched back on a channel the circuit breaker had switched off.
  // Without the sentence the row reads as a plain update.
  const reactivated = row.meta_data?.reactivated_after_circuit_breaker;
  const removedCollections = removedCollectionNames(row);
  return (
    <div className="flex flex-col gap-0.5">
      <AuditChanges
        changes={changes}
        expanded={expanded}
        onToggle={onToggle}
        t={t}
        titles={titles}
      />
      {importFile && (
        <span className="text-on-muted break-words">
          {t("common:settings.audit.fromImport", { file: importFile })}
        </span>
      )}
      {row.reason && (
        <span className="text-on-muted">
          {reasonLabel(row.reason, t)}
          {runNumber ? ` ${runNumber}` : ""}
        </span>
      )}
      {reasonText && (
        <span className="text-on-muted">
          {t("common:settings.audit.fields.reason_text")}: {reasonText}
        </span>
      )}
      {document && <AuditDocumentReference row={row} t={t} />}
      {reactivated === true && (
        <span className="text-on-muted">
          {t("common:settings.audit.reactivatedAfterBreaker")}
        </span>
      )}
      {removedCollections.length > 0 && (
        <span className="text-on-muted">
          {t("common:settings.audit.removedCollections", {
            names: removedCollections.join(", "),
          })}
        </span>
      )}
      {code && (
        <span className="text-on-muted">
          {t(`stock_takes:reasons.discrepancy.codes.${code}`, {
            defaultValue: code,
          })}
        </span>
      )}
      {!changes.length &&
        !row.reason &&
        !code &&
        !reactivated &&
        !document &&
        !reasonText &&
        !importFile &&
        removedCollections.length === 0 && <>—</>}
    </div>
  );
}

/**
 * One entry in a phone's list: on what and when, what was done and changed, and
 * who did it, a line each. Opened, it gives every line whole, the kind of
 * record, the reason and the record's id.
 */
export function AuditPhoneRow({
  row,
  changes,
  actionLabel,
  expanded,
  onToggle,
  onCopy,
  t,
  titles,
  title,
}: {
  row: AuditLogEntry;
  changes: AuditChange[];
  actionLabel: string;
  expanded: boolean;
  onToggle: () => void;
  onCopy: (id: string) => void;
  t: TFunction;
  /** A module's own names for its settings, when the entry is about them. */
  titles?: Record<string, string>;
  title?: string | null;
}) {
  const said = withoutRepeatedFields(changes, row.snapshot, t);
  const keyPrefix = apiKeyActor(row);
  const keyName = apiKeyName(row);
  const line = expanded ? "break-words" : "truncate";
  return (
    <PhoneListRow
      title={title ?? targetLabel(row, t)}
      onOpen={onToggle}
      expanded={expanded}
      aside={formatDayMonthTime(row.created_at)}
      panel={
        <div className="space-y-2 text-xs text-on-secondary">
          <p className="text-on-muted">
            {targetTypeLabel(targetKindOf(row), t)} ·{" "}
            {formatDateTime(row.created_at)}
          </p>
          <AuditDetail
            row={row}
            changes={said}
            expanded
            t={t}
            titles={titles}
          />
          {row.target_type !== "module" && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              leftIcon={<Copy size={16} />}
              onClick={() => onCopy(row.target_id)}
            >
              {t("common:settings.audit.copyId")}
            </Button>
          )}
        </div>
      }
    >
      <p className={cn("text-xs text-on-secondary", line)}>
        {actionLabel}
        {/* Open, the panel says the rest whole. */}
        {!expanded &&
          said.map((change) => (
            <Fragment key={change.path}>
              {" · "}
              <AuditChangeText change={change} t={t} titles={titles} />
            </Fragment>
          ))}
        {!expanded && said.length === 0 && row.reason && (
          <> · {reasonLabel(row.reason, t)}</>
        )}
      </p>
      <p className={cn("text-xs text-on-muted", line)}>
        {actorName(row, t)}
        {keyPrefix && (
          <>
            {" · "}
            {t("common:settings.audit.actor.key")}: {keyName && `${keyName} · `}
            <span className="font-mono">{keyPrefix}</span>
          </>
        )}
      </p>
    </PhoneListRow>
  );
}

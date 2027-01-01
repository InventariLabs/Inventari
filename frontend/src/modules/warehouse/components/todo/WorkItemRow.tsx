import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { MapPin, Trash2, User } from "lucide-react";
import { useCanWrite } from "@/hooks/useCanWrite";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { NativeSelect } from "@/components/ui/NativeSelect";
import type { WorkItem } from "@/modules/warehouse/types";
import { cn } from "@/lib/utils";
import { formatDate, formatDayMonth, todayIso } from "@/utils/formatters";
import { isNumberedDocument } from "@/modules/warehouse/lib/documentTitle";
import type { TranslateFn } from "@/types/i18n";
import { WorkItemCompactRow } from "./WorkItemCompactRow";
import {
  actionLabel,
  workItemNumber,
  workItemRecord,
  workItemSentence,
  workItemTarget,
} from "./workItemText";

export interface Member {
  id: string;
  name: string;
}

/** The grants beyond the warehouse's own that a task's button can need. */
export interface ModuleWrites {
  purchaseOrders: boolean;
  maker: boolean;
  stockTakes: boolean;
}

export function useModuleWrites(): ModuleWrites {
  return {
    purchaseOrders: useCanWrite("purchase_orders"),
    maker: useCanWrite("maker"),
    stockTakes: useCanWrite("stock_takes"),
  };
}

/**
 * The grants a task's own button can need, keyed as the picker answers. A
 * document's action and a putaway write to documents; a count, a production run
 * and a replenishment open another module's screen and need its write.
 * Reviewing an approval is open to whoever the queue named, which the picker
 * cannot enumerate, so its holders are the approve grant's.
 */
function itemActionGrants(item: WorkItem): string[] {
  if (item.source_kind === "replenishment") {
    return ["warehouse:write", "purchase_orders:write"];
  }
  if (item.source_kind === "putaway") return ["warehouse:write"];
  if (item.source_kind === "document") {
    return item.next_action === "review_approval"
      ? ["approvals:approve"]
      : ["warehouse:write"];
  }
  switch (item.next_action) {
    case "produce":
      return ["maker:write"];
    case "count":
      return ["stock_takes:write"];
    case "review_approval":
      return ["approvals:approve"];
    default:
      return ["warehouse:write"];
  }
}

/**
 * Who has the task: the person it was given to, else whoever holds its open
 * picking or receiving session.
 */
export function workItemPerson(item: WorkItem): Member | null {
  if (item.assignee_id && item.assignee_name) {
    return { id: item.assignee_id, name: item.assignee_name };
  }
  if (item.stage_holder_id && item.stage_holder_name) {
    return { id: item.stage_holder_id, name: item.stage_holder_name };
  }
  return null;
}

/**
 * The choices of a task's person picker. A task somebody is working on without
 * having been given it offers no "Unassigned": choosing it would free nothing.
 */
export function PersonOptions({
  item,
  members,
}: {
  item: WorkItem;
  members: Member[];
}) {
  const { t } = useTranslation("warehouse");
  const person = workItemPerson(item);
  const missing = person && !members.some((member) => member.id === person.id);
  return (
    <>
      {(item.assignee_id || !person) && (
        <option value="">{t("todo.unassigned")}</option>
      )}
      {(missing ? [person, ...members] : members).map((member) => (
        <option key={member.id} value={member.id}>
          {member.name}
        </option>
      ))}
    </>
  );
}

/** The people who hold everything the task's own action needs. */
export function assignableMembers(
  item: WorkItem,
  byPermission: Record<string, Member[]>,
): Member[] {
  const grants = itemActionGrants(item);
  const [first, ...rest] = grants;
  const base = byPermission[first] ?? [];
  return base.filter((member) =>
    rest.every((grant) =>
      (byPermission[grant] ?? []).some((holder) => holder.id === member.id),
    ),
  );
}

/**
 * Whether the account may press the task's button. A document's action and a
 * putaway write to documents; every other task needs the write of the module
 * whose screen it opens. Reviewing an approval is open to whoever the queue
 * named.
 */
export function canAct(
  item: WorkItem,
  canWrite: boolean,
  writes: ModuleWrites,
): boolean {
  if (!item.next_action && !item.action_href) return false;
  if (item.source_kind === "putaway") return canWrite;
  // Filling a pick face from reserve is a transfer too, and the proposal and
  // the move are the orders module's routes.
  if (item.source_kind === "replenishment") {
    return canWrite && writes.purchaseOrders;
  }
  if (item.source_kind === "document") {
    return item.next_action === "review_approval" || canWrite;
  }
  switch (item.next_action) {
    case "receive_delivery":
      return canWrite;
    case "produce":
      return writes.maker;
    case "count":
      return writes.stockTakes;
    case "review_approval":
      return true;
    default:
      return canWrite;
  }
}

function DueText({ item, short }: { item: WorkItem; short?: boolean }) {
  const { t } = useTranslation("warehouse");
  if (!item.due_date) return null;
  const day = short ? formatDayMonth : formatDate;
  if (item.overdue) {
    return (
      <span className="font-medium text-on-warning">
        {t("todo.overdue", { date: day(item.due_date) })}
      </span>
    );
  }
  return (
    <span>
      {item.due_date.slice(0, 10) === todayIso()
        ? t("todo.today")
        : day(item.due_date)}
    </span>
  );
}

/**
 * A badge with no colour of its own is framed in a phone's line of facts and
 * filled beside a desktop row's sentence.
 */
type NeutralBadge = "outline" | "secondary";

/** Whether the stock a backorder waits for is on the shelves, as the server read it. */
function StockCoverBadge({
  cover,
  neutral,
}: {
  cover: WorkItem["stock_cover"];
  neutral: NeutralBadge;
}) {
  const { t } = useTranslation("warehouse");
  switch (cover) {
    case "full":
      return <Badge variant="success">{t("todo.stockCover.full")}</Badge>;
    case "partial":
      return <Badge variant="warning">{t("todo.stockCover.partial")}</Badge>;
    case "none":
      return <Badge variant={neutral}>{t("todo.stockCover.none")}</Badge>;
    default:
      return null;
  }
}

function canChooseAssignee(
  item: WorkItem,
  canWrite: boolean,
  canAssign: boolean,
  done: boolean,
): boolean {
  return canWrite && canAssign && !done && item.kind !== "draft";
}

/** The task in words; a link to its record where no button opens it. */
function TaskSentence({
  sentence,
  record,
  done,
}: {
  sentence: string;
  record: string | null;
  done: boolean;
}) {
  const className = cn(
    "text-sm font-semibold break-words",
    done && "line-through",
    record
      ? "inline-flex min-h-touch items-center text-on-primary hover:underline md:min-h-0"
      : done
        ? "text-on-secondary"
        : "text-on",
  );
  return record ? (
    <Link to={record} className={className}>
      {sentence}
    </Link>
  ) : (
    <span className={className}>{sentence}</span>
  );
}

/**
 * Whether the account may throw this task's draft away from the list. A draft
 * that already carries the register's number is cancelled on its own page
 * instead, so the number stays on record.
 */
function mayDiscard(item: WorkItem, canWrite: boolean): boolean {
  return (
    canWrite &&
    item.kind === "draft" &&
    !isNumberedDocument({ number: item.number })
  );
}

function StageBadge({
  item,
  neutral,
}: {
  item: WorkItem;
  neutral: NeutralBadge;
}) {
  const { t } = useTranslation("warehouse");
  if (item.state !== "in_progress") return null;
  return (
    <Badge variant={neutral}>
      {item.stage_holder_name
        ? t("todo.stageWithHolder", {
            stage: t("todo.stage.in_progress"),
            name: item.stage_holder_name,
          })
        : t("todo.stage.in_progress")}
    </Badge>
  );
}

function rowVerb(t: TranslateFn, item: WorkItem, compact: boolean) {
  // A phone's row has room for the step alone: "Receive", not what it is of.
  return compact &&
    item.next_action === "receive_delivery" &&
    !item.action_label
    ? t("todo.receive")
    : actionLabel(t, item);
}

interface RowMarkProps {
  item: WorkItem;
  sentence: string;
  canWrite: boolean;
  selected?: boolean;
  onToggleSelect?: (id: string) => void;
  onToggleDone: (item: WorkItem, done: boolean) => void;
}

/** The boxes before a phone's task: done, for one's own, and the pick tick. */
function PhoneCheckboxes({
  item,
  sentence,
  canWrite,
  selected,
  onToggleSelect,
  onToggleDone,
}: RowMarkProps) {
  const { t } = useTranslation("warehouse");
  return (
    <>
      {item.kind === "custom" && canWrite && (
        <Checkbox
          checked={item.state === "done"}
          onChange={(e) => onToggleDone(item, e.target.checked)}
          aria-label={t("todo.markDone", { task: sentence })}
        />
      )}
      {onToggleSelect && (
        // The label is the 44 px target; the box inside stays 16 px.
        <label className="-m-3 flex h-touch w-touch shrink-0 cursor-pointer items-center justify-center sm:m-0 sm:h-auto sm:w-auto touch:-m-3">
          <input
            type="checkbox"
            checked={!!selected}
            onChange={() => onToggleSelect(item.source_id)}
            aria-label={t("bulk.selectAriaLabel", {
              number: workItemNumber(t, item),
            })}
            className="h-4 w-4 shrink-0 cursor-pointer rounded border-border text-primary-600 focus:ring-ring"
          />
        </label>
      )}
    </>
  );
}

/**
 * A desktop row's first column: a round mark for one's own task done, a square
 * box for a dispatch to pick with others. It keeps its width while empty, so
 * the sentences start at one edge.
 */
function RowMark({
  item,
  sentence,
  canWrite,
  selected,
  onToggleSelect,
  onToggleDone,
}: RowMarkProps) {
  const { t } = useTranslation("warehouse");
  if (!canWrite) return null;
  return (
    <div className="col-start-1 flex w-8 items-center">
      {item.kind === "custom" && (
        <Checkbox
          shape="round"
          touchTarget
          checked={item.state === "done"}
          onChange={(e) => onToggleDone(item, e.target.checked)}
          aria-label={t("todo.markDone", { task: sentence })}
        />
      )}
      {onToggleSelect && (
        <Checkbox
          touchTarget
          checked={!!selected}
          onChange={() => onToggleSelect(item.source_id)}
          aria-label={t("bulk.selectAriaLabel", {
            number: workItemNumber(t, item),
          })}
          className="accent-primary-700"
        />
      )}
    </div>
  );
}

/**
 * The person column's cell. The picker reaches into the gap before the column
 * by its own padding, so its icon stands on the column's edge.
 */
const PERSON_CELL = "col-start-3 pl-6";
const PERSON_PICKER = "-ml-2 max-w-80";

/**
 * Holds the person column at the width of the longest name any row offers, so
 * that it does not move when somebody is chosen. Not seen, focused or read.
 */
export function PersonColumnWidth({ names }: { names: string[] }) {
  const { t } = useTranslation("warehouse");
  return (
    <div
      aria-hidden="true"
      className={cn(PERSON_CELL, "invisible row-start-1 h-0 overflow-hidden")}
    >
      <NativeSelect
        disabled
        aria-label={t("todo.person")}
        rowIcon={<User size={14} />}
        wrapperClassName={PERSON_PICKER}
        className="[field-sizing:fixed]"
      >
        {names.map((name) => (
          <option key={name}>{name}</option>
        ))}
      </NativeSelect>
    </div>
  );
}

/** Who a desktop row is for, or the way out of a draft its reader started. */
function RowPerson({
  item,
  sentence,
  members,
  onAssign,
  onDiscard,
}: {
  item: WorkItem;
  sentence: string;
  /** The people to choose from; none where nobody is chosen on this row. */
  members: Member[] | null;
  onAssign: (item: WorkItem, assigneeId: string | null) => void;
  /** Set on a draft that may be thrown away; the page confirms it. */
  onDiscard?: () => void;
}) {
  const { t } = useTranslation("warehouse");
  if (onDiscard) {
    return (
      <div className={PERSON_CELL}>
        <Button
          variant="ghostDanger"
          size="sm"
          className="-ml-2 px-2"
          leftIcon={<Trash2 size={14} />}
          aria-label={t("todo.discardDraftAria", { task: sentence })}
          onClick={onDiscard}
        >
          {t("todo.discardDraft")}
        </Button>
      </div>
    );
  }
  if (!members) return null;
  const person = workItemPerson(item);
  return (
    <div className={PERSON_CELL}>
      <NativeSelect
        aria-label={t("todo.assignTo", { task: sentence })}
        rowIcon={
          <User
            size={14}
            className={person ? "text-on-primary" : "text-on-muted"}
          />
        }
        wrapperClassName={PERSON_PICKER}
        className={person ? undefined : "text-on-secondary"}
        value={person?.id ?? item.assignee_id ?? ""}
        onChange={(e) => onAssign(item, e.target.value || null)}
      >
        <PersonOptions item={item} members={members} />
      </NativeSelect>
    </div>
  );
}

/**
 * One task: the sentence, when it is due, who it is for, and the one button
 * that moves it on. On a desktop its cells stand in the columns of the list's
 * grid, each in a named one because most of them can be missing.
 */
export function WorkItemRow({
  item,
  byPermission,
  canWrite,
  canAssign,
  selected,
  onToggleSelect,
  onAssign,
  onToggleDone,
  onDelete,
  onDiscard,
  onStartCount,
  onPutAway,
  onReplenish,
  onTake,
  onGiveBack,
  compact,
}: {
  item: WorkItem;
  /** The holders of each grant, so a row offers only people who can do it. */
  byPermission: Record<string, Member[]>;
  canWrite: boolean;
  /** Whether the people to give a task to were loaded. */
  canAssign: boolean;
  /** Present only where this task can be ticked for a shared picking session. */
  selected?: boolean;
  onToggleSelect?: (id: string) => void;
  onAssign: (item: WorkItem, assigneeId: string | null) => void;
  onToggleDone: (item: WorkItem, done: boolean) => void;
  onDelete: (item: WorkItem) => void;
  /** Asks to discard a draft the reader started; the page confirms it. */
  onDiscard?: (item: WorkItem) => void;
  /** Begins a due count, which has no screen of its own to open yet. */
  onStartCount: (item: WorkItem) => void;
  /** Puts away goods waiting in a receiving area, on the page itself. */
  onPutAway: (item: WorkItem) => void;
  /** Fills a pick face from reserve, on the page itself. */
  onReplenish: (item: WorkItem) => void;
  /**
   * On a phone, opens the task after taking it for the reader. Left out on a
   * desktop, where a task is opened without changing who it is for.
   */
  onTake?: (item: WorkItem, open: () => void) => void;
  /**
   * On a phone, offered on an open task the reader holds: opening a task takes it
   * for the reader, and backing out leaves it under their name.
   */
  onGiveBack?: (item: WorkItem) => void;
  /**
   * Draws the task as one row of a phone's list. ``leafPlace`` is the place's
   * own name, ``item.place`` its whole path; ``userId`` is the reader, whose
   * own name the row leaves out.
   */
  compact?: { leafPlace: string | null; userId?: string };
}) {
  const { t } = useTranslation("warehouse");
  const navigate = useNavigate();
  const writes = useModuleWrites();
  const sentence = workItemSentence(t, item);
  const verb = rowVerb(t, item, Boolean(compact));
  const isCustom = item.kind === "custom";
  const done = item.state === "done";
  const startsCount = item.kind === "count" && !item.action_href;
  const putsAway = item.next_action === "put_away";
  const replenishes = item.next_action === "replenish";
  const actionable = !done && Boolean(verb) && canAct(item, canWrite, writes);
  const open = () => {
    if (startsCount) onStartCount(item);
    else if (putsAway) onPutAway(item);
    else if (replenishes) onReplenish(item);
    else navigate(workItemTarget(item));
  };
  const record = actionable ? null : workItemRecord(item);
  const press = () =>
    onTake && !item.assignee_id ? onTake(item, open) : open();
  const marks = {
    item,
    sentence,
    canWrite,
    selected,
    onToggleSelect,
    onToggleDone,
  };
  const discard =
    onDiscard && mayDiscard(item, canWrite) ? () => onDiscard(item) : undefined;

  if (compact) {
    return (
      <WorkItemCompactRow
        item={item}
        leafPlace={compact.leafPlace}
        userId={compact.userId}
        record={record}
        checkboxes={<PhoneCheckboxes {...marks} />}
        due={<DueText item={item} short />}
        badges={
          <>
            <StockCoverBadge cover={item.stock_cover} neutral="outline" />
            <StageBadge item={item} neutral="outline" />
          </>
        }
        action={actionable ? { label: verb, onPress: press } : null}
        onGiveBack={onGiveBack && (() => onGiveBack(item))}
        onDiscard={discard}
        onDelete={isCustom && canWrite ? () => onDelete(item) : undefined}
      />
    );
  }

  return (
    <li
      className="col-span-full grid grid-cols-subgrid items-center py-2.5"
      data-testid="work-item"
    >
      <RowMark {...marks} />
      <div className="col-start-2 min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <TaskSentence sentence={sentence} record={record} done={done} />
          <StockCoverBadge cover={item.stock_cover} neutral="secondary" />
          <StageBadge item={item} neutral="secondary" />
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-on-secondary">
          <DueText item={item} />
          {item.number && !isCustom && (
            <span className="break-all">{workItemNumber(t, item)}</span>
          )}
          {item.place && (
            <span className="inline-flex min-w-0 items-center gap-1">
              <MapPin size={13} className="shrink-0 text-on-muted" />
              <span className="break-words">{item.place}</span>
            </span>
          )}
          {!canWrite && item.assignee_name && (
            <span className="inline-flex min-w-0 items-center gap-1">
              <User size={13} className="shrink-0 text-on-muted" />
              <span className="truncate">{item.assignee_name}</span>
            </span>
          )}
        </div>
      </div>
      <RowPerson
        item={item}
        sentence={sentence}
        members={
          canChooseAssignee(item, canWrite, canAssign, done)
            ? assignableMembers(item, byPermission)
            : null
        }
        onAssign={onAssign}
        onDiscard={discard}
      />
      {actionable && (
        <div className="col-start-4 pl-3">
          <Button
            variant="outline"
            size="sm"
            className="w-full text-on"
            onClick={press}
          >
            {verb}
          </Button>
        </div>
      )}
      {isCustom && canWrite && (
        <div className="col-start-4 justify-self-end pl-3">
          <Button
            variant="ghost"
            size="sm"
            className="w-control-sm px-0 md:w-8"
            aria-label={t("todo.deleteTask", { task: sentence })}
            onClick={() => onDelete(item)}
          >
            <Trash2 size={14} />
          </Button>
        </div>
      )}
    </li>
  );
}

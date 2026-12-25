import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { MapPin, Trash2, User } from "lucide-react";
import { useCanWrite } from "@/hooks/useCanWrite";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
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

/** What this account may write in the modules a task can open. */
export function useModuleWrites(): ModuleWrites {
  return {
    purchaseOrders: useCanWrite("purchase_orders"),
    maker: useCanWrite("maker"),
    stockTakes: useCanWrite("stock_takes"),
  };
}

/** The grants a task's own button can need, keyed as the picker answers.
 *
 * A document's action and a putaway write to documents; a count, a production
 * run and a replenishment open another module's screen and need that module's
 * write. Reviewing an approval is open to whoever the queue named, which the
 * picker cannot enumerate, so its holders are the approve grant's. */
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

/** Whether the account may press the task's button. A document's action
 * and a putaway write to documents; every other task opens a screen whose
 * work is a write in its own module, so the button is offered to an account
 * that holds that grant — a reader is not sent to a screen that shows it
 * nothing it may do. Reviewing an approval is open to whoever the queue
 * named. */
export function canAct(
  item: WorkItem,
  canWrite: boolean,
  writes: ModuleWrites,
): boolean {
  if (!item.next_action && !item.action_href) return false;
  // Putting away posts a move, which is a write to documents.
  if (item.source_kind === "putaway") return canWrite;
  // Filling a pick face from reserve is a transfer too, and the proposal
  // and the move are the orders module's routes.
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

/** Whether the stock a backorder waits for is on the shelves, as the server read it. */
function StockCoverBadge({ cover }: { cover: WorkItem["stock_cover"] }) {
  const { t } = useTranslation("warehouse");
  switch (cover) {
    case "full":
      return <Badge variant="success">{t("todo.stockCover.full")}</Badge>;
    case "partial":
      return <Badge variant="warning">{t("todo.stockCover.partial")}</Badge>;
    case "none":
      return <Badge variant="outline">{t("todo.stockCover.none")}</Badge>;
    default:
      return null;
  }
}

/** Whether the desktop's person picker belongs on this row. */
function canChooseAssignee(
  item: WorkItem,
  canWrite: boolean,
  canAssign: boolean,
  done: boolean,
  onTake: unknown,
): boolean {
  return canWrite && canAssign && !done && item.kind !== "draft" && !onTake;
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
    "font-medium break-words",
    done && "line-through",
    record
      ? "inline-flex min-h-11 items-center text-on-primary hover:underline md:min-h-0"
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

/** Whether the account may throw this task's draft away from the list. A
 * draft that already carries the register's number is not discarded: it is
 * cancelled on its own page so the number stays on record. */
function mayDiscard(item: WorkItem, canWrite: boolean): boolean {
  return (
    canWrite &&
    item.kind === "draft" &&
    !isNumberedDocument({ number: item.number })
  );
}

function StageBadge({ item }: { item: WorkItem }) {
  const { t } = useTranslation("warehouse");
  if (item.state !== "in_progress") return null;
  return (
    <Badge variant="outline">
      {item.stage_holder_name
        ? t("todo.stageWithHolder", {
            stage: t("todo.stage.in_progress"),
            name: item.stage_holder_name,
          })
        : t("todo.stage.in_progress")}
    </Badge>
  );
}

/** The way out of a draft the reader started: asks the page to confirm it. */
function DraftDiscard({
  item,
  sentence,
  canWrite,
  onDiscard,
}: {
  item: WorkItem;
  sentence: string;
  canWrite: boolean;
  onDiscard?: (item: WorkItem) => void;
}) {
  const { t } = useTranslation("warehouse");
  if (!mayDiscard(item, canWrite) || !onDiscard) return null;
  return (
    <>
      <span
        aria-hidden="true"
        className="hidden h-5 w-px shrink-0 bg-border sm:block"
      />
      <Button
        variant="ghostDanger"
        className="max-sm:w-full"
        leftIcon={<Trash2 size={16} />}
        aria-label={t("todo.discardDraftAria", { task: sentence })}
        onClick={() => onDiscard(item)}
      >
        {t("todo.discardDraft")}
      </Button>
    </>
  );
}

/** The step's words on the row's button. */
function rowVerb(t: TranslateFn, item: WorkItem, compact: boolean) {
  // A phone's row has room for the step alone: "Receive", not what it is of.
  return compact &&
    item.next_action === "receive_delivery" &&
    !item.action_label
    ? t("todo.receive")
    : actionLabel(t, item);
}

/** The boxes that stand before a task: done, for one's own, and the pick tick. */
function RowCheckboxes({
  item,
  sentence,
  canWrite,
  selected,
  onToggleSelect,
  onToggleDone,
}: {
  item: WorkItem;
  sentence: string;
  canWrite: boolean;
  selected?: boolean;
  onToggleSelect?: (id: string) => void;
  onToggleDone: (item: WorkItem, done: boolean) => void;
}) {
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
        <label className="-m-3 flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center sm:m-0 sm:h-auto sm:w-auto">
          <input
            type="checkbox"
            checked={!!selected}
            onChange={() => onToggleSelect(item.source_id)}
            aria-label={t("bulk.selectAriaLabel", {
              number: workItemNumber(t, item),
            })}
            className="h-4 w-4 shrink-0 cursor-pointer rounded border-border text-primary-600 focus:ring-primary-500"
          />
        </label>
      )}
    </>
  );
}

/**
 * One task: the sentence, when it is due, who it is for, and the one button
 * that moves it on. Everything on it is read from the server's task; the row
 * keeps no state of its own.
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
   * desktop, where a task is opened without changing who it is for. Where it
   * is set, the row shows who holds the task and leaves the choosing of a
   * person to the desktop: a tap is the whole gesture.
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
  const checkboxes = (
    <RowCheckboxes
      item={item}
      sentence={sentence}
      canWrite={canWrite}
      selected={selected}
      onToggleSelect={onToggleSelect}
      onToggleDone={onToggleDone}
    />
  );

  if (compact) {
    return (
      <WorkItemCompactRow
        item={item}
        leafPlace={compact.leafPlace}
        userId={compact.userId}
        record={record}
        checkboxes={checkboxes}
        due={<DueText item={item} short />}
        badges={
          <>
            <StockCoverBadge cover={item.stock_cover} />
            <StageBadge item={item} />
          </>
        }
        action={actionable ? { label: verb, onPress: press } : null}
        onGiveBack={onGiveBack && (() => onGiveBack(item))}
        onDiscard={
          onDiscard && mayDiscard(item, canWrite)
            ? () => onDiscard(item)
            : undefined
        }
        onDelete={isCustom && canWrite ? () => onDelete(item) : undefined}
      />
    );
  }

  return (
    <Card className="p-3 sm:p-4" data-testid="work-item">
      <div className="flex flex-wrap items-center gap-3">
        {checkboxes}
        {/* The basis keeps the sentence readable: a wide list of people moves
            to the next line rather than squeeze it. */}
        <div className="flex-1 min-w-0 basis-56">
          <div className="flex items-center gap-2 flex-wrap">
            <TaskSentence sentence={sentence} record={record} done={done} />
            <StockCoverBadge cover={item.stock_cover} />
            <StageBadge item={item} />
          </div>
          <div className="flex items-center gap-x-3 gap-y-0.5 text-xs text-on-secondary mt-0.5 flex-wrap">
            <DueText item={item} />
            {item.number && !isCustom && (
              <span className="break-all">{workItemNumber(t, item)}</span>
            )}
            {item.place && (
              <span className="inline-flex items-center gap-1 min-w-0">
                <MapPin size={13} className="text-on-muted shrink-0" />
                <span className="break-words">{item.place}</span>
              </span>
            )}
            {(!canWrite || onTake) && item.assignee_name && (
              <span className="inline-flex items-center gap-1 min-w-0">
                <User size={13} className="text-on-muted shrink-0" />
                <span className="truncate">{item.assignee_name}</span>
              </span>
            )}
          </div>
        </div>
        {canChooseAssignee(item, canWrite, canAssign, done, onTake) && (
          <label className="flex w-full items-center gap-2 text-xs text-on-secondary sm:w-auto sm:shrink-0">
            {t("todo.person")}
            <NativeSelect
              aria-label={t("todo.assignTo", { task: sentence })}
              // As wide as the longest name it offers, so the holder reads whole.
              wrapperClassName="min-w-0 flex-1 sm:min-w-44 sm:max-w-96"
              value={item.assignee_id ?? ""}
              onChange={(e) => onAssign(item, e.target.value || null)}
            >
              <option value="">{t("todo.unassigned")}</option>
              {assignableMembers(item, byPermission).map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name}
                </option>
              ))}
            </NativeSelect>
          </label>
        )}
        {onGiveBack && (
          <Button
            variant="secondary"
            className="max-sm:w-full"
            aria-label={t("todo.giveBackTask", { task: sentence })}
            onClick={() => onGiveBack(item)}
          >
            {t("todo.giveBack")}
          </Button>
        )}
        {actionable && (
          <Button className="max-sm:w-full" onClick={press}>
            {verb}
          </Button>
        )}
        <DraftDiscard
          item={item}
          sentence={sentence}
          canWrite={canWrite}
          onDiscard={onDiscard}
        />
        {isCustom && canWrite && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("todo.deleteTask", { task: sentence })}
            onClick={() => onDelete(item)}
          >
            <Trash2 size={16} />
          </Button>
        )}
      </div>
    </Card>
  );
}

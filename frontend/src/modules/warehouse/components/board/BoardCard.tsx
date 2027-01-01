import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { MapPin, Trash2 } from "lucide-react";
import { Badge, type BadgeProps } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { NativeSelect } from "@/components/ui/NativeSelect";
import type { TranslateFn } from "@/types/i18n";
import type { WorkItem } from "@/modules/warehouse/types";
import {
  assignableMembers,
  canAct,
  PersonOptions,
  useModuleWrites,
  workItemPerson,
  type Member,
} from "@/modules/warehouse/components/todo/WorkItemRow";
import {
  actionLabel,
  workItemNumber,
  workItemSentence,
  workItemTarget,
} from "@/modules/warehouse/components/todo/workItemText";
import { cn } from "@/lib/utils";
import { formatDate, formatTime, todayIso } from "@/utils/formatters";
import { progressPercent } from "./boardColumns";

/**
 * Literal keys for the unused-key check. A kind a module added has no word here
 * and reads as a plain task.
 */
function kindLabel(t: TranslateFn, item: WorkItem): string {
  switch (item.kind) {
    case "receive":
    case "expected_delivery":
      return t("warehouse:board.kind.receive");
    case "ship":
      return item.document_type === "INT"
        ? t("warehouse:board.kind.transfer")
        : t("warehouse:board.kind.ship");
    case "produce":
      return t("warehouse:board.kind.produce");
    case "approve":
      return t("warehouse:board.kind.approve");
    case "backorder":
      return t("warehouse:board.kind.backorder");
    case "draft":
      return t("warehouse:board.kind.draft");
    case "count":
      return t("warehouse:board.kind.count");
    case "replenish":
      return t("warehouse:board.kind.replenish");
    case "custom":
      return t("warehouse:board.kind.custom");
    default:
      return t("warehouse:board.kind.other");
  }
}

function kindVariant(item: WorkItem): BadgeProps["variant"] {
  switch (item.kind) {
    case "receive":
    case "expected_delivery":
      return "info";
    case "ship":
      return "warning";
    case "count":
      return "success";
    case "produce":
      return "secondary";
    default:
      return "outline";
  }
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join("");
}

function WhenText({ item }: { item: WorkItem }) {
  const { t } = useTranslation("warehouse");
  if (item.state === "done") {
    return item.done_at ? <span>{formatTime(item.done_at)}</span> : null;
  }
  if (!item.due_date) return null;
  if (item.overdue) {
    return (
      <span className="font-medium text-on-warning">
        {t("todo.overdue", { date: formatDate(item.due_date) })}
      </span>
    );
  }
  return (
    <span>
      {item.due_date.slice(0, 10) === todayIso()
        ? t("todo.today")
        : formatDate(item.due_date)}
    </span>
  );
}

function Progress({ item }: { item: WorkItem }) {
  const { t } = useTranslation("warehouse");
  const percent = progressPercent(item);
  if (percent === null) return null;
  const label = t("board.card.progress", {
    done: item.lines_done,
    total: Number(item.count),
  });
  return (
    <div className="space-y-1">
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-label={label}
        className="h-1.5 overflow-hidden rounded-full bg-surface-raised"
      >
        <div
          className="h-full rounded-full bg-primary-600"
          style={{ width: `${percent}%` }}
        />
      </div>
      <span className="text-xs text-on-secondary">{label}</span>
    </div>
  );
}

/** Who has the card and its number. With a picker, the picker says "Unassigned". */
function Whose({ item, picker }: { item: WorkItem; picker: boolean }) {
  const { t } = useTranslation("warehouse");
  const person = workItemPerson(item);
  const number =
    item.number && item.kind !== "custom" ? workItemNumber(t, item) : null;
  if (!person && picker && !number) return null;
  return (
    // Wraps, so a long name sends the number to the next line in one piece.
    <div className="flex flex-wrap items-center gap-2 text-xs text-on-secondary">
      {person ? (
        <span className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary-50 text-[10px] font-medium text-on"
          >
            {initials(person.name)}
          </span>
          <span className="min-w-0 break-words">{person.name}</span>
        </span>
      ) : (
        !picker && <span>{t("board.people.none")}</span>
      )}
      {number && (
        <span className="ml-auto break-all text-on-muted">{number}</span>
      )}
    </div>
  );
}

function Where({ item }: { item: WorkItem }) {
  const { t } = useTranslation("warehouse");
  // Named here only when the card is somebody else's than the one working on it.
  const person = workItemPerson(item);
  const holder =
    person && person.id === item.stage_holder_id
      ? null
      : item.stage_holder_name;
  if (!item.place && !holder) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-on-secondary">
      {item.place && (
        <span className="inline-flex min-w-0 items-center gap-1">
          <MapPin size={13} className="shrink-0 text-on-muted" />
          <span className="break-words">{item.place}</span>
        </span>
      )}
      {holder && (
        <span>
          {t("todo.stageWithHolder", {
            stage: t("todo.stage.in_progress"),
            name: holder,
          })}
        </span>
      )}
    </div>
  );
}

function Controls({
  item,
  sentence,
  byPermission,
  assignable,
  removable,
  startLabel,
  onAssign,
  onDelete,
  onStartCount,
}: {
  item: WorkItem;
  sentence: string;
  byPermission: Record<string, Member[]>;
  assignable: boolean;
  removable: boolean;
  /** The label of the button that begins a due count; none for other cards. */
  startLabel: string | null;
  onAssign: (item: WorkItem, assigneeId: string | null) => void;
  onDelete: (item: WorkItem) => void;
  onStartCount: (item: WorkItem) => void;
}) {
  const { t } = useTranslation("warehouse");
  if (!assignable && !startLabel && !removable) return null;
  return (
    <div className="flex items-end gap-2">
      {assignable && (
        <NativeSelect
          label={t("todo.person")}
          aria-label={t("todo.assignTo", { task: sentence })}
          wrapperClassName="flex-1 min-w-0"
          value={workItemPerson(item)?.id ?? item.assignee_id ?? ""}
          onChange={(e) => onAssign(item, e.target.value || null)}
        >
          <PersonOptions
            item={item}
            members={assignableMembers(item, byPermission)}
          />
        </NativeSelect>
      )}
      {startLabel && (
        <Button size="sm" onClick={() => onStartCount(item)}>
          {startLabel}
        </Button>
      )}
      {removable && (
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
  );
}

/**
 * One card of the work board: a view of a work item that keeps nothing of its
 * own. It can change only who has the item (by the select, or by being dragged
 * onto a person) and, on a card added by hand, its tick and its removal.
 */
export function BoardCard({
  item,
  byPermission,
  canWrite,
  canAssign,
  dragging,
  onDragStart,
  onDragEnd,
  onAssign,
  onToggleDone,
  onDelete,
  onStartCount,
}: {
  item: WorkItem;
  /** The holders of each grant, so the card offers only people who can do it. */
  byPermission: Record<string, Member[]>;
  canWrite: boolean;
  /** Whether the people to give a card to were loaded. */
  canAssign: boolean;
  dragging: boolean;
  onDragStart: (item: WorkItem) => void;
  onDragEnd: () => void;
  onAssign: (item: WorkItem, assigneeId: string | null) => void;
  onToggleDone: (item: WorkItem, done: boolean) => void;
  onDelete: (item: WorkItem) => void;
  onStartCount: (item: WorkItem) => void;
}) {
  const { t } = useTranslation("warehouse");
  const writes = useModuleWrites();
  const sentence = workItemSentence(t, item);
  const verb = actionLabel(t, item);
  const done = item.state === "done";
  const isCustom = item.kind === "custom";
  const assignable = canWrite && canAssign && !done && item.kind !== "draft";
  const startsCount = item.kind === "count" && !item.action_href;
  const showAction = !done && !!verb && canAct(item, canWrite, writes);
  const opensRecord = showAction && !startsCount;

  return (
    <article
      draggable={assignable}
      onDragStart={(event) => {
        event.dataTransfer.setData("text/plain", item.key);
        event.dataTransfer.effectAllowed = "move";
        onDragStart(item);
      }}
      onDragEnd={onDragEnd}
      className={cn(
        "flex flex-col gap-2 rounded-xl border bg-surface-card p-3",
        item.overdue && !done ? "border-amber-400" : "border-border",
        assignable && "cursor-grab",
        dragging && "opacity-50",
      )}
    >
      <div className="flex items-center gap-2">
        <Badge variant={kindVariant(item)}>{kindLabel(t, item)}</Badge>
        <span className="flex-1" />
        <span className="text-xs text-on-secondary">
          <WhenText item={item} />
        </span>
      </div>
      <div className="flex items-start gap-2">
        {isCustom && canWrite && (
          <Checkbox
            checked={done}
            onChange={(e) => onToggleDone(item, e.target.checked)}
            aria-label={t("todo.markDone", { task: sentence })}
          />
        )}
        {opensRecord ? (
          <Link
            to={workItemTarget(item)}
            className="text-sm font-semibold break-words text-on hover:underline"
          >
            {sentence}
          </Link>
        ) : (
          <span
            className={cn(
              "text-sm font-semibold break-words",
              done ? "line-through text-on-secondary" : "text-on",
            )}
          >
            {sentence}
          </span>
        )}
      </div>
      <Where item={item} />
      <Progress item={item} />
      <Whose item={item} picker={assignable} />
      <Controls
        item={item}
        sentence={sentence}
        byPermission={byPermission}
        assignable={assignable}
        removable={isCustom && canWrite}
        startLabel={startsCount && showAction ? verb : null}
        onAssign={onAssign}
        onDelete={onDelete}
        onStartCount={onStartCount}
      />
    </article>
  );
}

import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ChevronDown, RotateCcw, Trash2 } from "lucide-react";
import { ActionMenu, type ActionMenuAction } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/Button";
import type { WorkItem } from "@/modules/warehouse/types";
import { cn } from "@/lib/utils";
import {
  workItemHeadline,
  workItemLineCount,
  workItemNumber,
} from "./workItemText";

interface WorkItemCompactRowProps {
  /** The task with its place named by the whole path. */
  item: WorkItem;
  leafPlace: string | null;
  userId?: string;
  /** The task's record, for a row that offers no button. */
  record: string | null;
  checkboxes: ReactNode;
  due: ReactNode;
  badges: ReactNode;
  action: { label: string | null; onPress: () => void } | null;
  onGiveBack?: () => void;
  onDiscard?: () => void;
  onDelete?: () => void;
}

/** What goes behind the row's dots: everything but the step itself. */
function useRowMenu({
  onGiveBack,
  onDiscard,
  onDelete,
}: Pick<
  WorkItemCompactRowProps,
  "onGiveBack" | "onDiscard" | "onDelete"
>): ActionMenuAction[] {
  const { t } = useTranslation(["warehouse", "common"]);
  const actions: ActionMenuAction[] = [];
  if (onGiveBack)
    actions.push({
      id: "give-back",
      label: t("todo.giveBack"),
      icon: <RotateCcw size={16} aria-hidden="true" />,
      onSelect: onGiveBack,
    });
  if (onDiscard)
    actions.push({
      id: "discard",
      label: t("todo.discardDraft"),
      icon: <Trash2 size={16} aria-hidden="true" />,
      destructive: true,
      onSelect: onDiscard,
    });
  if (onDelete)
    actions.push({
      id: "delete",
      label: t("common:actions.delete"),
      icon: <Trash2 size={16} aria-hidden="true" />,
      destructive: true,
      onSelect: onDelete,
    });
  return actions;
}

/** The line under the title: the date, then what tells this task apart. */
function RowFacts({
  item,
  title,
  place,
  userId,
  due,
  badges,
}: Pick<WorkItemCompactRowProps, "item" | "userId" | "due" | "badges"> & {
  title: string;
  place: ReactNode;
}) {
  const { t } = useTranslation("warehouse");
  const lines = workItemLineCount(item);
  const number =
    item.kind !== "custom" && item.number && !title.includes(item.number)
      ? workItemNumber(t, item)
      : null;
  const holder = item.assignee_id !== userId ? item.assignee_name : null;
  const facts = [
    item.due_date ? due : null,
    number && <span className="break-all">{number}</span>,
    place,
    lines > 0 && t("todo.lines", { count: lines }),
    holder,
  ].filter(Boolean);
  return (
    <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-normal text-on-secondary">
      {facts.map((fact, index) => (
        <span key={index} className="min-w-0 break-words">
          {index > 0 && <span aria-hidden="true">· </span>}
          {fact}
        </span>
      ))}
      {badges}
    </span>
  );
}

/**
 * One task as a row of a phone's list: what it is, the facts under it, and one
 * button that says the step. A place known by its short name opens to its whole
 * path on a tap of the row's words.
 */
export function WorkItemCompactRow(props: WorkItemCompactRowProps) {
  const { t } = useTranslation("warehouse");
  const { item, leafPlace, record, checkboxes, action } = props;
  const [showsPath, setShowsPath] = useState(false);
  const title = workItemHeadline(t, item);
  const menu = useRowMenu(props);
  // A sentence that already names the place in full needs it nowhere else.
  const place = item.place && !title.includes(item.place) ? item.place : null;
  const shortened = Boolean(place && leafPlace && leafPlace !== place);
  // A row that is a link cannot hold a button, so it says the whole path at
  // once.
  const expands = shortened && !record;
  const placeText = expands ? (
    <>
      {showsPath ? place : leafPlace}
      <ChevronDown
        size={12}
        aria-hidden="true"
        className={cn("ml-0.5 inline", showsPath && "rotate-180")}
      />
    </>
  ) : (
    place
  );
  const words = (
    <>
      <span
        className={cn(
          "block break-words text-sm font-semibold",
          record ? "text-on-primary" : "text-on",
          item.state === "done" && "text-on-secondary line-through",
        )}
      >
        {title}
      </span>
      <RowFacts {...props} title={title} place={placeText} />
    </>
  );
  return (
    <li
      className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2.5"
      data-testid="work-item"
    >
      {checkboxes}
      <div className="min-w-0 flex-1 basis-36">
        {record ? (
          // With no button the words are the way to the record, all of them.
          <Link
            to={record}
            className="block min-h-touch focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
          >
            {words}
          </Link>
        ) : expands ? (
          <Button
            variant="ghost"
            size="row"
            aria-expanded={showsPath}
            onClick={() => setShowsPath((shown) => !shown)}
            className="block min-h-touch p-0 font-normal"
          >
            {words}
          </Button>
        ) : (
          words
        )}
      </div>
      {(menu.length > 0 || action) && (
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {menu.length > 0 && (
            <ActionMenu
              actions={menu}
              label={t("todo.rowMenu", { task: title })}
              triggerClassName="h-touch w-touch"
            />
          )}
          {action && (
            <Button
              variant="outline"
              size="contentSm"
              className="min-h-control max-w-36 whitespace-normal py-1.5"
              onClick={action.onPress}
            >
              {action.label}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  Boxes,
  Camera,
  CheckCheck,
  ChevronRight,
  ClipboardCheck,
  Inbox,
  PackageCheck,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { FilterChip } from "@/components/ui/ListControlBar";
import { PageActions, type PageAction } from "@/module-sdk";
import { InlineQueryError, QueryError } from "@/components/ui/QueryResult";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import LoadingSpinner from "@/components/LoadingSpinner";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useHasPermission } from "@/hooks/useHasPermission";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useStoragesTree } from "@/hooks/queries/useStoragesTree";
import { isForbiddenError } from "@/lib/errors";
import { useModules } from "@/contexts/ModulesContext";
import { useAuthStore } from "@/store/authStore";
import { ApprovalsQueueBadge } from "@/modules/warehouse/components/ApprovalsQueueBadge";
import { useAwaitingApprovalDocuments } from "@/modules/warehouse/hooks/useAwaitingApprovalDocuments";
import { StartActions } from "@/modules/warehouse/components/start/StartActions";
import { TodayActivity } from "@/modules/warehouse/components/start/TodayActivity";
import { WarehouseSelect } from "@/modules/warehouse/components/start/WarehouseSelect";
import { AddTaskForm } from "@/modules/warehouse/components/todo/AddTaskForm";
import { PutawaySheet } from "@/modules/warehouse/components/todo/PutawaySheet";
import { ReplenishSheet } from "@/modules/warehouse/components/todo/ReplenishSheet";
import { QuarantineBlock } from "@/modules/warehouse/components/todo/QuarantineBlock";
import {
  assignableMembers,
  canAct,
  type Member,
  PersonColumnWidth,
  useModuleWrites,
  WorkItemRow,
} from "@/modules/warehouse/components/todo/WorkItemRow";
import { allWithoutCarrier } from "@/modules/warehouse/components/shipping/shipmentDraft";
import { ListPickingSheet } from "@/modules/warehouse/components/picking/ListPickingSheet";
import { useDeleteDocument } from "@/modules/warehouse/hooks/useDocuments";
import {
  MAX_TASKS,
  useDocumentsTodo,
} from "@/modules/warehouse/hooks/useDocumentsTodo";
import {
  useAssignableMembers,
  useAssignWorkItem,
  useDeleteCustomWorkItem,
  useOpenReplenishmentLink,
  useSetCustomWorkItemDone,
  useStartCount,
} from "@/modules/warehouse/hooks/useWorkItems";
import { useTaskPlaces } from "@/modules/warehouse/hooks/useDocumentPlaces";
import { cn } from "@/lib/utils";
import type { TranslateFn } from "@/types/i18n";
import type { WorkItem } from "@/modules/warehouse/types";
import { isPickable } from "@/modules/warehouse/utils/pickable";

/** Tasks read at once; "Show more" asks for another page of them. */
const PAGE_SIZE = 100;

type Filter = "all" | "mine" | "overdue";

/** What an empty filter says; literal keys so the unused-key check sees them. */
function emptyFilterText(t: TranslateFn, filter: Filter): string {
  switch (filter) {
    case "mine":
      return t("todo.filter.empty.mine");
    case "overdue":
      return t("todo.filter.empty.overdue");
    default:
      return t("todo.filter.empty.all");
  }
}

function isPickableTask(item: WorkItem): boolean {
  return (
    item.source_kind === "document" &&
    item.kind !== "approve" &&
    item.next_action !== "request_approval" &&
    isPickable({
      type: item.document_type,
      status: item.document_status,
      next_action: item.next_action,
    })
  );
}

/** Whether every task the picking sheet opened over is an internal issue. */
function pickedWithoutCarrier(rows: WorkItem[], ids: string[]): boolean {
  return allWithoutCarrier(
    rows
      .filter((row) => ids.includes(row.source_id))
      .map((row) => row.document_type ?? ""),
  );
}

/**
 * The start screen's heading: a greeting on a phone, the question on a desktop.
 * An account with no tile to press is asked nothing and is told what the
 * screen holds instead.
 */
function startHeading(
  t: TranslateFn,
  phone: boolean,
  firstName: string | undefined,
  offersActions: boolean,
): { title: string; subtitle: string } {
  const question = offersActions
    ? { title: t("start.title"), subtitle: t("start.subtitle") }
    : {
        title: t("start.readOnly.title"),
        subtitle: t("start.readOnly.subtitle"),
      };
  if (!phone || !firstName) return question;
  return { ...question, title: t("start.phone.greeting", { name: firstName }) };
}

interface Picking {
  /** The ticked dispatches, in the order the session picks them. */
  ids: string[];
  onPick: (ids: string[]) => void;
  onClear: () => void;
}

/** What to do with the dispatches ticked in the list; nothing while none is. */
function PickSelectionBar({
  ids,
  onPick,
  onClear,
  className,
}: Picking & { className?: string }) {
  const { t } = useTranslation("warehouse");
  if (ids.length === 0) return null;
  return (
    <div
      className={cn(
        "sticky bottom-[calc(var(--mobile-nav-height)+env(safe-area-inset-bottom,0px)+0.5rem)] z-[var(--z-sticky)] flex flex-wrap items-center justify-between gap-2 md:bottom-2 rounded-lg border border-primary-200 bg-primary-50/95 px-3 py-2 backdrop-blur dark:border-primary-800 dark:bg-primary-950/80",
        className,
      )}
    >
      <span className="text-sm font-medium text-primary-900 dark:text-primary-100">
        {t("bulk.selectedCount", { count: ids.length })}
      </span>
      <div className="flex items-center gap-1">
        <Button
          size="sm"
          leftIcon={<PackageCheck size={14} />}
          onClick={() => onPick(ids)}
        >
          {t("bulk.pickSelected", { count: ids.length })}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={onClear}
          aria-label={t("bulk.clear")}
        >
          <X size={16} />
        </Button>
      </div>
    </div>
  );
}

/** Whether there is an action tile to press: the same two keys the tiles ask. */
function useOffersStartActions(canWrite: boolean): boolean {
  const canCount = useCanWrite("stock_takes");
  return canWrite || canCount;
}

/** What a phone calls the list it is showing: the desktop's name, unless narrowed. */
function phoneTasksTitle(t: TranslateFn, filter: Filter): string {
  switch (filter) {
    case "mine":
      return t("start.phone.tasksTitle");
    case "overdue":
      return t("todo.filter.overdue");
    default:
      return t("todo.title");
  }
}

/** The filter the list is showing; a phone opens on the whole floor's work. */
function shownFilter(choice: Filter | null): Filter {
  return choice ?? "all";
}

/** The way to hand a task back, for one the reader holds on a phone: theirs,
 * open, and not a draft they started. */
function giveBackOf(
  task: WorkItem,
  userId: string | undefined,
  take: unknown,
  release: (row: WorkItem) => void,
): ((row: WorkItem) => void) | undefined {
  const held =
    task.kind !== "draft" &&
    task.state !== "done" &&
    task.assignee_id === userId;
  return take && held ? release : undefined;
}

/** Every choice a row's picker offers, once each; none where nobody is chosen. */
function offeredNames(
  t: TranslateFn,
  canChoose: { canWrite: boolean; membersFailed: boolean },
  tasks: WorkItem[],
  byPermission: Record<string, Member[]>,
): string[] {
  if (!canChoose.canWrite || canChoose.membersFailed) return [];
  const names = tasks.flatMap((task) =>
    assignableMembers(task, byPermission).map((member) => member.name),
  );
  return [...new Set([t("todo.unassigned"), ...names])];
}

/** The tasks themselves, or what a filter that finds none says. A desktop's
 * rows and the bar under them share one grid area, so that the bar stays in
 * reach at the window's edge while the list scrolls past it. */
function TaskRows({
  filter,
  phone,
  rows,
  names,
  picking,
}: {
  filter: Filter;
  phone: boolean;
  rows: ReactNode[];
  /** The names the person column has room for; none without a picker. */
  names: string[];
  /** The bar under a desktop's rows; a phone has its own over the menu. */
  picking: Picking;
}) {
  const { t } = useTranslation("warehouse");
  if (rows.length === 0) {
    return (
      <p className="px-4 py-3 text-sm text-on-secondary">
        {emptyFilterText(t, filter)}
      </p>
    );
  }
  if (phone) return <ul className="divide-y divide-border">{rows}</ul>;
  return (
    <div
      className={cn(
        "grid grid-cols-subgrid",
        // The second row is the bar's own height and the gap under it.
        picking.ids.length > 0 && "grid-rows-[auto_3.875rem]",
      )}
    >
      {names.length > 0 && <PersonColumnWidth names={names} />}
      <ul className="col-span-full row-start-1 grid grid-cols-subgrid divide-y divide-border px-4">
        {rows}
      </ul>
      <PickSelectionBar
        {...picking}
        className="col-span-full row-span-2 row-start-1 mx-3 mb-3 self-end"
      />
    </div>
  );
}

/** What the list has not loaded yet, and the button that asks for more. */
function MoreTasks({
  shown,
  total,
  limit,
  onMore,
}: {
  shown: number;
  total: number;
  limit: number;
  onMore: (limit: number) => void;
}) {
  const { t } = useTranslation("warehouse");
  if (total <= shown) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
      <span className="text-sm text-on-secondary">
        {t("todo.showing", { shown, total })}
      </span>
      {limit < MAX_TASKS && (
        <Button
          variant="outline"
          onClick={() => onMore(Math.min(limit + PAGE_SIZE, MAX_TASKS))}
        >
          {t("todo.showMore")}
        </Button>
      )}
    </div>
  );
}

/** Whether the day holds nothing at all: no task, and no hold to decide. */
function nothingWaiting(
  filter: Filter,
  total: number,
  holds: number | undefined,
): boolean {
  if (filter !== "all") return false;
  return total + (holds ?? 0) === 0;
}

/** Opens the sheet a reorder alert's link names, widening the list to the
 * most the server lists when the task is not among the loaded ones. */
function useReplenishmentSheet(
  tasks: WorkItem[],
  total: number,
  setLimit: (limit: number) => void,
  open: (task: WorkItem) => void,
) {
  const loadAll = useCallback(() => setLimit(MAX_TASKS), [setLimit]);
  const canWrite = useCanWrite("warehouse");
  const writes = useModuleWrites();
  // An address is not a button the list offered, so it asks the same question
  // the button does: an account that may not post the move gets no sheet.
  const openAllowed = useCallback(
    (task: WorkItem) => {
      if (canAct(task, canWrite, writes)) open(task);
    },
    [canWrite, writes, open],
  );
  useOpenReplenishmentLink(tasks, total, openAllowed, loadAll);
}

/** The task card's heading on a desktop: it names the queue, counts it and lets
 * it be narrowed. */
function TaskListHeader({
  filter,
  onFilterChange,
  shown,
  total,
}: {
  filter: Filter;
  onFilterChange: (filter: Filter) => void;
  shown: number;
  total: number;
}) {
  const { t } = useTranslation("warehouse");
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
      <h2 className="text-sm md:text-base font-semibold text-on">
        {t("todo.title")}
      </h2>
      <span className="text-sm text-on-secondary">
        {t("start.todo.count", { shown, total })}
      </span>
      <span className="flex-1" />
      <Tabs
        defaultValue="all"
        value={filter}
        onValueChange={(value) => onFilterChange(value as Filter)}
        panels={false}
      >
        <TabsList aria-label={t("todo.filter.label")}>
          <TabsTrigger value="all" size="sm">
            {t("todo.filter.all")}
          </TabsTrigger>
          <TabsTrigger value="mine" size="sm">
            {t("todo.filter.mine")}
          </TabsTrigger>
          <TabsTrigger value="overdue" size="sm">
            {t("todo.filter.overdue")}
          </TabsTrigger>
        </TabsList>
      </Tabs>
    </div>
  );
}

/** Over a phone's list: the filters, the list it is showing and in what order,
 * and the warehouse it is narrowed to. */
function PhoneListHead({
  approvals,
  filter,
  onFilterChange,
  filtered,
  warehouse,
}: {
  /** Whether the approvals queue is offered to this account. */
  approvals: boolean;
  filter: Filter;
  onFilterChange: (filter: Filter) => void;
  /** Whether there is a list to narrow; an empty day offers the warehouse only. */
  filtered: boolean;
  warehouse: ReactNode;
}) {
  const { t } = useTranslation("warehouse");
  const chips: [Filter, string][] = [
    ["all", t("todo.filter.all")],
    ["mine", t("todo.filter.mine")],
    ["overdue", t("todo.filter.overdue")],
  ];
  const head = (filtered || warehouse) && (
    <div>
      {filtered && (
        <div
          role="group"
          aria-label={t("todo.filter.label")}
          className="flex flex-wrap gap-2"
        >
          {chips.map(([key, label]) => (
            <FilterChip
              key={key}
              filter={{
                key,
                label,
                active: filter === key,
                onToggle: () => onFilterChange(key),
              }}
            />
          ))}
        </div>
      )}
      <div className="flex min-h-control flex-wrap items-center justify-between gap-x-2">
        {filtered && (
          <div className="flex flex-wrap items-baseline gap-x-1.5 text-xs text-on-secondary">
            <h2 className="text-xs font-medium text-on">
              {phoneTasksTitle(t, filter)}
            </h2>
            <span>{t("start.phone.tasksOrder")}</span>
          </div>
        )}
        {/* The choice takes what the line has left: a long warehouse name
            among the options must not push it off the screen. */}
        <div className="flex min-w-0 flex-1 basis-48 justify-end">
          {warehouse}
        </div>
      </div>
    </div>
  );
  return (
    <>
      {approvals && <WaitingApprovals />}
      {head}
    </>
  );
}

/** What the list says about itself before its first row. */
function ListNotes({
  filter,
  total,
  quarantine,
  locationChosen,
}: {
  filter: Filter;
  total: number;
  /** Quarantine holds waiting: the launcher badge adds them to the tasks. */
  quarantine: { total: number } | undefined;
  /** A location narrows documents and put-away, not every kind of task. */
  locationChosen: boolean;
}) {
  const { t } = useTranslation("warehouse");
  const holds = quarantine?.total ?? 0;
  return (
    <>
      {locationChosen && (
        <p className="border-b border-border px-4 py-2 text-sm text-on-secondary">
          {t("start.warehouse.scopeNote")}
        </p>
      )}
      {/* The badge counts everything, whatever the list is narrowed to: only
          an un-narrowed list can say the same number. */}
      {filter === "all" && !locationChosen && holds > 0 && total > 0 && (
        <p className="border-b border-border px-4 py-2 text-sm tabular-nums text-on-secondary">
          {t("todo.waitingSum", { total: total + holds, tasks: total, holds })}
        </p>
      )}
    </>
  );
}

/** On a phone the approvals queue stands behind the header's menu, so a queue
 * with something in it is also said on the screen. */
function WaitingApprovals() {
  const { t } = useTranslation("warehouse");
  const { data, isError, error, refetch } = useAwaitingApprovalDocuments({
    enabled: true,
  });
  // A queue that could not be read is not an empty one.
  if (isError && !data) {
    return (
      <InlineQueryError
        error={error}
        message={t("errors.loadApprovalsFailed")}
        onRetry={() => void refetch()}
      />
    );
  }
  const count = data?.total ?? data?.items?.length ?? 0;
  if (count <= 0) return null;
  return (
    <Link
      to="/warehouse/approvals"
      className="flex min-h-control items-center gap-2 rounded-xl border border-border bg-surface-card px-3 text-sm font-medium text-on hover:bg-surface-raised"
    >
      <Inbox size={16} aria-hidden="true" />
      {t("navigation.approvalsQueue")}
      <ApprovalsQueueBadge />
      <ChevronRight
        size={16}
        aria-hidden="true"
        className="ml-auto text-on-muted"
      />
    </Link>
  );
}

/** Inventory's screens reached from here; their back arrow returns. */
function RelatedScreens({
  isModuleEnabled,
}: {
  isModuleEnabled: (name: string) => boolean;
}) {
  const { t } = useTranslation("warehouse");
  return (
    <nav
      aria-label={t("todo.elsewhere.label")}
      className="flex flex-wrap gap-2"
    >
      <Link
        to="/warehouse/scan"
        className="inline-flex min-h-control items-center gap-2 rounded-lg border border-border bg-surface-card px-3 py-2 text-sm font-medium text-on-secondary hover:bg-surface-raised md:min-h-0"
      >
        <Camera size={16} aria-hidden="true" />
        {t("todo.elsewhere.scan")}
      </Link>
      <Link
        to="/inventory/stock"
        state={{ backTo: "/warehouse/todo" }}
        className="inline-flex min-h-control items-center gap-2 rounded-lg border border-border bg-surface-card px-3 py-2 text-sm font-medium text-on-secondary hover:bg-surface-raised md:min-h-0"
      >
        <Boxes size={16} aria-hidden="true" />
        {t("todo.elsewhere.stock")}
      </Link>
      {isModuleEnabled("stock_takes") && (
        <Link
          to="/inventory/stock-takes"
          state={{ backTo: "/warehouse/todo" }}
          className="inline-flex min-h-control items-center gap-2 rounded-lg border border-border bg-surface-card px-3 py-2 text-sm font-medium text-on-secondary hover:bg-surface-raised md:min-h-0"
        >
          <ClipboardCheck size={16} aria-hidden="true" />
          {t("todo.elsewhere.stockTakes")}
        </Link>
      )}
    </nav>
  );
}

/**
 * The warehouses alone, no branch below them and no number beside them, and
 * the one the list is narrowed to.
 */
function useWarehouses() {
  // Never a place another module owns (a server rack, a workshop bench): the
  // stock screens leave them out, and a filter by one would show nothing.
  const { data, isError, error } = useStoragesTree(undefined, {
    excludeModuleContexts: true,
    depth: 1,
    counts: false,
  });
  // A role that may not read locations has no warehouse to choose, one read
  // before the access was taken away included: that is an answer, not a failed
  // load.
  const refused = isForbiddenError(error);
  const warehouses = useMemo(
    () => (refused ? [] : (data ?? [])),
    [data, refused],
  );
  const [chosenId, setWarehouseId] = useState<string | null>(null);
  return {
    warehouses,
    // Without the selector nothing on screen could widen the list again.
    warehouseId: refused ? null : chosenId,
    setWarehouseId,
    storageTreeFailed: isError && !refused,
  };
}

/**
 * The warehouse's start screen: the four things a day is made of, the tasks
 * that came in from the records behind them, and what has already moved
 * today. The actions write their documents in the background, so the screen
 * asks a person what they are doing rather than which document type they
 * want. Each task is one the system read from the record that asks for it —
 * a delivery to receive, an order to ship, production planned, an approval
 * waiting, a count that has fallen due — or one the boss added by hand, with
 * the one button that moves it on. Tasks can be given to a person and
 * filtered to the reader's own or the overdue ones; a phone opens on the whole
 * floor's list and takes an unassigned task for the reader when they tap it.
 * Goods held in quarantine wait below with a way into the screen that decides
 * them. A warehouse selector appears when the organization has more than one,
 * and narrows the day's feed to the shelves under it.
 */
/** Whether the Start screen offers the approvals queue: the module is on and
 * the account holds the right to decide what is in it. */
function useOffersApprovalsQueue(): boolean {
  const { isModuleEnabled } = useModules();
  const canApprove = useHasPermission("approvals:approve");
  return isModuleEnabled("approvals") && canApprove;
}

/**
 * A phone takes the work the reader taps: an unassigned task is claimed for
 * them before its screen opens, so two people on the floor do not both
 * start the same delivery. The row's assignee is only a hint, and it may be
 * stale, so the claim asks the server for the task only while nobody holds
 * it: losing that claim leaves the task with its holder, says so and opens
 * nothing rather than reassigning somebody else's work. Work already given
 * to somebody is opened as it is — tapping never takes it away from them.
 * An order's delivery opens the receive screen, where nothing has begun yet
 * and a press can still be refused: it is taken when its receiving starts
 * there, not on the tap. A task with a session open over it may be a
 * colleague's, and its screen asks before handing it over: the server gives
 * the task to the reader when the session becomes theirs.
 */
function useTakeOnPhone(
  userId: string | null,
  assign: (
    vars: {
      sourceKind: string;
      sourceId: string;
      assigneeId: string | null;
      onlyIfUnassigned?: boolean;
    },
    options?: { onSuccess?: () => void },
  ) => void,
) {
  const { t } = useTranslation("warehouse");
  if (!userId) return undefined;
  return (task: WorkItem, open: () => void) => {
    if (
      task.kind === "draft" ||
      task.assignee_id ||
      task.next_action === "receive_delivery" ||
      task.next_action === "resume"
    ) {
      open();
      return;
    }
    assign(
      {
        sourceKind: task.source_kind,
        sourceId: task.source_id,
        assigneeId: userId,
        onlyIfUnassigned: true,
      },
      {
        onSuccess: () => {
          announceTaken(t, task, assign);
          open();
        },
      },
    );
  };
}

/** The question before a draft the reader started is thrown away. */
function DiscardDraftDialog({
  item,
  onClose,
}: {
  item: WorkItem | null;
  onClose: () => void;
}) {
  const { t } = useTranslation("warehouse");
  const deleteDraft = useDeleteDocument();
  if (!item) return null;
  return (
    <ConfirmDialog
      open
      title={t("todo.discardDraftTitle")}
      message={t("todo.discardDraftMessage")}
      confirmLabel={t("todo.discardDraft")}
      cancelLabel={t("todo.discardDraftKeep")}
      variant="danger"
      errorFallback={t("errors.deleteFailed")}
      onConfirm={() =>
        deleteDraft.mutateAsync(item.source_id).then(() => onClose())
      }
      onCancel={onClose}
    />
  );
}

/** Opening a task's screen is not a promise to do the work, and backing out
 *  leaves the task under the reader's name: the toast says so and gives it
 *  back in one tap. */
function announceTaken(
  t: TranslateFn,
  task: WorkItem,
  release: (vars: {
    sourceKind: string;
    sourceId: string;
    assigneeId: null;
  }) => void,
) {
  toast.success(t("todo.taken"), {
    action: {
      label: t("todo.giveBack"),
      onClick: () =>
        release({
          sourceKind: task.source_kind,
          sourceId: task.source_id,
          assigneeId: null,
        }),
    },
  });
}

export default function DocumentsTodoPage() {
  const { t } = useTranslation("warehouse");
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("warehouse");
  // A batch is released through the stock register, whose write key is the
  // items module's — not the documents grant this page answers to.
  const canWriteItems = useCanWrite("items");
  const offersActions = useOffersStartActions(canWrite);
  const { isModuleEnabled } = useModules();
  const navigate = useNavigate();
  // A phone is one person's day rather than the whole floor's queue: a
  // greeting instead of "What are we doing?", and the same filters, opened on
  // everything so that work nobody has taken yet is not invisible. Tapping a
  // task takes it for the reader before its screen opens.
  const isPhone = useMediaQuery("(max-width: 767px)");
  const firstName = useAuthStore(
    (state) => state.user?.full_name?.split(" ")[0],
  );
  const userId = useAuthStore((state) => state.user?.id);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [filterChoice, setFilterChoice] = useState<Filter | null>(null);
  const filter = shownFilter(filterChoice);
  const { warehouses, warehouseId, setWarehouseId, storageTreeFailed } =
    useWarehouses();
  const { data, isLoading, isError, error, refetch } = useDocumentsTodo({
    limit,
    view: filter,
    locationId: warehouseId ?? undefined,
  });
  const { byPermission = {}, isError: membersFailed } =
    useAssignableMembers(canWrite);
  const assign = useAssignWorkItem();
  const setDone = useSetCustomWorkItemDone();
  const remove = useDeleteCustomWorkItem();
  const startCount = useStartCount();
  const [puttingAway, setPuttingAway] = useState<WorkItem | null>(null);
  const [replenishing, setReplenishing] = useState<WorkItem | null>(null);
  const [discarding, setDiscarding] = useState<WorkItem | null>(null);

  const take = useTakeOnPhone(
    isPhone && canWrite && userId ? userId : null,
    assign.mutate,
  );

  // A warehouse is only a choice when the organization keeps more than one;
  // the feed then follows the chosen one's shelves on the server. A failed
  // location tree is said out loud rather than passed off as a single-warehouse
  // organization with nothing to choose.
  //
  // Approvals wait as tasks in the list below; the count beside the link says
  // how many, and the link opens the queue where several can be decided in
  // one pass. Both live in the page header so the list itself stays one thing;
  // on a phone the header has room for its title and menu alone, and the
  // choice of warehouse stands over the list it narrows.
  //
  // The queue lists what waits on *this* account's decision, so it is offered
  // to an account that may approve: no link leads to a page that says
  // "Approving is not something your account can do".
  const approvalsEnabled = useOffersApprovalsQueue();
  const warehouse = useMemo(() => {
    if (storageTreeFailed)
      return (
        <span role="alert" className="text-sm text-on-warning">
          {t("start.warehouse.failed")}
        </span>
      );
    return warehouses.length > 1 ? (
      <WarehouseSelect
        warehouses={warehouses}
        value={warehouseId}
        onChange={setWarehouseId}
        compact={isPhone}
      />
    ) : null;
  }, [storageTreeFailed, warehouses, warehouseId, setWarehouseId, isPhone, t]);
  const headerActions = useMemo(() => {
    const choice = isPhone ? null : warehouse;
    if (!approvalsEnabled && !choice) return undefined;
    const approvals: PageAction = {
      id: "approvals",
      label: t("navigation.approvalsQueue"),
      icon: <Inbox size={16} aria-hidden="true" />,
      badge: <ApprovalsQueueBadge />,
      variant: "outline",
      to: "/warehouse/approvals",
    };
    return (
      <>
        <PageActions actions={approvalsEnabled ? [approvals] : []} />
        {choice}
      </>
    );
  }, [approvalsEnabled, isPhone, warehouse, t]);

  useEffect(() => {
    setHeader({
      ...startHeading(t, isPhone, firstName, offersActions),
      actions: headerActions,
    });
  }, [setHeader, t, headerActions, isPhone, firstName, offersActions]);

  // The server has narrowed the list to the filter already.
  const tasks = useMemo(() => data?.work_items.items ?? [], [data]);
  const total = data?.work_items.total ?? 0;
  useReplenishmentSheet(tasks, total, setLimit, setReplenishing);
  const quarantine = data?.decisions.quarantine;
  const { byPath, holdByPath } = useTaskPlaces(tasks, quarantine);

  // Dispatches ticked for one shared session, and the session once started:
  // its ids are fixed at the start so that ticking behind the sheet cannot
  // change what it covers.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [pickingIds, setPickingIds] = useState<string[] | null>(null);
  const toggleSelect = (id: string) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  // In the order the list shows them, which is the order the session picks.
  const pickableIds = tasks
    .filter((task) => selectedIds.has(task.source_id) && isPickableTask(task))
    .map((task) => task.source_id);

  // The ticks describe the list in view. A filter change takes rows out of
  // it, and a tick carried off the screen came back ticked the next time the
  // reader widened the list — a selection they had already left behind.
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const shown = new Set(tasks.map((task) => task.source_id));
      const next = new Set([...prev].filter((id) => shown.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [tasks]);

  // A filter that finds nothing keeps its tabs; only the whole list is "done".
  const empty = nothingWaiting(filter, total, quarantine?.total);

  const rows = tasks.map((task) => (
    <WorkItemRow
      key={task.key}
      item={byPath(task)}
      byPermission={byPermission}
      canWrite={canWrite}
      canAssign={!membersFailed}
      selected={selectedIds.has(task.source_id)}
      onToggleSelect={
        canWrite && isPickableTask(task) ? toggleSelect : undefined
      }
      onAssign={(row, assigneeId) =>
        assign.mutate({
          sourceKind: row.source_kind,
          sourceId: row.source_id,
          assigneeId,
        })
      }
      onToggleDone={(row, done) => setDone.mutate({ id: row.source_id, done })}
      onDelete={(row) => remove.mutate(row.source_id)}
      onDiscard={setDiscarding}
      onStartCount={(row) =>
        startCount.mutate(row.source_id, {
          onSuccess: (stockTake) =>
            navigate(`/inventory/stock-takes/${stockTake.id}/counting`),
        })
      }
      onPutAway={setPuttingAway}
      onReplenish={setReplenishing}
      onTake={take}
      onGiveBack={giveBackOf(task, userId, take, (row) =>
        assign.mutate({
          sourceKind: row.source_kind,
          sourceId: row.source_id,
          assigneeId: null,
        }),
      )}
      compact={isPhone ? { leafPlace: task.place ?? null, userId } : undefined}
    />
  ));

  const picking: Picking = {
    ids: pickableIds,
    onPick: setPickingIds,
    onClear: () => setSelectedIds(new Set()),
  };

  return (
    <div className="space-y-3 md:space-y-6">
      <ReadOnlyNotice module="warehouse" />
      <StartActions
        onReceive={() => navigate("/warehouse/receive")}
        onIssue={() =>
          navigate("/warehouse/issue", {
            state: { backTo: "/warehouse/todo" },
          })
        }
        onMove={() =>
          navigate("/warehouse/move", {
            state: { backTo: "/warehouse/todo" },
          })
        }
        onCount={() =>
          navigate("/inventory/stock-takes/count", {
            state: { backTo: "/warehouse/todo" },
          })
        }
      />
      {isPhone && (
        <PhoneListHead
          approvals={approvalsEnabled}
          filter={filter}
          onFilterChange={setFilterChoice}
          filtered={!isLoading && !isError && !empty}
          warehouse={warehouse}
        />
      )}
      {isLoading ? (
        <LoadingSpinner />
      ) : isError ? (
        <QueryError
          error={error}
          message={t("errors.loadDocumentsFailed")}
          onRetry={() => void refetch()}
        />
      ) : (
        <div className="flex flex-wrap items-start gap-3 md:gap-6">
          <section
            // From `md` up the list and the form under it stand in these
            // columns: mark, sentence, person, action. The basis sends the
            // day's feed below where the sentences would have no room.
            className="min-w-0 flex-[999_1_48rem] space-y-3 md:grid md:grid-cols-[auto_minmax(0,1fr)_auto_auto] md:[&>*]:col-span-full"
            aria-label={t("todo.tasksTitle")}
          >
            {empty ? (
              <EmptyState
                icon={CheckCheck}
                title={t("todo.emptyTitle")}
                description={t("todo.emptySubtitle")}
              />
            ) : (
              // Clipped, not hidden: a scroll container would hold the
              // selection bar instead of the window.
              <Card className="overflow-hidden p-0 md:grid md:grid-cols-subgrid md:overflow-clip md:[&>*]:col-span-full">
                {!isPhone && (
                  <TaskListHeader
                    filter={filter}
                    onFilterChange={setFilterChoice}
                    shown={tasks.length}
                    total={total}
                  />
                )}
                <ListNotes
                  filter={filter}
                  total={total}
                  quarantine={quarantine}
                  locationChosen={warehouseId !== null}
                />
                {canWrite && membersFailed && (
                  <p role="alert" className="px-4 pt-3 text-sm text-on-warning">
                    {t("todo.membersFailed")}
                  </p>
                )}
                <TaskRows
                  filter={filter}
                  phone={isPhone}
                  rows={rows}
                  names={offeredNames(
                    t,
                    { canWrite, membersFailed },
                    tasks,
                    byPermission,
                  )}
                  picking={picking}
                />
                <MoreTasks
                  shown={tasks.length}
                  total={total}
                  limit={limit}
                  onMore={setLimit}
                />
                <p className="border-t border-border px-4 py-3 text-sm text-on-secondary">
                  {t("start.todo.footnote")}
                </p>
              </Card>
            )}
            {canWrite && <AddTaskForm inTaskColumns />}
            {quarantine && (
              <QuarantineBlock
                holds={quarantine.items.map(holdByPath)}
                total={quarantine.total}
                canWriteDocuments={canWrite}
                canWriteItems={canWriteItems}
              />
            )}
          </section>
          <TodayActivity
            warehouseId={warehouseId}
            className="flex-[1_1_20rem]"
          />
        </div>
      )}
      <RelatedScreens isModuleEnabled={isModuleEnabled} />
      {isPhone && <PickSelectionBar {...picking} />}
      {pickingIds && (
        <ListPickingSheet
          documentIds={pickingIds}
          withoutCarrier={pickedWithoutCarrier(tasks, pickingIds)}
          onLeave={() => {
            setPickingIds(null);
            setSelectedIds(new Set());
          }}
        />
      )}
      {puttingAway && (
        <PutawaySheet
          item={byPath(puttingAway)}
          queue={tasks
            .filter((task) => task.next_action === "put_away")
            .map(byPath)}
          onClose={() => setPuttingAway(null)}
        />
      )}
      {replenishing && (
        <ReplenishSheet
          item={byPath(replenishing)}
          onClose={() => setReplenishing(null)}
        />
      )}
      <DiscardDraftDialog
        item={discarding}
        onClose={() => setDiscarding(null)}
      />
    </div>
  );
}

import {
  documentTitle,
  isNumberedDocument,
  isTemporaryNumber,
} from "@/modules/warehouse/lib/documentTitle";
import { memo } from "react";
import { cn } from "@/lib/utils";
import {
  ArrowLeftRight,
  ArrowDownToLine,
  ArrowRight,
  ArrowUpFromLine,
  Building2,
  Check,
  CheckCircle,
  Copy,
  MapPin,
  PackageMinus,
  PackagePlus,
  Pencil,
  Play,
  RotateCcw,
  Trash2,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { PhoneListRow } from "@/module-sdk";
import { splitLocationPath } from "@/utils/helpers";
import { useCanManage } from "@/hooks/useCanWrite";
import type { useStorageLocationLabels } from "@/modules/shared/hooks/useStorageLocationLabels";
import { formatMoney, formatQuantityValue } from "@/utils/formatters";
import { unitLabel } from "@/lib/i18nHelpers";
import {
  figureOwner,
  handledLinesSummary,
} from "@/modules/warehouse/lineStatus";
import { DocumentStatusBadge } from "@/modules/warehouse/components/DocumentStatusBadge";
import type { TranslateFn } from "@/types/i18n";
import { useListsDocumentValue } from "@/modules/warehouse/hooks/useShowDocumentValue";
import type { WarehouseDocumentRow } from "@/modules/warehouse/types";
import { useDocumentReference } from "@/modules/warehouse/lib/documentReference";
import type { DocumentColumnContributor } from "@/lib/moduleRegistry";
import {
  toDocumentView,
  type FromModule,
} from "@/modules/warehouse/hooks/useDocumentContributions";

interface DocumentListItemProps {
  doc: WarehouseDocumentRow;
  /**
   * Names the row's places by their paths. The list reads them once for the
   * whole page.
   */
  placeName: ReturnType<typeof useStorageLocationLabels>;
  /**
   * Columns enabled modules add, narrowed by the list to those some row on the
   * page fills.
   */
  columns?: FromModule<DocumentColumnContributor>[];
  /** The day the document is for, else the day it was typed in. */
  formattedDate: string;
  onOpenDetails: (documentId: string) => void;
  onEdit: (doc: WarehouseDocumentRow) => void;
  onRequestAction: (
    type: "confirm" | "cancel" | "delete",
    doc: WarehouseDocumentRow,
  ) => void;
  onDuplicate?: (doc: WarehouseDocumentRow) => void;
  isDuplicatePending?: boolean;
  /**
   * Reopens the picking session this row's badge says is still open; offered
   * only for a picking one (see `resumePickingActions`). The page owns the
   * sheet, as for a start from the selection bar.
   */
  onResumePicking?: (documentId: string) => void;
  /** False leaves the row readable and empties its action menu. */
  canWrite?: boolean;
  isSelected?: boolean;
  /**
   * The list has a selection: a tap on the card then toggles it instead of
   * opening the document, as on the products list in selection mode.
   */
  selectionActive?: boolean;
  /** Without it the row has no checkbox: the list does not select. */
  onToggleSelect?: (id: string) => void;
}

function TypeIcon({ type }: { type: WarehouseDocumentRow["type"] }) {
  if (type === "IN")
    return <PackagePlus size={16} className="text-primary-600" />;
  if (type === "OUT")
    return <PackageMinus size={16} className="text-primary-600" />;
  if (type === "INTERNAL_IN")
    return <ArrowDownToLine size={16} className="text-amber-600" />;
  if (type === "INTERNAL_OUT")
    return <ArrowUpFromLine size={16} className="text-violet-600" />;
  if (type === "CORRECTION")
    return <RotateCcw size={16} className="text-orange-500" />;
  return <ArrowLeftRight size={16} className="text-primary-600" />;
}

/**
 * Units done against units planned, one entry per measured unit, never summed
 * across units.
 *
 * CONFIRMED is the live picture. A COMPLETED document speaks only when
 * something did not arrive, so a closed receipt that got nothing does not read
 * as delivered; a fully served one stays quiet. Each unit is compared on its
 * own: an over-receipt in one must not cancel a shortage in another. A draft
 * stays quiet too, its numbers being intentions.
 */
interface ExecutionUnitProgress {
  unit: string | null;
  done: number;
  planned: number;
  /** How many distinct products the summed quantity covers. */
  productCount: number;
  /** The product's name, when the sum covers just one. */
  productName?: string | null;
}

function buildExecutionProgress(
  doc: WarehouseDocumentRow,
): ExecutionUnitProgress[] | null {
  if (doc.line_count === 0) return null;
  if (doc.status !== "CONFIRMED" && doc.status !== "COMPLETED") return null;
  // Summed per unit by the server, in the order the lines first name them.
  const groups = doc.unit_progress.map((group) => ({
    unit: group.unit,
    planned: Number(group.planned),
    done: Number(group.done),
    productCount: group.product_count,
    productName: group.product_name,
  }));
  const planned = groups.reduce((sum, group) => sum + group.planned, 0);
  if (planned <= 0) return null;
  // Per group, not on the sums: an over-receipt in one unit would hide a
  // shortage in another.
  if (
    doc.status === "COMPLETED" &&
    groups.every((group) => group.done >= group.planned)
  ) {
    return null;
  }
  return groups;
}

/**
 * A document of one unit keeps its bar and its pair; several units get a pair
 * each and no bar, which needs one denominator. Lines with no unit recorded are
 * a group of their own.
 *
 * A sum is one product's measure only while its unit holds one product (two
 * batches of it still count as one). When products share a unit the pair says
 * how many it adds up ("80/76 pcs. (2 products)"), and beside them a single
 * product's pair names it.
 *
 * `inline` sets everything on one line, cut short where it does not fit, for
 * the phone's list, where each extra line is one record fewer on screen.
 */
function ExecutionProgress({
  groups,
  lineCount,
  doneLineCount,
  handledLineCount,
  inline = false,
}: {
  groups: ExecutionUnitProgress[];
  lineCount: number;
  doneLineCount: number;
  handledLineCount: number;
  inline?: boolean;
}) {
  const { t } = useTranslation("warehouse");
  const withUnit = (figure: string, group: ExecutionUnitProgress) => {
    const unit = unitLabel(t, group.unit);
    return unit ? `${figure} ${unit}` : figure;
  };
  const pairOf = (group: ExecutionUnitProgress) =>
    withUnit(
      `${formatQuantityValue(group.done)}/${formatQuantityValue(group.planned)}`,
      group,
    );

  const mixed = groups.some((group) => group.productCount > 1);
  if (mixed) {
    const label = handledLinesSummary(
      t,
      handledLineCount,
      lineCount,
      handledLineCount - doneLineCount,
    );
    const progress = groups
      // Beside a count of lines, one unit's figure reads as the whole
      // document's unless it says whose it is.
      .map((group) => {
        const owner = figureOwner(t, group.productCount, group.productName);
        return owner ? `${pairOf(group)} (${owner})` : pairOf(group);
      })
      .join(" · ");
    return (
      <div
        className={cn(
          "text-[10px] text-on-muted tabular-nums",
          inline ? "flex min-w-0 gap-x-2" : "mt-1",
        )}
      >
        <div
          className={cn(inline && "max-w-full shrink-0 truncate")}
          title={label}
        >
          {label}
        </div>
        {progress && (
          <div
            className={cn(
              inline ? "min-w-0 truncate" : "max-w-[8rem] sm:max-w-none",
            )}
            title={t("detail.executionSummaryPerUnit", { progress })}
          >
            {progress}
          </div>
        )}
      </div>
    );
  }

  if (groups.length > 1) {
    const progress = groups.map(pairOf).join(" · ");
    return (
      <div
        className={cn(
          "text-[10px] text-on-muted tabular-nums",
          inline ? "min-w-0 truncate" : "mt-1 max-w-[8rem] sm:max-w-none",
        )}
        title={t("detail.executionSummaryPerUnit", { progress })}
      >
        {progress}
      </div>
    );
  }

  const single = groups[0];
  if (!single) return null;
  const label = t("detail.executionSummary", {
    done: formatQuantityValue(single.done),
    expected: withUnit(formatQuantityValue(single.planned), single),
  });
  return (
    <div
      className={cn("flex items-center gap-1.5", !inline && "mt-1 justify-end")}
      title={label}
    >
      <div
        role="meter"
        aria-valuemin={0}
        aria-valuemax={single.planned}
        aria-valuenow={single.done}
        aria-label={label}
        className="h-1 w-10 rounded-full bg-surface-inset overflow-hidden"
      >
        <div
          className="h-full bg-accent-500"
          style={{
            width: `${Math.min(100, Math.round((single.done / single.planned) * 100))}%`,
          }}
        />
      </div>
      <span className="text-[10px] text-on-muted tabular-nums">
        {pairOf(single)}
      </span>
    </div>
  );
}

interface RowAction {
  key: string;
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
}

/**
 * Marks a session still open over the row: *in progress*, and whose hands it is
 * in. Taken from the stage the server reads off the session, not from the
 * status: a dispatch whose sheet was closed midway is still being picked.
 */
function OpenSessionBadge({ doc }: { doc: WarehouseDocumentRow }) {
  const { t } = useTranslation("warehouse");
  if (doc.work_stage !== "in_progress") return null;
  return (
    <Badge variant="outline">
      {doc.stage_holder_name
        ? t("todo.stageWithHolder", {
            stage: t("todo.stage.in_progress"),
            name: doc.stage_holder_name,
          })
        : t("todo.stage.in_progress")}
    </Badge>
  );
}

/**
 * The types the picking sheet may open over, the same set `#pick` opens the
 * detail page's sheet for.
 *
 * The stage is direction-neutral: a receipt being received also reads *in
 * progress*, but the server refuses the picking sheet for it. A receiving
 * session continues from the document's page, whose notice reads the direction.
 */
const PICKING_SHEET_TYPES = ["OUT", "INT", "INTERNAL_OUT"];

/**
 * Reopening the open session leads the menu; the server hands back the very
 * session the badge marks. Empty without an open session, a callback, or write
 * permission, or when the session is a receiving one.
 */
function resumePickingActions(
  doc: WarehouseDocumentRow,
  canWrite: boolean,
  resume: ((documentId: string) => void) | undefined,
  label: string,
): RowAction[] {
  if (!canWrite || !resume || doc.work_stage !== "in_progress") return [];
  if (!PICKING_SHEET_TYPES.includes(doc.type)) return [];
  return [
    {
      key: "resumePicking",
      label,
      icon: Play,
      onClick: () => resume(doc.id),
    },
  ];
}

/**
 * The values modules add to the row, each named; a column this document has
 * nothing for takes no room.
 */
function ModuleValues({
  doc,
  columns,
}: {
  doc: WarehouseDocumentRow;
  columns?: FromModule<DocumentColumnContributor>[];
}) {
  const { t } = useTranslation();
  if (!columns?.length) return null;
  const view = toDocumentView(doc);
  return (
    <>
      {columns
        .filter((column) => !column.hasValue || column.hasValue(view))
        .map((column) => (
          <span
            key={`${column.moduleName}:${column.key}`}
            className="inline-flex items-baseline gap-1 min-w-0"
          >
            <span>{t(column.label)}</span>
            <span className="truncate text-on">{column.render(view)}</span>
          </span>
        ))}
    </>
  );
}

function Route({
  doc,
  placeName,
}: Pick<DocumentListItemProps, "doc" | "placeName">) {
  const source = placeName(doc.source_location_id, doc.source_location_name);
  const target = placeName(doc.target_location_id, doc.target_location_name);
  if (!source && !target) return null;
  return (
    <span className="inline-flex items-center gap-1 min-w-0">
      <MapPin size={13} className="text-on-muted shrink-0" />
      {/* Wraps rather than truncates: a path ends with the shelf's own name. */}
      <span className="min-w-0 break-words">
        {source}
        {source && target && (
          <ArrowRight size={11} className="inline text-on-muted mx-0.5" />
        )}
        {target}
      </span>
    </span>
  );
}

/**
 * One row for every viewport. Partner, route and value stand inline, and every
 * action is behind one "⋯" menu, so the status changes the menu's entries, not
 * the row.
 */

/**
 * The reference as typed, or in words when another module wrote it (a stock
 * take, a recipe's cooking), read as on the document's page.
 */
function ReferenceText({ reference }: { reference: string }) {
  const { t } = useTranslation();
  const read = useDocumentReference()(reference);
  return (
    // A block of its own: an inline box has no width to be cut at, so a long
    // reference would run out of the row.
    <span className="inline-block max-w-full truncate align-bottom">
      {read.labelKey ? t(read.labelKey) : read.text}
    </span>
  );
}

/**
 * The manage-guarded actions for a draft. A numbered draft is a record the
 * register issued, so it offers Cancel (keeping the number, with a reason)
 * instead of Delete. A correction draft has Apply as its confirming action, so
 * an unnumbered one keeps Delete alone.
 */
function draftManageActions(
  doc: WarehouseDocumentRow,
  t: TranslateFn,
  onRequestAction: DocumentListItemProps["onRequestAction"],
): RowAction[] {
  const cancel: RowAction = {
    key: "cancel",
    label: t("actions.cancel"),
    icon: XCircle,
    onClick: () => onRequestAction("cancel", doc),
    danger: true,
  };
  if (isNumberedDocument(doc)) return [cancel];
  const remove: RowAction = {
    key: "delete",
    label: t("actions.delete"),
    icon: Trash2,
    onClick: () => onRequestAction("delete", doc),
    danger: true,
  };
  return doc.type === "CORRECTION" ? [remove] : [cancel, remove];
}

/** Shared by the card and the phone row. */
function useDocumentRow({
  doc,
  onOpenDetails,
  onEdit,
  onRequestAction,
  onDuplicate,
  isDuplicatePending = false,
  onResumePicking,
  canWrite = true,
}: DocumentListItemProps) {
  const { t, i18n } = useTranslation("warehouse");
  const lang = i18n.language?.substring(0, 2) ?? "en";
  // Cancel and delete are manage-guarded; everything else in this menu is a
  // plain write, gated by `canWrite`. The API applies the same rule.
  const canManage = useCanManage("warehouse");

  const partnerName = doc.partner_snapshot?.name ?? null;
  // Only where the organization tracks value and the document carries a price.
  const showValue = useListsDocumentValue(doc.type);
  const hasValue = showValue && Boolean(doc.total_gross);
  const linesCount = doc.line_count;
  const execution = buildExecutionProgress(doc);

  const actions: RowAction[] = [
    ...resumePickingActions(doc, canWrite, onResumePicking, t("todo.resume")),
  ];
  if (canWrite && onDuplicate && doc.type !== "CORRECTION") {
    actions.push({
      key: "duplicate",
      label: t("actions.duplicate"),
      icon: Copy,
      onClick: () => onDuplicate(doc),
      disabled: isDuplicatePending,
    });
  }
  if (canWrite && doc.status === "DRAFT" && doc.type === "CORRECTION") {
    actions.push({
      key: "applyCorrection",
      label: t("actions.applyCorrection"),
      icon: Check,
      onClick: () => onOpenDetails(doc.id),
    });
    if (canManage) {
      actions.push(...draftManageActions(doc, t, onRequestAction));
    }
  }
  if (canWrite && doc.status === "DRAFT" && doc.type !== "CORRECTION") {
    actions.push(
      {
        key: "edit",
        label: t("actions.edit"),
        icon: Pencil,
        onClick: () => onEdit(doc),
      },
      {
        key: "confirm",
        label: t("actions.confirm"),
        icon: CheckCircle,
        onClick: () => onRequestAction("confirm", doc),
      },
    );
    if (canManage) {
      actions.push(...draftManageActions(doc, t, onRequestAction));
    }
  }
  if (canWrite && doc.status === "CONFIRMED") {
    actions.push({
      key: "execute",
      label: t("actions.execute"),
      icon: Check,
      onClick: () => onOpenDetails(doc.id),
    });
  }

  return {
    lang,
    partnerName,
    hasValue,
    linesCount,
    execution,
    actions,
  };
}

const DocumentListItem = memo(function DocumentListItem(
  props: DocumentListItemProps,
) {
  const {
    doc,
    placeName,
    columns,
    formattedDate,
    onOpenDetails,
    isSelected = false,
    selectionActive,
    onToggleSelect,
  } = props;
  const { t } = useTranslation("warehouse");
  const { lang, partnerName, hasValue, linesCount, execution, actions } =
    useDocumentRow(props);

  // The number button is stretched over the whole card (UI_GUIDELINES §2.3a): a
  // tap opens the document, or toggles it during a selection. The checkbox and
  // the menu sit above the overlay. Any transform on the button, even
  // `scale(1)`, makes it the overlay's containing block and shrinks the overlay
  // under the thumb, so the press-scale is off while active (`transform:
  // none`).
  const handleNumberClick = () => {
    if (selectionActive) onToggleSelect?.(doc.id);
    else onOpenDetails(doc.id);
  };

  return (
    <Card className="relative isolate p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-3 sm:flex-nowrap sm:gap-4">
        {onToggleSelect && (
          // The label is the 44 px target; the input inside stays 16 px.
          <label className="relative z-10 -m-3 flex h-touch w-touch shrink-0 cursor-pointer items-center justify-center sm:m-0 sm:h-auto sm:w-auto touch:-m-3">
            <input
              type="checkbox"
              checked={isSelected}
              onChange={() => onToggleSelect?.(doc.id)}
              aria-label={t("bulk.selectAriaLabel", {
                number: documentTitle(t, doc),
              })}
              className="h-4 w-4 shrink-0 rounded border-border text-primary-600 focus:ring-primary-500"
            />
          </label>
        )}
        <div className="shrink-0 w-10 h-10 sm:w-12 sm:h-12 rounded-lg sm:rounded-xl bg-primary-50 flex items-center justify-center">
          <TypeIcon type={doc.type} />
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            {/* row-name: a plain truncate cuts "ADJUSTMENT/2026/047" to
                "ADJUSTM…". */}
            <Button
              type="button"
              variant="ghost"
              size="contentSm"
              onClick={handleNumberClick}
              className="min-h-touch items-center px-0 py-0 font-medium after:absolute after:inset-0 cursor-pointer active:![transform:none] sm:min-h-0 text-on row-name text-left justify-start hover:bg-transparent hover:text-primary-600"
            >
              {documentTitle(t, doc)}
            </Button>
            <DocumentStatusBadge status={doc.status} />
            {/* So the open session is seen before a new start would be
                refused. */}
            <OpenSessionBadge doc={doc} />
            {doc.is_opening && (
              <span className="text-[10px] font-medium uppercase tracking-wider text-on-secondary bg-surface-raised border border-border rounded px-1.5 py-0.5">
                {t("openingStock.badge")}
              </span>
            )}
          </div>
          <div className="flex items-center gap-x-3 gap-y-0.5 text-xs text-on-secondary mt-0.5 flex-wrap">
            <span className="shrink-0" title={t("fields.documentDate")}>
              {formattedDate}
            </span>
            {partnerName && (
              <span className="inline-flex items-center gap-1 min-w-0">
                <Building2 size={13} className="text-on-muted shrink-0" />
                <span className="min-w-0 break-words">{partnerName}</span>
              </span>
            )}
            <Route doc={doc} placeName={placeName} />
            {doc.external_reference && (
              <ReferenceText reference={doc.external_reference} />
            )}
            {doc.notes && (
              <span className="truncate max-w-[200px]">{doc.notes}</span>
            )}
            <ModuleValues doc={doc} columns={columns} />
          </div>
        </div>

        {/* Below sm the figures drop under the identity block: a phone row
            has no room for the badge, the meta line and the progress bar side
            by side. */}
        <div className="shrink-0 text-right max-sm:order-last max-sm:flex max-sm:basis-full max-sm:flex-wrap max-sm:items-baseline max-sm:gap-x-3 max-sm:text-left">
          {hasValue && (
            <div className="text-sm font-semibold text-on tabular-nums">
              {formatMoney(doc.total_gross, doc.currency, lang)}
            </div>
          )}
          <div className="text-xs text-on-secondary">
            {t("fields.linesCount", { count: linesCount })}
          </div>
          {execution && (
            <ExecutionProgress
              groups={execution}
              lineCount={linesCount}
              doneLineCount={doc.done_line_count}
              handledLineCount={doc.handled_line_count}
            />
          )}
        </div>

        {actions.length > 0 && (
          <RowActionsMenu actions={actions} number={documentTitle(t, doc)} />
        )}
      </div>
    </Card>
  );
});

/**
 * One "⋯" menu for every row action, at every viewport. The trigger keeps its
 * place whatever the status. `ActionMenu` keeps the focus in a sheet an action
 * opens and hands it back to the "⋯" button when that sheet closes.
 */
function RowActionsMenu({
  actions,
  number,
}: {
  actions: RowAction[];
  /** The document's title: the "⋯" button names the record it acts on. */
  number: string;
}) {
  const { t } = useTranslation("warehouse");

  return (
    <ActionMenu
      label={t("actions.moreActionsFor", { number })}
      triggerClassName="relative z-10 shrink-0"
      actions={actions.map((action) => ({
        id: action.key,
        label: action.label,
        icon: <action.icon size={16} />,
        onSelect: action.onClick,
        disabled: action.disabled,
        destructive: action.danger,
      }))}
    />
  );
}

/**
 * The phone row's first quiet line. The reference is what a person reads off a
 * delivery note, so the partner's name is cut before it. Under 360 px each
 * takes its own line and wraps.
 */
function PartyLine({
  party,
  reference,
}: {
  party: string;
  reference?: string | null;
}) {
  if (!party && !reference) return null;
  return (
    <p className="flex min-w-0 items-baseline gap-x-1 text-sm text-on-secondary max-[359px]:flex-col">
      {party && (
        <span className="min-w-0 max-w-full truncate max-[359px]:whitespace-normal max-[359px]:break-words">
          {party}
        </span>
      )}
      {party && reference && (
        <span aria-hidden="true" className="max-[359px]:hidden">
          ·
        </span>
      )}
      {reference && (
        <span
          className={cn(
            "min-w-0 max-w-full text-xs text-on-muted",
            party && "min-[360px]:max-w-[65%] min-[360px]:shrink-0",
          )}
        >
          <ReferenceText reference={reference} />
        </span>
      )}
    </p>
  );
}

interface DocumentPhoneRowProps extends DocumentListItemProps {
  /** Names a document that has no number yet. */
  typeName: string;
}

/**
 * The same document below `md`, as a row of the phone's list, offered by the
 * same rules as the card.
 */
function DocumentPhoneRow(props: DocumentPhoneRowProps) {
  const {
    doc,
    placeName,
    columns,
    formattedDate,
    onOpenDetails,
    isSelected = false,
    selectionActive,
    onToggleSelect,
    typeName,
  } = props;
  const { t } = useTranslation("warehouse");
  const { lang, partnerName, hasValue, linesCount, execution, actions } =
    useDocumentRow(props);
  const title = documentTitle(t, doc);
  // A draft is named by its tail alone, and its type takes the partner's line,
  // so the name stays on one line.
  const rowTitle = isTemporaryNumber(doc.number)
    ? t("draftShort", { suffix: doc.number.slice(-4) })
    : title;
  const party = [isNumberedDocument(doc) ? null : typeName, partnerName]
    .filter(Boolean)
    .join(" · ");
  const hasFooter = Boolean(execution || doc.notes || columns?.length);
  // Only the end of each path fits; the document's page says it in full.
  const leaf = (path: string | null) => path && splitLocationPath(path).leaf;
  const source = leaf(
    placeName(doc.source_location_id, doc.source_location_name),
  );
  const target = leaf(
    placeName(doc.target_location_id, doc.target_location_name),
  );

  return (
    <PhoneListRow
      data-testid="document-row"
      title={rowTitle}
      onOpen={() =>
        selectionActive ? onToggleSelect?.(doc.id) : onOpenDetails(doc.id)
      }
      selection={
        selectionActive && onToggleSelect
          ? {
              checked: isSelected,
              onChange: () => onToggleSelect(doc.id),
              label: t("bulk.selectAriaLabel", { number: title }),
            }
          : undefined
      }
      badges={
        <>
          <DocumentStatusBadge status={doc.status} />
          <OpenSessionBadge doc={doc} />
          {doc.is_opening && (
            <Badge variant="outline">{t("openingStock.badge")}</Badge>
          )}
        </>
      }
      value={
        hasValue ? formatMoney(doc.total_gross, doc.currency, lang) : undefined
      }
      subValue={t("fields.linesCount", { count: linesCount })}
      action={
        actions.length > 0 ? (
          <RowActionsMenu actions={actions} number={title} />
        ) : undefined
      }
      footer={
        // One line for everything beyond the row's two, cut short rather than
        // wrapped.
        hasFooter && (
          <div className="flex min-w-0 items-center gap-x-3 overflow-hidden whitespace-nowrap text-xs leading-[0.875rem] text-on-muted empty:hidden">
            {execution && (
              <ExecutionProgress
                inline
                groups={execution}
                lineCount={linesCount}
                doneLineCount={doc.done_line_count}
                handledLineCount={doc.handled_line_count}
              />
            )}
            <ModuleValues doc={doc} columns={columns} />
            {doc.notes && <span className="min-w-0 truncate">{doc.notes}</span>}
          </div>
        )
      }
    >
      <PartyLine party={party} reference={doc.external_reference} />
      <p className="break-words text-xs text-on-muted">
        <span title={t("fields.documentDate")}>{formattedDate}</span>
        {(source || target) && (
          <>
            {" · "}
            {source}
            {source && target && (
              <ArrowRight size={11} className="mx-0.5 inline" />
            )}
            {target}
          </>
        )}
      </p>
    </PhoneListRow>
  );
}

export { DocumentListItem, DocumentPhoneRow };

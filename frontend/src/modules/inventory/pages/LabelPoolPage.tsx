import { extractApiError } from "@/lib/errors";
import { useState, useEffect, useCallback, useMemo } from "react";
import { CheckSquare, Plus, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { LabelPool } from "@/types";
import { downloadBlob } from "@/utils/helpers";
import {
  useLabels,
  useDeleteLabel,
  useBulkDeleteLabels,
  useExportLabelPng,
} from "@/modules/shared/hooks/useLabels";
import { toast } from "sonner";
import { labelSizeFor, useSettingsStore } from "@/store/settingsStore";
import { useConfirmDialog } from "@/hooks/useConfirm";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { LabelCard } from "@/modules/inventory/components/labels/LabelCard";
import {
  LabelRow,
  LabelPhoneRow,
} from "@/modules/inventory/components/labels/LabelRow";
import {
  LabelGenerateModal,
  type GenData,
} from "@/modules/inventory/components/labels/LabelGenerateModal";
import {
  LabelPreviewModal,
  type PrintSettings,
} from "@/modules/inventory/components/labels/LabelPreviewModal";
import { LabelPoolEmptyState } from "@/modules/inventory/components/labels/LabelPoolEmptyState";
import { ListControlBar } from "@/components/ui/ListControlBar";
import { QueryError } from "@/components/ui/QueryResult";
import Pagination from "@/components/ui/Pagination";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useCanWrite } from "@/hooks/useCanWrite";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { BulkActionBar } from "@/modules/inventory/components/labels/BulkActionBar";
import { PrintQueuePanel } from "@/modules/inventory/components/labels/PrintQueuePanel";
import { useLabelStatusTabs } from "@/modules/inventory/hooks/useLabelStateName";
import { LabelPageSelectAll } from "@/modules/inventory/components/labels/LabelPageSelectAll";
import { LabelRecordMenu } from "@/modules/inventory/components/labels/LabelRecordMenu";
import {
  PageActions,
  PHONE_QUERY,
  PhoneList,
  PhoneListTop,
  useMediaQuery,
} from "@/module-sdk";

const PAGE_SIZE = 50;

/** One page of the unassigned labels, narrowed to a status when one is chosen. */
function usePoolLabels(filterStatus: string, offset: number) {
  return useLabels(false, undefined, {
    status: filterStatus === "ALL" ? undefined : filterStatus,
    offset,
    limit: PAGE_SIZE,
  });
}

/** The short code of a pool label, for a sentence that names it. */
const codeOf = (labels: LabelPool[], id: string) =>
  labels.find((l) => l.id === id)?.short_code ?? "";

/** The codes of the labels a sentence names, in the order they appear. */
const codesOf = (labels: LabelPool[]) =>
  labels.map((label) => label.short_code).join(", ");

/** Why a download failed — a refused size names its field. */
const downloadFailure = (error: unknown, fallback: string, t: TFunction) =>
  extractApiError(error, fallback, {
    width: `${t("labels:previewModal.width")} (mm)`,
    height: `${t("labels:previewModal.height")} (mm)`,
  });

export default function LabelPoolPage() {
  const { t } = useTranslation(["labels", "common"]);
  const { setHeader } = useModulePageHeader();
  // The printing module has no endpoints of its own — the pool lives in the
  // Core labels API, which asks for `items:write` on every mutating route.
  // Exporting a sheet is a GET there and stays open to a reader.
  const canWrite = useCanWrite("items");
  const { dialogState, showConfirm, closeDialog } = useConfirmDialog();
  const statusTabs = useLabelStatusTabs();
  const {
    publicUrl,
    defaultLabelWidth,
    defaultLabelHeight,
    labelSizeWithDescription,
    labelSizeWithoutDescription,
    defaultLabelPrefix,
    rememberLabelSize,
  } = useSettingsStore();

  // The rows, not only their ids: an assigned label is one Delete Selected
  // must leave out, and its code is what the confirmation names.
  const [selectedById, setSelectedById] = useState<Map<string, LabelPool>>(
    () => new Map(),
  );
  const selectedIds = useMemo(() => [...selectedById.keys()], [selectedById]);
  const [previewIds, setPreviewIds] = useState<string[]>([]);
  // The pool opens on everything it holds. Opening on FREE meant a page full
  // of printed labels reported "No labels found" — an answer about the filter,
  // read as an answer about the account.
  const [filterStatus, setFilterStatus] = useState<string>("ALL");
  const [offset, setOffset] = useState(0);
  const [viewMode, setViewMode] = useState<"grid" | "list">("list");
  const [showGenForm, setShowGenForm] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const isPhone = useMediaQuery(PHONE_QUERY);
  // Rows ticked in the wide table stay ticked when the window narrows.
  const [choosing, setChoosing] = useState(false);
  const selecting = choosing || selectedIds.length > 0;
  const stopSelecting = useCallback(() => {
    setChoosing(false);
    setSelectedById(new Map());
  }, []);

  useEffect(() => {
    setHeader({
      title: t("title"),
      actions: canWrite ? (
        <PageActions
          size="default"
          actions={
            isPhone && selecting
              ? [
                  {
                    id: "cancel",
                    label: t("common:actions.cancel"),
                    role: "create",
                    variant: "outline",
                    onSelect: stopSelecting,
                  },
                ]
              : [
                  {
                    id: "generate",
                    label: t("actions.generate"),
                    icon: <Plus size={16} aria-hidden="true" />,
                    role: "create",
                    variant: "primary",
                    onSelect: () => setShowGenForm(true),
                  },
                  {
                    id: "select",
                    label: t("actions.selectLabels"),
                    icon: <CheckSquare size={16} aria-hidden="true" />,
                    only: "phone",
                    onSelect: () => setChoosing(true),
                  },
                ]
          }
        />
      ) : undefined,
    });
  }, [t, setHeader, canWrite, isPhone, selecting, stopSelecting]);
  const [printSettings, setPrintSettings] = useState<PrintSettings>(() => {
    const size = labelSizeFor(
      {
        defaultLabelWidth,
        defaultLabelHeight,
        labelSizeWithDescription,
        labelSizeWithoutDescription,
      },
      true,
    );
    return {
      width: size.width,
      height: size.height,
      publicUrl,
      customDescription: "",
      qrOnly: false,
      copiesPerLabel: 1,
      // A shelf is read by caption, not by short code.
      showCode: false,
    };
  });
  const [genData, setGenData] = useState<GenData>({
    count: 1,
    prefix: defaultLabelPrefix,
    label_type: "GENERIC",
    description: "",
    target_location_id: "",
    context_tag: "",
  });

  useEffect(() => {
    setPrintSettings((prev) => {
      const size = labelSizeFor(
        {
          defaultLabelWidth,
          defaultLabelHeight,
          labelSizeWithDescription,
          labelSizeWithoutDescription,
        },
        !prev.qrOnly,
      );
      return {
        ...prev,
        width: size.width,
        height: size.height,
        publicUrl,
      };
    });
    if (!showGenForm) {
      // Closing the form drops the whole batch — count, description, purpose
      // and prefix — so the next batch starts from the installation defaults
      // rather than silently inheriting the cancelled one's values.
      setGenData((prev) => ({
        ...prev,
        count: 1,
        prefix: defaultLabelPrefix,
        description: "",
        target_location_id: "",
        context_tag: "",
      }));
    }
  }, [
    defaultLabelWidth,
    defaultLabelHeight,
    labelSizeWithDescription,
    labelSizeWithoutDescription,
    publicUrl,
    defaultLabelPrefix,
    showGenForm,
  ]);

  const { data, isLoading, isError, error, refetch } = usePoolLabels(
    filterStatus,
    offset,
  );
  // useMemo is REQUIRED: ``data?.items ?? []`` creates a new array reference
  // on every render while data is undefined, which would re-fire the
  // ``useEffect([selectedIds, labels])`` below in an infinite render loop.
  const labels = useMemo(() => data?.items ?? [], [data?.items]);
  const total = data?.total ?? 0;

  // A page of freshly generated labels has neither descriptions nor items:
  // rather than a column of dashes, drop the column.
  const showDescription = labels.some(
    (l) => Boolean(l.description) || Boolean(l.assigned_item_name),
  );

  // The row as it stands now decides what Delete Selected does with a label,
  // so one freed after the tick is deletable. A selection from a page the
  // table does not hold falls back to the copy stored with its id.
  const selectedLabels = useMemo(
    () =>
      selectedIds.flatMap((id) => {
        const label =
          labels.find((row) => row.id === id) ?? selectedById.get(id);
        return label ? [label] : [];
      }),
    [selectedIds, labels, selectedById],
  );

  const previewLabels = labels.filter((l) => previewIds.includes(l.id)) || [];
  const deleteMutation = useDeleteLabel();
  const bulkDeleteMutation = useBulkDeleteLabels();
  const exportLabelPng = useExportLabelPng();

  const handleToggleSelect = useCallback((label: LabelPool) => {
    setSelectedById((prev) => {
      const next = new Map(prev);
      if (next.has(label.id)) next.delete(label.id);
      else next.set(label.id, label);
      return next;
    });
  }, []);

  // `LabelPageSelectAll` speaks in ids; the page keeps the row behind each
  // one so a selection made on another page still knows whether it is free.
  const setSelectedIds = useCallback(
    (update: React.SetStateAction<string[]>) => {
      setSelectedById((prev) => {
        const nextIds =
          typeof update === "function" ? update([...prev.keys()]) : update;
        const next = new Map<string, LabelPool>();
        for (const id of nextIds) {
          const label = labels.find((row) => row.id === id) ?? prev.get(id);
          if (label) next.set(id, label);
        }
        return next;
      });
    },
    [labels],
  );

  // The dialog waits for the request: a refused delete keeps the question on
  // screen with the server's reason.
  const handleDeleteLabel = useCallback(
    (id: string, e?: React.MouseEvent) => {
      e?.stopPropagation();
      void showConfirm({
        title: t("common:actions.delete"),
        message: t("labels:deleteOne", { code: codeOf(labels, id) }),
        variant: "danger",
        confirmText: t("common:actions.delete"),
        onConfirm: async () => {
          await deleteMutation.mutateAsync(id);
          setSelectedById((prev) => {
            const next = new Map(prev);
            next.delete(id);
            return next;
          });
          setShowPreview(false);
          toast.success(t("labelDeleted"));
        },
      });
    },
    [showConfirm, deleteMutation, labels, t],
  );

  // The description belongs to the label the preview opens on. Seed it when
  // the window opens, not whenever the list refetches: a refresh must not
  // overwrite what the reader typed into the preview.
  const openPreview = useCallback(
    (ids: string[]) => {
      const label =
        ids.length === 1 ? labels.find((l) => l.id === ids[0]) : undefined;
      setPrintSettings((prev) => ({
        ...prev,
        customDescription: label?.description || "",
      }));
      setPreviewIds(ids);
      setShowPreview(true);
    },
    [labels],
  );

  const handlePreviewSingle = useCallback(
    (id: string) => openPreview([id]),
    [openPreview],
  );

  const handleDownloadPreview = async () => {
    if (previewIds.length === 0) return;
    try {
      const copies = printSettings.copiesPerLabel ?? 1;
      const expandedIds = previewIds.flatMap((id) => Array(copies).fill(id));
      const blob = await exportLabelPng.mutateAsync({
        count: expandedIds.length,
        labelIds: expandedIds,
        width: printSettings.width,
        height: printSettings.height,
        baseUrl: printSettings.publicUrl,
        description: printSettings.customDescription || undefined,
        qrOnly: printSettings.qrOnly || undefined,
        showCode: printSettings.showCode || undefined,
      });
      const totalCount = expandedIds.length;
      const filename =
        previewLabels.length === 1
          ? copies > 1
            ? `${previewLabels[0].short_code}_x${copies}.png`
            : `${previewLabels[0].short_code}.png`
          : `labels_batch_${totalCount}pcs.png`;
      downloadBlob(blob, filename);
      rememberLabelSize(
        !printSettings.qrOnly,
        printSettings.width,
        printSettings.height,
      );
      setShowPreview(false);
    } catch (error) {
      toast.error(downloadFailure(error, t("errorDownloading"), t));
    }
  };

  const showStatus = (status: string) => {
    setFilterStatus(status);
    setOffset(0);
  };

  const countLabel = t("filters.found", { count: total });

  return (
    <div className="space-y-2 md:space-y-6">
      <ReadOnlyNotice module="items" />
      {selectedIds.length > 0 && canWrite && (
        <BulkActionBar
          selectedIds={selectedIds}
          bulkDeleteMutation={bulkDeleteMutation}
          onClearSelection={stopSelecting}
          onDeleteSelected={() => {
            const chosen = selectedLabels;
            const deletable = chosen.filter((label) => !label.is_assigned);
            // A label on an archived product is still assigned, so it stays
            // out too — but its state is "archived", not "in use", and the
            // sentence says what the row's pill shows.
            const inUse = chosen.filter(
              (label) => label.is_assigned && !label.is_item_deleted,
            );
            const archived = chosen.filter(
              (label) => label.is_assigned && label.is_item_deleted,
            );
            if (deletable.length === 0) {
              toast.error(
                [
                  inUse.length > 0
                    ? t("labels:deleteAssignedOnly", {
                        count: inUse.length,
                        codes: codesOf(inUse),
                      })
                    : "",
                  archived.length > 0
                    ? t("labels:deleteAssignedOnlyArchived", {
                        count: archived.length,
                        codes: codesOf(archived),
                      })
                    : "",
                ]
                  .filter(Boolean)
                  .join(" "),
              );
              return;
            }
            const skipped = [
              inUse.length > 0
                ? t("labels:deleteManySkipped", {
                    count: inUse.length,
                    codes: codesOf(inUse),
                  })
                : "",
              archived.length > 0
                ? t("labels:deleteManySkippedArchived", {
                    count: archived.length,
                    codes: codesOf(archived),
                  })
                : "",
            ]
              .filter(Boolean)
              .join(" ");
            void showConfirm({
              title: t("common:actions.delete"),
              message:
                t("labels:deleteMany", { count: deletable.length }) +
                (skipped ? ` ${skipped}` : ""),
              variant: "danger",
              confirmText: t("common:actions.delete"),
              onConfirm: () =>
                bulkDeleteMutation.mutate(
                  deletable.map((label) => label.id),
                  {
                    onSuccess: ({ deleted, failed }) => {
                      setSelectedById((prev) => {
                        const next = new Map(prev);
                        for (const id of deleted) next.delete(id);
                        return next;
                      });
                      if (failed.length === 0) {
                        toast.success(t("labelDeleted"));
                        return;
                      }
                      const details = failed
                        .map(({ id, error }) => {
                          const code =
                            chosen.find((label) => label.id === id)
                              ?.short_code ?? id;
                          return `${code}: ${extractApiError(
                            error,
                            t("common:errors.actionFailed"),
                          )}`;
                        })
                        .join("; ");
                      toast.error(
                        t("labels:bulkDeleteResult", {
                          deleted: deleted.length,
                          failed: failed.length,
                          details,
                        }),
                      );
                    },
                  },
                ),
            });
          }}
          onPreviewSelected={() => openPreview(selectedIds)}
          t={t}
        />
      )}

      {isPhone ? (
        <PhoneListTop
          summary={data && `${total} ${countLabel}`}
          sheet={{
            activeCount: filterStatus === "ALL" ? 0 : 1,
            onClear: () => showStatus("ALL"),
            children: (
              <ListControlBar
                primaryTabs={{
                  value: filterStatus,
                  onChange: showStatus,
                  options: statusTabs,
                }}
              />
            ),
          }}
        />
      ) : (
        <ListControlBar
          primaryTabs={{
            value: filterStatus,
            onChange: showStatus,
            options: statusTabs,
          }}
          viewToggle={{ mode: viewMode, onChange: setViewMode }}
          resultCount={isError ? undefined : total}
          resultCountLabel={countLabel}
        />
      )}

      <div>
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-20">
            <Loader2 size={40} className="animate-spin text-primary-600 mb-4" />
            <p className="text-on-secondary font-medium">
              {t("status.loading")}
            </p>
          </div>
        ) : isError ? (
          /* Not an empty pool: the codes are on shelves, and "generate the
             first labels" would print a second set of the same numbers. */
          <QueryError error={error} onRetry={refetch} />
        ) : labels && labels.length > 0 ? (
          viewMode === "grid" && !isPhone ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 3xl:grid-cols-6 gap-4">
              {labels.map((label) => (
                <LabelCard
                  key={label.id}
                  label={label}
                  isSelected={selectedIds.includes(label.id)}
                  onToggleSelect={() => handleToggleSelect(label)}
                  onPreviewSingle={() => handlePreviewSingle(label.id)}
                  onDelete={(e) => handleDeleteLabel(label.id, e)}
                  canWrite={canWrite}
                />
              ))}
            </div>
          ) : isPhone ? (
            <div className="space-y-2">
              {selecting && (
                <div className="flex items-center">
                  <LabelPageSelectAll
                    labels={labels}
                    selectedIds={selectedIds}
                    setSelectedIds={setSelectedIds}
                  />
                  {/* The checkbox carries this name for a screen reader. */}
                  <span aria-hidden className="text-xs text-on-secondary">
                    {t("common:actions.selectAll")}
                  </span>
                </div>
              )}
              <PhoneList data-testid="label-phone-list">
                {labels.map((label) => (
                  <LabelPhoneRow
                    key={label.id}
                    label={label}
                    isSelected={selectedIds.includes(label.id)}
                    selecting={selecting}
                    onToggleSelect={() => handleToggleSelect(label)}
                    onPreviewSingle={() => handlePreviewSingle(label.id)}
                  />
                ))}
              </PhoneList>
            </div>
          ) : (
            <div className="bg-surface-card rounded-xl sm:rounded-2xl shadow-sm border border-border overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-surface-raised border-b border-border text-xs font-medium text-on-secondary uppercase tracking-wider">
                    <th className="pl-3 sm:pl-5 pr-0 py-3 sm:py-4 w-10">
                      <LabelPageSelectAll
                        labels={labels}
                        selectedIds={selectedIds}
                        setSelectedIds={setSelectedIds}
                      />
                    </th>
                    <th className="px-2 sm:px-4 py-3 sm:py-4">
                      {t("previewModal.labelCode")}
                    </th>
                    {showDescription && (
                      <th className="px-2 sm:px-4 py-3 sm:py-4 hidden sm:table-cell">
                        {t("generateModal.description")}
                      </th>
                    )}
                    <th className="px-2 sm:px-4 py-3 sm:py-4 hidden md:table-cell">
                      {t("previewModal.type")}
                    </th>
                    <th className="px-2 sm:px-4 py-3 sm:py-4">
                      {t("previewModal.status")}
                    </th>
                    <th className="px-2 sm:px-4 py-3 sm:py-4 text-right">
                      {t("common:actions.title")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {labels.map((label) => (
                    <LabelRow
                      key={label.id}
                      label={label}
                      isSelected={selectedIds.includes(label.id)}
                      onToggleSelect={() => handleToggleSelect(label)}
                      onPreviewSingle={() => handlePreviewSingle(label.id)}
                      onDelete={(e) => handleDeleteLabel(label.id, e)}
                      canWrite={canWrite}
                      showDescription={showDescription}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : (
          <LabelPoolEmptyState
            filtered={filterStatus !== "ALL"}
            onGenerate={() => setShowGenForm(true)}
            canWrite={canWrite}
            onShowAll={() => showStatus("ALL")}
          />
        )}
      </div>

      <Pagination
        skip={offset}
        limit={PAGE_SIZE}
        total={total}
        onPrev={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
        onNext={() => setOffset(offset + PAGE_SIZE)}
      />

      <PrintQueuePanel />

      <LabelGenerateModal
        open={showGenForm}
        onClose={() => setShowGenForm(false)}
        onGenerated={() => {
          // New labels are FREE; a tab that excludes them shows the old rows.
          setFilterStatus((tab) => (tab === "ALL" ? tab : "FREE"));
          setOffset(0);
        }}
        genData={genData}
        setGenData={setGenData}
        defaultPrefix={defaultLabelPrefix}
      />

      <LabelPreviewModal
        open={showPreview}
        onClose={() => setShowPreview(false)}
        selectedLabels={previewLabels}
        printSettings={printSettings}
        setPrintSettings={setPrintSettings}
        onDownload={handleDownloadPreview}
        recordMenu={
          isPhone &&
          canWrite &&
          previewIds.length === 1 &&
          previewLabels[0] && (
            <LabelRecordMenu
              label={previewLabels[0]}
              onDelete={() => handleDeleteLabel(previewLabels[0].id)}
              onFreed={() => setShowPreview(false)}
            />
          )
        }
      />

      <ConfirmDialog
        open={dialogState.isOpen}
        title={dialogState.title}
        message={dialogState.message}
        confirmLabel={dialogState.confirmText}
        variant={dialogState.variant}
        onConfirm={dialogState.onConfirm}
        onCancel={closeDialog}
      />
    </div>
  );
}

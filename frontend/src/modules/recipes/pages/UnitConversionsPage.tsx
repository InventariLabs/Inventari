import { extractApiError } from "@/lib/errors";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { resolveLang } from "@/i18n/languages";
import { Pencil, Check, Plus, X, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  useUnitConversions,
  useCreateUnitConversion,
  useUpdateUnitConversion,
  useDeleteUnitConversion,
} from "@/modules/recipes/hooks/useUnitConversions";
import type {
  UnitConversion,
  UnitConversionCreate,
} from "@/modules/recipes/types/nutrition-defaults";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import {
  PageActions,
  PHONE_QUERY,
  PhoneList,
  PhoneListTop,
  useMediaQuery,
} from "@/module-sdk";
import { ConversionPhoneRow, type ConversionDraft } from "./ConversionPhoneRow";
import { ConversionToolbar } from "./ConversionToolbar";
import { ConversionAddForm, categoryLabel } from "./ConversionAddForm";
import { UnitConversionsEmptyState } from "./UnitConversionsEmptyState";
import { QueryFailure } from "@/components/ui/QueryResult";
import LoadingSpinner from "@/components/LoadingSpinner";
import { useCanWrite } from "@/hooks/useCanWrite";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { unitLabel } from "@/lib/i18nHelpers";
import { formatQuantityValue } from "@/utils/formatters";

const CATEGORY_ORDER = ["dry", "liquid", "fat", "other"] as const;

export default function UnitConversionsPage() {
  const { t, i18n } = useTranslation(["recipes", "common"]);
  const canWrite = useCanWrite("recipes");
  const lang = resolveLang(i18n.language);

  const {
    data: conversions,
    isLoading,
    isError,
    error,
    refetch,
  } = useUnitConversions(lang);
  const createMutation = useCreateUnitConversion();
  const updateMutation = useUpdateUnitConversion();
  const deleteMutation = useDeleteUnitConversion();

  const [q, setQ] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState<Partial<UnitConversionCreate>>({
    metric_unit: "g",
    category: "dry",
    lang,
  });

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<ConversionDraft | null>(null);
  /** The own conversion whose deletion waits for an answer. */
  const [deleting, setDeleting] = useState<UnitConversion | null>(null);

  const isPhone = useMediaQuery(PHONE_QUERY);
  const { setHeader } = useModulePageHeader();
  useEffect(() => {
    setHeader({
      title: t("settings.page_title"),
      actions:
        isPhone && canWrite ? (
          <PageActions
            actions={[
              {
                id: "add",
                role: "create",
                label: t("unit_conversions.add"),
                icon: <Plus size={16} aria-hidden="true" />,
                onSelect: () => setShowAdd((p) => !p),
              },
            ]}
          />
        ) : undefined,
    });
  }, [t, setHeader, isPhone, canWrite]);

  const grouped = useMemo(() => {
    if (!conversions) return {};
    const lq = q.toLowerCase();
    const filtered = lq
      ? conversions.filter(
          (c) =>
            c.ingredient_name.toLowerCase().includes(lq) ||
            c.ingredient_key.toLowerCase().includes(lq) ||
            c.source_unit.toLowerCase().includes(lq),
        )
      : conversions;

    const groups: Record<string, UnitConversion[]> = {};
    for (const c of filtered) {
      const cat = c.category || "other";
      if (!groups[cat]) groups[cat] = [];
      groups[cat].push(c);
    }
    for (const arr of Object.values(groups)) {
      arr.sort((a, b) =>
        a.ingredient_name === b.ingredient_name
          ? a.source_unit.localeCompare(b.source_unit)
          : a.ingredient_name.localeCompare(b.ingredient_name),
      );
    }
    return groups;
  }, [conversions, q]);

  const totalFiltered = useMemo(
    () => Object.values(grouped).reduce((s, arr) => s + arr.length, 0),
    [grouped],
  );

  // A refused save leads with the name the form gives the field.
  const fieldNames = {
    ingredient_key: t("unit_conversions.field_key"),
    ingredient_name: t("unit_conversions.field_name"),
    source_unit: t("unit_conversions.field_unit"),
    metric_quantity: t("unit_conversions.field_metric_qty"),
    metric_unit: t("unit_conversions.field_metric_unit"),
    category: t("unit_conversions.field_category"),
  };
  const refuseEmpty = (field: keyof typeof fieldNames) =>
    toast.error(`${fieldNames[field]}: ${t("common:labels.required")}`);
  const refuseSave = (error: unknown) =>
    toast.error(
      extractApiError(error, t("unit_conversions.error_save"), fieldNames),
    );

  const startEdit = (row: UnitConversion) => {
    setEditingId(row.id);
    setEditDraft({
      ingredient_name: row.ingredient_name,
      metric_quantity: String(row.metric_quantity),
      metric_unit: row.metric_unit,
    });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditDraft(null);
  };

  const saveEdit = async (row: UnitConversion) => {
    if (!editDraft) return;
    if (!editDraft.metric_quantity) {
      refuseEmpty("metric_quantity");
      return;
    }
    try {
      await updateMutation.mutateAsync({
        id: row.id,
        data: {
          ingredient_name: editDraft.ingredient_name,
          metric_quantity: Number(editDraft.metric_quantity),
          metric_unit: editDraft.metric_unit,
        },
      });
      toast.success(t("unit_conversions.updated"));
      cancelEdit();
    } catch (error) {
      refuseSave(error);
    }
  };

  const handleDelete = (row: UnitConversion) => {
    if (row.is_system) {
      toast.error(t("unit_conversions.cannot_delete_system"));
      return;
    }
    setDeleting(row);
  };

  // A refusal is thrown on to the dialog, which stays open and says it.
  const deleteRow = async (row: UnitConversion) => {
    await deleteMutation.mutateAsync(row.id);
    toast.success(
      row.organization_id
        ? t("unit_conversions.deleted")
        : t("unit_conversions.override_reset", { name: row.ingredient_name }),
    );
    setDeleting(null);
  };

  const handleAdd = async () => {
    const empty = (
      ["ingredient_name", "source_unit", "metric_quantity"] as const
    ).find((field) => form[field] === undefined || form[field] === "");
    if (empty) {
      refuseEmpty(empty);
      return;
    }
    try {
      await createMutation.mutateAsync({
        ingredient_name: form.ingredient_name!,
        source_unit: form.source_unit!,
        metric_quantity: Number(form.metric_quantity),
        metric_unit: form.metric_unit || "g",
        category: form.category || "other",
        lang,
      });
      toast.success(t("unit_conversions.added"));
      setShowAdd(false);
      setForm({ metric_unit: "g", category: "dry", lang });
    } catch (error) {
      refuseSave(error);
    }
  };

  return (
    <div className="space-y-3 md:space-y-6 animate-in fade-in duration-300 motion-reduce:animate-none">
      <ReadOnlyNotice module="recipes" />
      {isPhone ? (
        <PhoneListTop
          search={{
            value: q,
            onChange: setQ,
            placeholder: t("unit_conversions.search_placeholder"),
          }}
          summary={
            !isError &&
            totalFiltered > 0 &&
            t("unit_conversions.showing", { count: totalFiltered })
          }
        />
      ) : (
        <ConversionToolbar
          q={q}
          onSearch={setQ}
          onToggleAdd={() => setShowAdd((p) => !p)}
          canWrite={canWrite}
          t={t}
        />
      )}

      {showAdd && (
        <ConversionAddForm
          form={form}
          onFormChange={setForm}
          onAdd={handleAdd}
          onCancel={() => setShowAdd(false)}
          t={t}
        />
      )}

      {isLoading && <LoadingSpinner />}

      {isError && <QueryFailure error={error} onRetry={() => void refetch()} />}
      {!isLoading && !isError && totalFiltered === 0 && (
        <UnitConversionsEmptyState t={t} />
      )}

      {!isLoading &&
        CATEGORY_ORDER.filter((cat) => grouped[cat]?.length).map((cat) => (
          <div key={cat}>
            <h2 className="text-sm font-semibold text-on-secondary mb-2">
              {categoryLabel(t, cat)}
            </h2>
            {isPhone ? (
              <PhoneList>
                {grouped[cat]!.map((row) => (
                  <ConversionPhoneRow
                    key={row.id}
                    row={row}
                    canWrite={canWrite}
                    draft={editingId === row.id ? editDraft : null}
                    isPending={updateMutation.isPending}
                    onStartEdit={startEdit}
                    onCancelEdit={cancelEdit}
                    onSaveEdit={saveEdit}
                    onDelete={handleDelete}
                    onDraftChange={(change) =>
                      setEditDraft((d) => (d ? { ...d, ...change } : d))
                    }
                  />
                ))}
              </PhoneList>
            ) : (
              <div className="relative overflow-x-auto rounded-lg border border-border">
                {/* One set of column widths for every category, so the same
                    column stands in one place down the page. The name takes
                    what is left; on a phone the unit and badges columns fold
                    into the name cell, so the value field, its unit select and
                    the row's actions fit without a sideways scroll. */}
                <table className="w-full table-fixed text-sm [overflow-wrap:anywhere]">
                  <colgroup>
                    <col />
                    <col className="hidden w-12 sm:table-column sm:w-[20%]" />
                    <col className="w-36 sm:w-44" />
                    <col className="hidden w-24 sm:table-column sm:w-[15%]" />
                    {canWrite && <col className="w-[6.75rem] sm:w-28" />}
                  </colgroup>
                  <thead>
                    <tr className="bg-surface-raised text-left text-xs font-medium text-on-secondary">
                      <th className="px-1.5 py-2 sm:px-3">
                        {t("unit_conversions.col_ingredient")}
                      </th>
                      <th className="hidden px-1.5 py-2 sm:table-cell sm:px-3">
                        {t("unit_conversions.col_unit")}
                      </th>
                      <th className="px-1.5 py-2 sm:px-3">
                        {t("unit_conversions.col_metric")}
                      </th>
                      <th className="hidden px-1.5 py-2 sm:table-cell sm:px-3">
                        {t("unit_conversions.col_source")}
                      </th>
                      {canWrite && (
                        <th className="px-1.5 py-2 sm:px-3">
                          <span className="sr-only">
                            {t("common:actions.title")}
                          </span>
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {grouped[cat]!.map((row) => {
                      const isEditing = editingId === row.id;
                      return (
                        <tr
                          key={row.id}
                          className="align-top hover:bg-surface-inset/50"
                        >
                          {isEditing ? (
                            <>
                              <td className="px-1.5 py-1.5 sm:px-3">
                                <Input
                                  aria-label={t("form.ingredient_name")}
                                  value={editDraft?.ingredient_name || ""}
                                  onChange={(e) =>
                                    setEditDraft((d) =>
                                      d
                                        ? {
                                            ...d,
                                            ingredient_name: e.target.value,
                                          }
                                        : d,
                                    )
                                  }
                                  className="text-xs"
                                />
                                <span className="mt-1 block text-xs text-on-secondary sm:hidden">
                                  {unitLabel(t, row.source_unit)}
                                </span>
                              </td>
                              <td className="hidden px-1.5 py-1.5 text-on-secondary sm:table-cell sm:px-3">
                                {unitLabel(t, row.source_unit)}
                              </td>
                              <td className="px-1.5 py-1.5 sm:px-3">
                                <div className="flex flex-nowrap items-center gap-1">
                                  <Input
                                    wrapperClassName="w-[4.125rem] sm:w-20"
                                    type="number"
                                    inputMode="decimal"
                                    aria-label={t(
                                      "unit_conversions.col_metric",
                                    )}
                                    value={editDraft?.metric_quantity || ""}
                                    onChange={(e) =>
                                      setEditDraft((d) =>
                                        d
                                          ? {
                                              ...d,
                                              metric_quantity: e.target.value,
                                            }
                                          : d,
                                      )
                                    }
                                    className="px-2 text-xs sm:px-3"
                                  />
                                  <NativeSelect
                                    wrapperClassName="w-[3.625rem] sm:w-16"
                                    className="pl-2 pr-8 text-xs"
                                    aria-label={t(
                                      "unit_conversions.col_metric",
                                    )}
                                    value={editDraft?.metric_unit || "g"}
                                    onChange={(e) =>
                                      setEditDraft((d) =>
                                        d
                                          ? {
                                              ...d,
                                              metric_unit: e.target.value,
                                            }
                                          : d,
                                      )
                                    }
                                  >
                                    <option value="g">g</option>
                                    <option value="ml">ml</option>
                                  </NativeSelect>
                                </div>
                              </td>
                              <td className="hidden px-1.5 py-1.5 sm:table-cell sm:px-3" />
                              <td className="px-1.5 py-1.5 sm:px-3">
                                <div className="flex gap-1">
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    onClick={() => saveEdit(row)}
                                    className="rounded text-accent-700"
                                    aria-label={t("common:actions.save")}
                                    title={t("common:actions.save")}
                                  >
                                    <Check size={16} />
                                  </Button>
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    onClick={cancelEdit}
                                    className="rounded text-on-muted hover:text-on hover:bg-transparent active:bg-transparent"
                                    aria-label={t("common:actions.cancel")}
                                    title={t("common:actions.cancel")}
                                  >
                                    <X size={16} />
                                  </Button>
                                </div>
                              </td>
                            </>
                          ) : (
                            <>
                              <td className="px-1.5 py-1.5 sm:px-3">
                                <span className="font-medium text-on">
                                  {row.ingredient_name}
                                </span>
                                <span className="mt-0.5 block text-xs text-on-secondary sm:hidden">
                                  {unitLabel(t, row.source_unit)}
                                </span>
                                <span className="mt-1 block sm:hidden">
                                  <Badge
                                    variant={
                                      row.is_system ? "secondary" : "default"
                                    }
                                  >
                                    {row.is_system
                                      ? t("unit_conversions.system")
                                      : t("unit_conversions.custom")}
                                  </Badge>
                                </span>
                              </td>
                              <td className="hidden px-1.5 py-1.5 text-on-secondary sm:table-cell sm:px-3">
                                {unitLabel(t, row.source_unit)}
                              </td>
                              <td className="px-1.5 py-1.5 tabular-nums text-on-secondary sm:px-3">
                                {formatQuantityValue(row.metric_quantity)}{" "}
                                {row.metric_unit}
                              </td>
                              <td className="hidden px-1.5 py-1.5 sm:table-cell sm:px-3">
                                <Badge
                                  variant={
                                    row.is_system ? "secondary" : "default"
                                  }
                                >
                                  {row.is_system
                                    ? t("unit_conversions.system")
                                    : t("unit_conversions.custom")}
                                </Badge>
                              </td>
                              {canWrite && (
                                <td className="px-1.5 py-1.5 sm:px-3">
                                  <div className="flex gap-1">
                                    <Button
                                      type="button"
                                      size="iconSm"
                                      variant="ghost"
                                      onClick={() => startEdit(row)}
                                      className="rounded text-on-muted hover:text-on hover:bg-transparent active:bg-transparent"
                                      aria-label={t(
                                        "unit_conversions.tooltip_edit",
                                      )}
                                      title={t("unit_conversions.tooltip_edit")}
                                    >
                                      <Pencil size={16} />
                                    </Button>
                                    {row.is_system ? (
                                      row.organization_id && (
                                        <Button
                                          type="button"
                                          size="iconSm"
                                          variant="ghost"
                                          onClick={() => handleDelete(row)}
                                          className="rounded text-on-muted hover:text-amber-600 hover:bg-transparent active:bg-transparent"
                                          aria-label={t(
                                            "unit_conversions.tooltip_reset",
                                          )}
                                          title={t(
                                            "unit_conversions.tooltip_reset",
                                          )}
                                        >
                                          <RotateCcw size={16} />
                                        </Button>
                                      )
                                    ) : (
                                      <Button
                                        type="button"
                                        size="iconSm"
                                        variant="ghostDanger"
                                        onClick={() => handleDelete(row)}
                                        className="rounded"
                                        aria-label={t("common:actions.delete")}
                                        title={t("common:actions.delete")}
                                      >
                                        <Trash2 size={16} />
                                      </Button>
                                    )}
                                  </div>
                                </td>
                              )}
                            </>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ))}

      {!isPhone && !isLoading && totalFiltered > 0 && (
        <p className="text-xs text-on-muted text-center">
          {t("unit_conversions.showing", { count: totalFiltered })}
        </p>
      )}

      <ConfirmDialog
        open={deleting !== null}
        variant="danger"
        title={t("unit_conversions.delete_title")}
        message={
          deleting
            ? t("unit_conversions.delete_message", {
                name: deleting.ingredient_name,
                unit: unitLabel(t, deleting.source_unit),
              })
            : ""
        }
        confirmLabel={t("common:actions.delete")}
        errorFallback={t("unit_conversions.error_delete")}
        onConfirm={() => deleteRow(deleting!)}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}

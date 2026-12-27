import { useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";

import {
  Button,
  ConfirmDialog,
  Input,
  NativeSelect,
  QueryResult,
  categoryLabel,
} from "@/module-sdk";

import type { BufferRule, CategoryOption, ModelOption } from "../api/rentals";
import { useDeleteBufferRule } from "../hooks/useRentals";

/** The hours an asset needs around a booking, set per model or category. */
export function BufferRulesSection({
  rules,
  models,
  categories,
  canWrite,
  onSave,
}: {
  rules: UseQueryResult<BufferRule[]>;
  models: ModelOption[];
  categories: CategoryOption[];
  canWrite: boolean;
  onSave: (
    data: {
      model?: string;
      category_id?: string;
      hours_before: number;
      hours_after: number;
    },
    onSaved: () => void,
  ) => void;
}) {
  const { t } = useTranslation("rentals");
  const [target, setTarget] = useState<"model" | "category">("model");
  const [value, setValue] = useState("");
  const [before, setBefore] = useState(0);
  const [after, setAfter] = useState(0);
  const deleteRule = useDeleteBufferRule();
  const [toDelete, setToDelete] = useState<{
    id: string;
    name: string;
  } | null>(null);

  function emptyForm() {
    setTarget("model");
    setValue("");
    setBefore(0);
    setAfter(0);
  }

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-surface-card">
      <h2 className="border-b border-border px-4 py-3.5 text-sm md:text-base font-semibold">
        {t("buffers.title")}
      </h2>
      <p className="px-4 py-2 text-sm text-on-muted">{t("buffers.help")}</p>
      <QueryResult query={rules}>
        {(list) =>
          list.length === 0 ? (
            <p className="px-4 py-2 text-sm text-on-muted">
              {t("buffers.empty")}
            </p>
          ) : (
            list.map((rule) => {
              const ruleName =
                rule.model ??
                categoryLabel(t, rule.category_code, rule.category_name ?? "");
              return (
                <div
                  key={rule.id}
                  className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-2.5"
                >
                  <span className="min-w-0 flex-1 text-sm">{ruleName}</span>
                  <span className="text-sm text-on-secondary">
                    {t("buffers.hours", {
                      before: rule.hours_before,
                      after: rule.hours_after,
                    })}
                  </span>
                  {canWrite ? (
                    <Button
                      type="button"
                      variant="ghostDanger"
                      size="icon"
                      aria-label={t("buffers.deleteNamed", { name: ruleName })}
                      onClick={() =>
                        setToDelete({ id: rule.id, name: ruleName })
                      }
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  ) : null}
                </div>
              );
            })
          )
        }
      </QueryResult>
      {/* The form only writes: the rules above are what there is to read. */}
      {canWrite ? (
        <div className="flex flex-wrap items-end gap-2 border-t border-border px-4 py-3">
          <div className="w-36">
            <NativeSelect
              label={t("buffers.target")}
              value={target}
              onChange={(event) => {
                setTarget(event.target.value as "model" | "category");
                setValue("");
              }}
            >
              <option value="model">{t("buffers.model")}</option>
              <option value="category">{t("buffers.category")}</option>
            </NativeSelect>
          </div>
          {/* A whole row on a phone: a model's name is cut in half a row. */}
          <div className="min-w-0 flex-1 basis-full sm:basis-40">
            <NativeSelect
              label={t("buffers.which")}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            >
              <option value="">
                {target === "model"
                  ? t("form.chooseModel")
                  : t("buffers.chooseCategory")}
              </option>
              {target === "model"
                ? models.map((entry) => (
                    <option key={entry.model} value={entry.model}>
                      {entry.model}
                    </option>
                  ))
                : categories.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {categoryLabel(t, entry.code, entry.name)}
                    </option>
                  ))}
            </NativeSelect>
          </div>
          <div className="w-24">
            <Input
              type="number"
              min={0}
              max={336}
              label={t("buffers.before")}
              value={before}
              onChange={(event) => setBefore(Number(event.target.value))}
            />
          </div>
          <div className="w-24">
            <Input
              type="number"
              min={0}
              max={336}
              label={t("buffers.after")}
              value={after}
              onChange={(event) => setAfter(Number(event.target.value))}
            />
          </div>
          <Button
            type="button"
            variant="outline"
            // Saving over a rule that is not on screen would replace it unseen.
            disabled={!value || rules.data === undefined}
            onClick={() =>
              onSave(
                {
                  model: target === "model" ? value : undefined,
                  category_id: target === "category" ? value : undefined,
                  hours_before: before,
                  hours_after: after,
                },
                emptyForm,
              )
            }
          >
            {t("buffers.save")}
          </Button>
        </div>
      ) : null}
      <ConfirmDialog
        open={toDelete !== null}
        title={t("buffers.delete")}
        message={t("buffers.deleteConfirmMessage", {
          name: toDelete?.name ?? "",
        })}
        confirmLabel={t("buffers.delete")}
        cancelLabel={t("form.cancel")}
        variant="danger"
        errorFallback={t("errors.generic")}
        onConfirm={async () => {
          if (!toDelete) return;
          await deleteRule.mutateAsync(toDelete.id);
          setToDelete(null);
        }}
        onCancel={() => setToDelete(null)}
      />
    </section>
  );
}

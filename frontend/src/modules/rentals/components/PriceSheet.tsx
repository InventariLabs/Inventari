import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";

import {
  ActionMenu,
  Button,
  ChoiceGroup,
  ConfirmDialog,
  DiscardDraftDialog,
  Input,
  NativeSelect,
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
  categoryLabel,
  currencySymbol,
  moneyForInput,
  useDiscardGuard,
} from "@/module-sdk";

import type { CategoryOption, ModelOption, PriceRule } from "../api/rentals";
import { useDeletePriceRule, useSetPriceRule } from "../hooks/useRentals";
import { typedAmount } from "../lib/money";

const RENTAL_FIELDS = ["hour", "day", "extra_day", "week", "month"] as const;
const AMOUNT_FIELDS = [
  ...RENTAL_FIELDS,
  "deposit_amount",
  "deposit_percent",
  "late_fee",
] as const;

const FIELD_LABELS = {
  hour: "prices.fields.hour",
  day: "prices.fields.day",
  extra_day: "prices.fields.extra_day",
  week: "prices.fields.week",
  month: "prices.fields.month",
} as const;

type AmountField = (typeof AMOUNT_FIELDS)[number];
type Draft = Record<AmountField, string>;
type DepositKind = "amount" | "percent";

function draftOf(rule?: PriceRule): Draft {
  return Object.fromEntries(
    AMOUNT_FIELDS.map((field) => [
      field,
      !rule?.[field]
        ? ""
        : field === "deposit_percent"
          ? String(Number(rule[field]))
          : moneyForInput(rule[field]),
    ]),
  ) as Draft;
}

/**
 * One model's or category's price. Choosing a target that already has one edits it,
 * since saving would replace it either way.
 */
export function PriceSheet({
  rule,
  rules,
  currency,
  models,
  categories,
  onClose,
}: {
  rule?: PriceRule;
  rules: PriceRule[];
  currency?: string | null;
  models: ModelOption[];
  categories: CategoryOption[];
  onClose: () => void;
}) {
  const { t } = useTranslation("rentals");
  const [target, setTarget] = useState<"model" | "category">(
    rule?.category_id ? "category" : "model",
  );
  const [value, setValue] = useState(rule?.model ?? rule?.category_id ?? "");
  const [draft, setDraft] = useState(() => draftOf(rule));
  const [kind, setKind] = useState<DepositKind>(
    rule?.deposit_percent ? "percent" : "amount",
  );
  const [touched, setTouched] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const save = useSetPriceRule();
  const remove = useDeletePriceRule();
  const discard = useDiscardGuard(touched, onClose, t("prices.sheetTitle"));

  const existing = rules.find((entry) =>
    target === "model" ? entry.model === value : entry.category_id === value,
  );
  const unused = kind === "amount" ? "deposit_percent" : "deposit_amount";
  const parsed = Object.fromEntries(
    AMOUNT_FIELDS.map((field) => [
      field,
      field === unused ? null : typedAmount(draft[field]),
    ]),
  ) as Record<AmountField, string | null | undefined>;
  const readable = AMOUNT_FIELDS.every((field) => parsed[field] !== undefined);

  function choose(nextTarget: "model" | "category", next: string) {
    setTarget(nextTarget);
    setValue(next);
    const found = rules.find((entry) =>
      nextTarget === "model"
        ? entry.model === next
        : entry.category_id === next,
    );
    if (found) {
      setDraft(draftOf(found));
      setKind(found.deposit_percent ? "percent" : "amount");
    }
  }

  function submit() {
    save.mutate(
      {
        model: target === "model" ? value : null,
        category_id: target === "category" ? value : null,
        ...parsed,
      },
      { onSuccess: onClose },
    );
  }

  const field = (name: AmountField, label: string, suffix: string) => (
    <Input
      label={label}
      inputMode="decimal"
      suffix={suffix}
      className="text-right tabular-nums"
      value={draft[name]}
      error={parsed[name] === undefined ? t("prices.notAnAmount") : undefined}
      onChange={(event) => {
        setTouched(true);
        setDraft((current) => ({ ...current, [name]: event.target.value }));
      }}
    />
  );
  const symbol = currencySymbol(currency);

  return (
    <Sheet
      open
      onClose={discard.requestClose}
      maxWidth="2xl"
      aria-label={t("prices.sheetTitle")}
    >
      <SheetHeader
        title={t("prices.sheetTitle")}
        onClose={discard.requestClose}
      >
        {/* Deleting acts on the price, not on this edit: not in the footer. */}
        {existing ? (
          <ActionMenu
            triggerClassName="ml-auto"
            label={t("common:a11y.actionsNamed", {
              name: t("prices.sheetTitle"),
            })}
            layer="modal"
            actions={[
              {
                id: "delete",
                label: t("prices.delete"),
                icon: <Trash2 size={16} />,
                destructive: true,
                onSelect: () => setConfirmDelete(true),
              },
            ]}
          />
        ) : null}
      </SheetHeader>
      <SheetBody className="p-5">
        <div className="flex flex-col gap-4">
          <div className="field-row grid grid-cols-1 gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
            <NativeSelect
              label={t("buffers.target")}
              value={target}
              disabled={Boolean(rule)}
              onChange={(event) =>
                choose(event.target.value as "model" | "category", "")
              }
            >
              <option value="model">{t("buffers.model")}</option>
              <option value="category">{t("buffers.category")}</option>
            </NativeSelect>
            <NativeSelect
              label={t("buffers.which")}
              value={value}
              disabled={Boolean(rule)}
              onChange={(event) => choose(target, event.target.value)}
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
              {/* A price can outlive the last unit of its model. */}
              {rule?.model && !models.some((m) => m.model === rule.model) ? (
                <option value={rule.model}>{rule.model}</option>
              ) : null}
            </NativeSelect>
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-semibold">
              {t("prices.rental")}
            </legend>
            <div className="field-row grid grid-cols-2 gap-3 sm:grid-cols-3">
              {RENTAL_FIELDS.map((name) => (
                <div key={name}>
                  {field(name, t(FIELD_LABELS[name]), symbol)}
                </div>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-col gap-2">
            <ChoiceGroup
              label={t("prices.deposit")}
              options={[
                { id: "amount", label: t("prices.depositAmount") },
                { id: "percent", label: t("prices.depositPercent") },
              ]}
              value={kind}
              onChange={(next) => {
                setTouched(true);
                setKind(next as DepositKind);
              }}
            />
            <div className="sm:w-1/3">
              {kind === "amount"
                ? field("deposit_amount", t("prices.depositAmountOf"), symbol)
                : field("deposit_percent", t("prices.depositPercentOf"), "%")}
            </div>
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-semibold">
              {t("prices.lateness")}
            </legend>
            <div className="sm:w-1/3">
              {field("late_fee", t("prices.fields.late_fee"), symbol)}
            </div>
          </fieldset>
        </div>
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button
            type="button"
            variant="outline"
            onClick={discard.requestClose}
          >
            {t("form.cancel")}
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={!value || !readable}
            isLoading={save.isPending}
            onClick={submit}
          >
            {t("prices.save")}
          </Button>
        </SheetActions>
      </SheetFooter>
      <DiscardDraftDialog {...discard.dialogProps} />
      <ConfirmDialog
        open={confirmDelete}
        title={t("prices.delete")}
        message={t("prices.deleteConfirm")}
        confirmLabel={t("prices.delete")}
        cancelLabel={t("form.cancel")}
        variant="danger"
        errorFallback={t("errors.generic")}
        onConfirm={async () => {
          if (!existing) return;
          await remove.mutateAsync(existing.id);
          onClose();
        }}
        onCancel={() => setConfirmDelete(false)}
      />
    </Sheet>
  );
}

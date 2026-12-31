import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  Button,
  PhoneList,
  PhoneListRow,
  QueryResult,
  Table,
  TableOrCards,
  Th,
  categoryLabel,
  currencySymbol,
} from "@/module-sdk";

import type {
  CategoryOption,
  ModelOption,
  PriceList,
  PriceRule,
} from "../api/rentals";
import { usePriceList } from "../hooks/useRentals";
import { plainAmount } from "../lib/money";
import { PriceSheet } from "./PriceSheet";

const COLUMNS = ["hour", "day", "extra_day", "week", "month"] as const;
const COLUMN_HEADS = {
  hour: "prices.columns.hour",
  day: "prices.columns.day",
  extra_day: "prices.columns.extra_day",
  week: "prices.columns.week",
  month: "prices.columns.month",
} as const;
const SHORT_NAMES = {
  hour: "prices.short.hour",
  day: "prices.short.day",
  extra_day: "prices.short.extra_day",
  week: "prices.short.week",
  month: "prices.short.month",
} as const;

/** What renting costs, set per model or category. */
export function PriceListSection({
  models,
  categories,
  canWrite,
}: {
  models: ModelOption[];
  categories: CategoryOption[];
  canWrite: boolean;
}) {
  const { t } = useTranslation("rentals");
  const prices = usePriceList();
  // `null` is closed; a sheet for no rule in particular is a new price.
  const [editing, setEditing] = useState<{ rule?: PriceRule } | null>(null);

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-surface-card">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2">
        <h2 className="m-0 py-1.5 text-sm md:text-base font-semibold">
          {t("prices.title")}
        </h2>
        {canWrite ? (
          <Button
            type="button"
            variant="primary"
            // A new price over one that is not on screen would replace it unseen.
            disabled={prices.data === undefined}
            onClick={() => setEditing({})}
          >
            {t("prices.add")}
          </Button>
        ) : null}
      </div>
      <QueryResult query={prices}>
        {(list) =>
          list.rules.length === 0 ? (
            <p className="m-0 px-4 py-3 text-sm text-on-muted">
              {t("prices.empty")}
            </p>
          ) : (
            <PriceRows
              list={list}
              onEdit={canWrite ? (rule) => setEditing({ rule }) : undefined}
            />
          )
        }
      </QueryResult>
      {editing && prices.data ? (
        <PriceSheet
          rule={editing.rule}
          rules={prices.data.rules}
          currency={prices.data.currency}
          models={models}
          categories={categories}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </section>
  );
}

function PriceRows({
  list,
  onEdit,
}: {
  list: PriceList;
  onEdit?: (rule: PriceRule) => void;
}) {
  const { t, i18n } = useTranslation("rentals");
  const amount = (value: string | null | undefined) =>
    value ? plainAmount(value, i18n.language) : "–";
  const nameOf = (rule: PriceRule) =>
    rule.model ??
    categoryLabel(t, rule.category_code, rule.category_name ?? "");
  const deposit = (rule: PriceRule) =>
    rule.deposit_percent
      ? t("prices.percentOfPrice", { percent: Number(rule.deposit_percent) })
      : amount(rule.deposit_amount);
  const categoryMark = (rule: PriceRule) =>
    rule.model ? null : (
      <span className="ml-1 text-xs text-on-muted">
        {t("prices.categoryMark")}
      </span>
    );
  const phoneLine = (rule: PriceRule) => {
    const parts: string[] = COLUMNS.flatMap((column) =>
      rule[column] ? [`${t(SHORT_NAMES[column])} ${amount(rule[column])}`] : [],
    );
    if (rule.deposit_amount || rule.deposit_percent) {
      const value = rule.deposit_percent
        ? `${Number(rule.deposit_percent)}%`
        : amount(rule.deposit_amount);
      parts.push(`${t("prices.short.deposit")} ${value}`);
    }
    if (rule.late_fee) {
      parts.push(`${t("prices.short.late_fee")} ${amount(rule.late_fee)}`);
    }
    return parts.join(" · ");
  };
  const heads = [
    ...COLUMNS.map((column) => t(COLUMN_HEADS[column])),
    t("prices.columns.deposit"),
    t("prices.columns.late_fee"),
  ];

  return (
    <>
      <TableOrCards
        below="lg"
        cards={
          <PhoneList
            aria-label={t("prices.title")}
            className="rounded-none border-0"
          >
            {list.rules.map((rule) => (
              <PhoneListRow
                key={rule.id}
                titleAs="h3"
                title={
                  <>
                    {nameOf(rule)}
                    {categoryMark(rule)}
                  </>
                }
                onOpen={onEdit ? () => onEdit(rule) : undefined}
              >
                {phoneLine(rule)}
              </PhoneListRow>
            ))}
          </PhoneList>
        }
        table={
          <Table caption={t("prices.title")}>
            <thead>
              <tr>
                <Th>{t("prices.columns.name")}</Th>
                {heads.map((head) => (
                  <Th key={head} className="text-right">
                    {head}
                  </Th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.rules.map((rule) => (
                <tr key={rule.id} className="border-b border-border">
                  <td className="px-4 py-2">
                    {onEdit ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="contentSm"
                        className="min-h-touch justify-start px-0 text-left text-sm font-medium text-on"
                        onClick={() => onEdit(rule)}
                      >
                        {nameOf(rule)}
                      </Button>
                    ) : (
                      nameOf(rule)
                    )}
                    {categoryMark(rule)}
                  </td>
                  {[
                    ...COLUMNS.map((column) => amount(rule[column])),
                    deposit(rule),
                    amount(rule.late_fee),
                  ].map((value, index) => (
                    <td
                      key={heads[index]}
                      className="whitespace-nowrap px-4 py-2 text-right tabular-nums"
                    >
                      {value}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </Table>
        }
      />
      {list.currency ? (
        <p className="m-0 px-4 py-2 text-xs text-on-muted">
          {t("prices.currencyNote", {
            currency: currencySymbol(list.currency),
          })}
        </p>
      ) : null}
    </>
  );
}

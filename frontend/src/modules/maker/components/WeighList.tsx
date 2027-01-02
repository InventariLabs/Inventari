import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { unitLabel } from "@/lib/i18nHelpers";
import { Checkbox, cn } from "@/module-sdk";
import { decimalForInput } from "@/utils/formatters";
import { IngredientRow } from "@/modules/maker/components/IngredientRow";
import {
  UsedConfirmation,
  usedChange,
} from "@/modules/maker/components/UsedIngredientsFields";
import { heldText } from "@/modules/maker/lib/heldText";
import { quantityText } from "@/modules/maker/lib/quantityText";
import { readableQty } from "@/modules/maker/lib/readableQty";
import { parseUsed } from "@/modules/maker/lib/usedIngredients";
import type { StartForm } from "@/modules/maker/hooks/useStartForm";
import type { ProductionPreviewResponse } from "@/modules/maker/types/maker";

/** What the preview says about one ingredient of the run. */
type Found = NonNullable<ProductionPreviewResponse["ingredients"]>[number];

/** One line to weigh out, and how it is corrected where it can be. */
interface WeighLine {
  id: string;
  name: string;
  /** The figure to weigh, with its unit. */
  shown: string;
  /** What the records say about it, when they do not cover it. */
  short: string | null;
  editor: (() => ReactNode) | null;
}

/**
 * "You have 60 g", "none in stock", what is on hold, or a unit the records
 * cannot compare.
 */
function shortageWords(
  t: TFunction<"maker">,
  found: Found | undefined,
): string | null {
  if (!found) return null;
  if (found.shortage === null) return t("start.unitMismatch");
  if (!(Number(found.shortage) > 0)) return null;
  const held = heldText(t, found);
  if (!(Number(found.available) > 0)) return held ?? t("start.noneInStock");
  const shown = readableQty(
    found.available,
    found.convertible ? found.uom_symbol : found.available_uom_symbol,
  );
  const have = t("start.youHave", {
    quantity: quantityText(t, shown.qty, shown.symbol),
  });
  return held ? `${have} · ${held}` : have;
}

function amountText(
  t: TFunction<"maker">,
  qty: string | number,
  symbol: string | null | undefined,
): string {
  if (qty === "") return "—";
  const shown = readableQty(qty, symbol);
  return quantityText(t, shown.qty, shown.symbol);
}

/** What goes in beside the main ingredient, as typed or in proportion. */
function statedLines(
  t: TFunction<"maker">,
  form: StartForm,
  found: Map<string, Found>,
): WeighLine[] {
  const run = form.ingredients;
  return run.rows
    .filter((row) => !row.isBase)
    .map((row) => {
      const id = row.line.template_id;
      const unit =
        (row.line.unit_options ?? []).find((each) => each.id === row.uomId)
          ?.symbol ?? row.line.uom_symbol;
      const name = row.line.group_name
        ? t("fromIngredients.classLabel", {
            group: row.line.group_name,
            name: row.product?.name ?? row.line.name,
          })
        : row.line.name;
      return {
        id,
        name,
        shown: amountText(t, row.qty, unit),
        short: shortageWords(t, found.get(row.product?.id ?? id)),
        editor: () => (
          <IngredientRow row={row} run={run} canFollow={row.edited} />
        ),
      };
    });
}

/**
 * The ingredients of a run sized by its output: what the run takes, open to
 * the amount really used unless the recipe refuses a difference.
 */
function takenLines(
  t: TFunction<"maker">,
  form: StartForm,
  ingredients: Found[],
): WeighLine[] {
  const { used } = form;
  return ingredients.map((ingredient) => {
    const id = ingredient.child_template_id;
    const name = ingredient.child_template_name ?? t("create.needs.unnamed");
    const row = used.rows.find((each) => each.templateId === id);
    const short = shortageWords(t, ingredient);
    if (!row || used.rule === "BLOCK") {
      const shown = amountText(t, ingredient.needed, ingredient.uom_symbol);
      return { id, name, shown, short, editor: null };
    }
    const typed = used.values[id];
    const value = typed ?? decimalForInput(row.taken, 4);
    return {
      id,
      name,
      shown: quantityText(t, parseUsed(typed) ?? row.taken, row.unit),
      short,
      editor: () => (
        <div className="space-y-1">
          <Input
            aria-label={name}
            inputMode="decimal"
            wrapperClassName="max-w-60"
            suffix={unitLabel(t, row.unit) || undefined}
            value={value}
            onChange={(e) => used.setValue(id, e.target.value)}
            error={
              typed !== undefined && parseUsed(typed) === null
                ? t("used.invalid")
                : undefined
            }
            data-testid={`maker-used-${id}`}
          />
          {typed !== undefined && (
            <Button
              variant="link"
              size="sm"
              aria-label={t("fromIngredients.followNamed", { name })}
              onClick={() => used.carry({ [id]: null })}
              data-testid={`maker-used-follow-${id}`}
            >
              {t("fromIngredients.follow")}
            </Button>
          )}
        </div>
      ),
    };
  });
}

/**
 * "Weigh out": every ingredient with a box to tick while it goes on the table.
 * Pressing an amount corrects it to what was really put in.
 */
export function WeighList({ form }: { form: StartForm }) {
  const { t } = useTranslation("maker");
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<string | null>(null);
  const ingredients = form.preview.data?.ingredients ?? [];
  const found = new Map(
    ingredients.map((each) => [each.child_template_id, each]),
  );
  const lines =
    form.source === "ingredients"
      ? statedLines(t, form, found)
      : takenLines(t, form, ingredients);
  if (lines.length === 0) return null;

  function tick(id: string, done: boolean) {
    setTicked((now) => {
      const next = new Set(now);
      if (done) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  return (
    <section
      className="space-y-2"
      aria-labelledby="maker-weigh-title"
      data-testid="maker-weigh-list"
    >
      <h3 id="maker-weigh-title" className="text-sm font-semibold text-on">
        {t("start.weighOut")}
      </h3>
      {form.source === "output" && form.used.rule === "BLOCK" && (
        <p className="text-xs text-on-muted">{t("used.blocked")}</p>
      )}
      <ul className="divide-y divide-border">
        {lines.map((line) => (
          <li
            key={line.id}
            className="py-1"
            data-testid={`maker-weigh-${line.id}`}
          >
            <div className="flex min-h-control-lg flex-wrap items-center gap-x-3">
              <Checkbox
                touchTarget
                aria-label={t("start.weighed", { name: line.name })}
                checked={ticked.has(line.id)}
                onChange={(e) => tick(line.id, e.target.checked)}
              />
              <span className="min-w-20 shrink-0 whitespace-nowrap text-right font-semibold tabular-nums text-on">
                {line.editor ? (
                  <Button
                    variant="link"
                    size="sm"
                    className="font-semibold"
                    aria-expanded={editing === line.id}
                    aria-label={t("start.correct", {
                      name: line.name,
                      quantity: line.shown,
                    })}
                    onClick={() =>
                      setEditing(editing === line.id ? null : line.id)
                    }
                    data-testid={`maker-weigh-amount-${line.id}`}
                  >
                    {line.shown}
                  </Button>
                ) : (
                  line.shown
                )}
              </span>
              <span
                className={cn(
                  "min-w-0 flex-1 text-sm [overflow-wrap:anywhere]",
                  ticked.has(line.id) ? "text-on-muted" : "text-on",
                )}
              >
                {line.name}
              </span>
              {/* On a narrow screen what is short goes under the line. */}
              {line.short && (
                <span className="max-sm:basis-full max-sm:pl-8">
                  <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-on-warning">
                    {line.short}
                  </span>
                </span>
              )}
            </div>
            {editing === line.id && (
              <div className="pb-2 pl-8">{line.editor?.()}</div>
            )}
          </li>
        ))}
      </ul>
      {form.used.differences.length > 0 && form.used.rule === "WARN" && (
        <div className="space-y-1" data-testid="maker-used-warning">
          <p className="text-sm text-on-warning">{t("used.warning")}</p>
          <ul className="list-disc space-y-1 pl-5 text-sm text-on-warning">
            {form.used.differences.map(({ row, used: qty }) => (
              <li key={row.templateId}>
                {t("used.warningLine", {
                  name: row.name,
                  taken: quantityText(t, row.taken, row.unit),
                  used: quantityText(t, qty, row.unit),
                  change: usedChange(t, row, qty),
                })}
              </li>
            ))}
          </ul>
          <UsedConfirmation used={form.used} />
        </div>
      )}
    </section>
  );
}

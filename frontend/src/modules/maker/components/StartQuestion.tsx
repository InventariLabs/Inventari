import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { InlineQueryError, QueryFailure } from "@/components/ui/QueryResult";
import {
  extractApiError,
  extractApiErrorCode,
  isServerRefusal,
} from "@/lib/errors";
import { unitLabel } from "@/lib/i18nHelpers";
import { QUANTITY_STEP } from "@/module-sdk";
import { Estimate } from "@/modules/maker/components/IngredientParts";
import { IngredientRow } from "@/modules/maker/components/IngredientRow";
import type { StartForm } from "@/modules/maker/hooks/useStartForm";
import type { StatedRow } from "@/modules/maker/hooks/useIngredientRun";

/** What the first question reads and writes of the start. */
export type QuestionForm = Pick<
  StartForm,
  | "source"
  | "setSource"
  | "kind"
  | "weighed"
  | "canAskMain"
  | "ingredients"
  | "qty"
  | "setQty"
  | "unit"
  | "cameOut"
  | "setCameOut"
>;

/** The one thing the page asks first. */
export function startQuestion(
  t: TFunction<"maker">,
  form: QuestionForm,
): string {
  if (form.source === "ingredients") {
    const base = form.ingredients.rows.filter((row) => row.isBase);
    return base.length === 1
      ? t("start.haveNamed", { name: base[0].line.name })
      : t("start.have");
  }
  if (form.kind === "made") return t("start.cameOut");
  return form.weighed ? t("start.want") : t("start.howMany");
}

/**
 * The figure that answers the question, with what comes of it: what will come
 * out of what there is, and the way to ask the other way round.
 */
export function StartQuestion({
  form,
  overproduction,
}: {
  form: QuestionForm;
  /** The question a finished run that gave more than it could asks. */
  overproduction: ReactNode;
}) {
  const { t } = useTranslation("maker");
  return (
    <div className="space-y-3">
      {form.source === "ingredients" ? (
        <FromIngredients form={form} />
      ) : (
        <Input
          type="number"
          inputMode="decimal"
          step="any"
          min="0"
          wrapperClassName="md:max-w-60"
          aria-label={startQuestion(t, form)}
          suffix={unitLabel(t, form.unit) || undefined}
          value={form.qty}
          onChange={(e) => form.setQty(e.target.value)}
          onFocus={(e) => e.target.select()}
          data-testid="maker-create-qty-input"
        />
      )}
      {form.source === "ingredients" && form.kind === "made" && (
        <Input
          type="number"
          inputMode="decimal"
          step="any"
          min="0"
          wrapperClassName="md:max-w-60"
          label={t("start.cameOut")}
          suffix={unitLabel(t, form.unit) || undefined}
          value={form.cameOut}
          onChange={(e) => form.setCameOut(e.target.value)}
          data-testid="maker-create-came-out"
        />
      )}
      {overproduction}
      {form.canAskMain && (
        <Button
          variant="link"
          size="sm"
          onClick={() =>
            form.setSource(
              form.source === "ingredients" ? "output" : "ingredients",
            )
          }
          data-testid="maker-create-ask-other"
        >
          {form.source === "ingredients"
            ? t("start.askOutput")
            : t("start.askMain")}
        </Button>
      )}
    </div>
  );
}

/** A lone main ingredient in its own unit is one large field. */
function plain(row: StatedRow): boolean {
  return !row.line.group_name && (row.line.unit_options ?? []).length <= 1;
}

/**
 * The main ingredient, or one per class, and what will come out of everything
 * that goes in.
 */
function FromIngredients({ form }: { form: QuestionForm }) {
  const { t } = useTranslation("maker");
  const run = form.ingredients;
  if (run.error) {
    if (extractApiErrorCode(run.error) === "PRODUCTION_NO_RECIPE") return null;
    return isServerRefusal(run.error) ? (
      <QueryFailure
        error={run.error}
        message={extractApiError(run.error, t("preview.loadFailed"))}
      />
    ) : (
      <QueryFailure error={run.error} onRetry={run.retry} />
    );
  }
  const base = run.rows.filter((row) => row.isBase);
  // The only base line typed is what the whole run is counted from; with others
  // typed too, it can go back to following them.
  const baseTyped = base.filter((row) => row.edited).length;
  const single = base.length === 1 && plain(base[0]) ? base[0] : null;
  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center">
        {single ? (
          <Input
            type="number"
            inputMode="decimal"
            step={QUANTITY_STEP}
            min="0"
            wrapperClassName="md:max-w-60"
            aria-label={startQuestion(t, form)}
            suffix={unitLabel(t, single.line.uom_symbol) || undefined}
            value={single.qty}
            onChange={(e) =>
              run.setQty(single.line.template_id, e.target.value)
            }
            onFocus={(e) => e.target.select()}
            data-testid={`maker-ingredient-qty-${single.line.template_id}`}
          />
        ) : (
          <div className="w-full space-y-3">
            {base.map((row) => (
              <IngredientRow
                key={row.line.template_id}
                row={row}
                run={run}
                canFollow={row.edited && baseTyped > 1}
              />
            ))}
          </div>
        )}
        <div role="status" data-testid="maker-run-estimate">
          {run.estimate && (
            <div className="space-y-1">
              <Estimate
                brief
                estimate={run.estimate}
                onUseLimiting={() => run.setMethod("LIMITING")}
              />
            </div>
          )}
        </div>
      </div>
      {run.estimateError ? (
        <InlineQueryError error={run.estimateError} onRetry={run.retry} />
      ) : null}
    </div>
  );
}

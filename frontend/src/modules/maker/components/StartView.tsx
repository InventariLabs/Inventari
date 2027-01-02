import { useTranslation } from "react-i18next";
import { DateInput } from "@/components/ui/DateInput";
import { Button } from "@/components/ui/Button";
import { InlineQueryError, QueryFailure } from "@/components/ui/QueryResult";
import { extractApiError, isServerRefusal } from "@/lib/errors";
import { ActionBar, useFormGuard, useLocationOffer } from "@/module-sdk";
import { EmptyBomNotice } from "@/modules/maker/components/EmptyBomNotice";
import { MissingRecipeNotice } from "@/modules/maker/components/MissingRecipeNotice";
import { OutputLocationField } from "@/modules/maker/components/OutputLocationField";
import { useOverproductionGuard } from "@/modules/maker/components/OverproductionGuard";
import { PastDayNote } from "@/modules/maker/components/PastDayNote";
import { ShortageModal } from "@/modules/maker/components/ShortageModal";
import { StartMore } from "@/modules/maker/components/StartMore";
import {
  StartQuestion,
  startQuestion,
} from "@/modules/maker/components/StartQuestion";
import { StartShortageCard } from "@/modules/maker/components/StartShortageCard";
import {
  StepCard,
  StepItem,
  StepLine,
} from "@/modules/maker/components/StepLine";
import { StepsAhead } from "@/modules/maker/components/StepsAhead";
import { WeighList } from "@/modules/maker/components/WeighList";
import {
  useStartSubmit,
  type ShortageState,
} from "@/modules/maker/hooks/useStartSubmit";
import type { StartForm, StartKind } from "@/modules/maker/hooks/useStartForm";

const SUBMIT_LABEL = {
  started: "start.start",
  planned: "start.plan",
  made: "start.saveMade",
} as const satisfies Record<StartKind, string>;

/**
 * The first step of making something, open, with the steps that follow it: what
 * there is, what to weigh out, and the day it starts.
 */
export function StartView({
  form,
  locations,
  onAlreadyMade,
}: {
  form: StartForm;
  locations: ReturnType<typeof useLocationOffer>;
  /** A saved plan records a finished run in its own dialog. */
  onAlreadyMade?: () => void;
}) {
  const { t } = useTranslation("maker");
  const { submit, isSaving, shortageState, setShortageState } =
    useStartSubmit(form);
  // A run recorded as made from its ingredients closes in this one step, so the
  // closing's question is asked here too.
  const estimate = form.ingredients.estimate;
  const overproduction = useOverproductionGuard(
    {
      planned_qty: estimate?.planned_qty ?? null,
      output_uom_symbol: estimate?.output_uom_symbol ?? null,
      fromIngredients: true,
      put_in_qty: estimate?.put_in_qty ?? null,
    },
    form.kind === "made" && form.source === "ingredients" ? form.cameOut : "",
  );
  useFormGuard(form.dirty && !isSaving, t("create.guardName"));
  const product = {
    product_template_id: form.request.output_template_id,
    name: form.request.name,
    sku: null,
    barcode: null,
    brand: null,
    uom_id: null,
    uom_symbol: form.unit,
    image_url: null,
    is_stub: false,
  };

  if (form.noRecipe) return <MissingRecipeNotice product={product} />;
  if (form.recipeError) return <RecipeUnread form={form} />;

  // A saved run keeps the place it was saved with.
  const locationField = form.order ? null : (
    <OutputLocationField
      locations={locations}
      value={form.storageId}
      onChange={form.setStorageId}
    />
  );
  return (
    <div className="grid grid-cols-1 items-start gap-4 md:gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <StepLine aria-label={t("start.steps")}>
        <StepItem state="current" number={1}>
          <StepCard
            title={startQuestion(t, form)}
            footer={
              <StartFooter
                form={form}
                saving={isSaving}
                blocked={overproduction.blocked}
                onSubmit={() => submit()}
                onAlreadyMade={onAlreadyMade}
              />
            }
            data-testid="maker-start-card"
          >
            {form.emptyRecipe && <EmptyBomNotice recipeId={form.recipeId} />}
            <StartQuestion form={form} overproduction={overproduction.notice} />
            {!form.storageDefaulted && locationField}
            <WeighList form={form} />
            <PreviewUnread form={form} />
            <StartMore
              form={form}
              product={product}
              locationField={form.storageDefaulted ? locationField : null}
            />
          </StepCard>
        </StepItem>
        <StepsAhead
          recipeId={form.recipeId}
          day={form.kind === "made" ? form.today : form.day}
          today={form.today}
          unit={form.unit}
        />
      </StepLine>
      <aside>
        <StartShortageCard form={form} />
      </aside>
      {shortageState && (
        <ShortageQuestion
          state={shortageState}
          onCreate={() => {
            setShortageState(null);
            submit(true);
          }}
          onCancel={() => setShortageState(null)}
        />
      )}
    </div>
  );
}

/** Without its recipe the question would ask for a run of nothing. */
function RecipeUnread({ form }: { form: StartForm }) {
  const { t } = useTranslation("maker");
  const error = form.recipeError;
  const failed = t("bomDetail.loadFailed");
  return isServerRefusal(error) ? (
    <QueryFailure error={error} message={extractApiError(error, failed)} />
  ) : (
    <QueryFailure error={error} message={failed} onRetry={form.retryRecipe} />
  );
}

/** Why what the run takes and costs is not shown, and asking again. */
function PreviewUnread({ form }: { form: StartForm }) {
  const { t } = useTranslation("maker");
  const { error, refetch } = form.preview;
  if (!error) return null;
  return (
    <InlineQueryError
      error={error}
      message={extractApiError(error, t("start.previewFailed"))}
      onRetry={isServerRefusal(error) ? undefined : () => void refetch()}
    />
  );
}

/** A plan refused for what is short: made all the same, or not at all. */
function ShortageQuestion({
  state,
  onCreate,
  onCancel,
}: {
  state: ShortageState;
  onCreate: () => void;
  onCancel: () => void;
}) {
  const warns = state.variant === "warning";
  return (
    <ShortageModal
      open
      variant={state.variant}
      shortages={state.shortages}
      canConfirm={warns}
      onConfirm={warns ? onCreate : undefined}
      onCancel={onCancel}
    />
  );
}

/** Whether what the page holds cannot be saved yet, beyond a missing figure. */
function isBlocked(form: StartForm): boolean {
  // A plan already saved as it stands has nothing to save.
  if (form.kind === "planned") {
    return form.order !== undefined && !form.changed.any;
  }
  // With no preview nothing says what to weigh out.
  return (
    (Boolean(form.preview.error) && !form.preview.data) ||
    form.settling ||
    form.used.invalid ||
    form.used.blocked ||
    form.batches.short.size > 0
  );
}

/** The day it starts and the button that saves it. */
function StartFooter({
  form,
  saving,
  blocked,
  onSubmit,
  onAlreadyMade,
}: {
  form: StartForm;
  saving: boolean;
  /** A question above waits for its answer. */
  blocked: boolean;
  onSubmit: () => void;
  onAlreadyMade?: () => void;
}) {
  const { t } = useTranslation("maker");
  return (
    <>
      <StartDay form={form} />
      <div className="ml-auto flex flex-wrap items-center justify-end gap-3 max-md:w-full">
        {form.missing && (
          <p
            id="maker-create-submit-reason"
            className="text-sm text-on-secondary"
          >
            {form.missing}
          </p>
        )}
        {form.canTakeStock && (
          <Button
            variant="link"
            size="sm"
            onClick={
              onAlreadyMade ?? (() => form.setMade(form.kind !== "made"))
            }
            data-testid={
              form.order
                ? "maker-detail-complete-button"
                : "maker-create-made-toggle"
            }
          >
            {form.kind === "made" ? t("start.notYet") : t("start.alreadyMade")}
          </Button>
        )}
        <ActionBar
          inline
          next={{
            label: t(SUBMIT_LABEL[form.kind]),
            onClick: onSubmit,
            disabled:
              form.missing !== null || saving || blocked || isBlocked(form),
            isLoading: saving,
            testId: submitTestId(form),
            describedBy: form.missing
              ? "maker-create-submit-reason"
              : undefined,
          }}
        />
      </div>
    </>
  );
}

function submitTestId(form: StartForm): string {
  if (!form.order) return "maker-create-submit-button";
  return form.kind === "planned"
    ? "maker-detail-plan-button"
    : "maker-detail-start-button";
}

/** "Starting": today starts the run, a later day plans it. */
function StartDay({ form }: { form: StartForm }) {
  const { t } = useTranslation("maker");
  // A finished run is dated by its recording.
  if (form.kind === "made") return null;
  return (
    <>
      <DateInput
        id="maker-create-day"
        label={t("start.day")}
        value={form.day}
        onChange={(day) => form.setDay(day || form.today)}
        wrapperClassName="max-md:w-full md:w-56"
      />
      {/* Its own line, so the date and the buttons stay on one. */}
      <div className="w-full empty:hidden md:order-last">
        {form.kind === "started" && <PastDayNote day={form.day} />}
      </div>
    </>
  );
}

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { DateInput } from "@/components/ui/DateInput";
import { Input } from "@/components/ui/Input";
import { extractApiError } from "@/lib/errors";
import { ActionBar, useFormGuard } from "@/module-sdk";
import { typedDecimal } from "@/utils/formatters";
import { MarkdownView } from "@/modules/shared/components/MarkdownView";
import { StepCard } from "@/modules/maker/components/StepLine";
import { useTickStep } from "@/modules/maker/hooks/useProduction";
import { dayWords, momentWords } from "@/modules/maker/lib/momentWords";
import { formatDuration } from "@/modules/maker/lib/duration";
import {
  runSchedule,
  waitEnd,
  type Moment,
} from "@/modules/maker/lib/runSchedule";
import { useOrgNow } from "@/modules/maker/hooks/useOrgNow";
import type { ProductionOrder } from "@/modules/maker/types/maker";

type Step = NonNullable<ProductionOrder["steps"]>[number];

/** The weight as the field shows it: kilograms, from the grams kept. */
const inKilograms = (grams: Step["weight_g"]) =>
  grams == null ? "" : String(Number(grams) / 1000);

const capitalized = (words: string, locale: string) =>
  words.charAt(0).toLocaleUpperCase(locale) + words.slice(1);

/**
 * What an open step says about waiting: an earlier wait not passed yet, else
 * the one this step starts, counted from doing it now.
 */
function useWaitSentence(
  step: Step,
  waitsUntil: Moment | null,
  now: Moment,
): string | null {
  const { t, i18n } = useTranslation("maker");
  if (step.done_on) return null;
  const words = (moment: Moment) =>
    momentWords(t, moment, now.day, i18n.language, true);
  if (waitsUntil) {
    return t("making.waitsUntil", { until: words(waitsUntil) });
  }
  const wait = Number(step.wait_minutes ?? 0);
  if (wait <= 0) return null;
  const work = Number(step.minutes ?? 0);
  const through = runSchedule([{ minutes: work + wait }], now).finish;
  const end = through.time
    ? through
    : waitEnd({ done_on: now.day, wait_minutes: work + wait });
  return t("making.thenWaits", {
    duration: formatDuration(t, wait),
    until: words(end ?? through),
  });
}

/** When the step was done and what the run weighed, as typed. */
function useStepFields(step: Step, today: string, opened: string) {
  const [typedDay, setDay] = useState<string | null>(null);
  const [typedTime, setTime] = useState<string | null>(null);
  const [typedWeight, setWeight] = useState<string | null>(null);
  const savedTime = step.done_time?.slice(0, 5) ?? "";
  const weightText = typedWeight ?? inKilograms(step.weight_g);
  const kilograms = typedDecimal(weightText);
  return {
    day: typedDay ?? step.done_on ?? today,
    setDay,
    time: typedTime ?? (step.done_on ? savedTime : opened),
    setTime,
    weightText,
    setWeight,
    kilograms,
    weightWrong: kilograms.trim() !== "" && !(Number(kilograms) > 0),
    /** A weight was typed here and not yet saved. */
    weighed: typedWeight !== null,
  };
}

function useSaveStep(orderId: string, index: number, onSaved: () => void) {
  const { t } = useTranslation("maker");
  const tick = useTickStep();
  return {
    isPending: tick.isPending,
    save: (step: Parameters<typeof tick.mutate>[0]["step"]) =>
      tick.mutate(
        { orderId, index, step },
        {
          onSuccess: onSaved,
          onError: (err) =>
            toast.error(extractApiError(err, t("progress.stepFailed"))),
        },
      ),
  };
}

/**
 * One step of a run, open: what it asks, when it was done (now, unless said
 * otherwise), what the run weighs then for those who weigh it, and "Done".
 * A step already done opens the same way, to correct or to take back.
 */
export function StepAtWork({
  order,
  index,
  waitsUntil,
  canWrite,
  onSaved,
}: {
  order: ProductionOrder;
  index: number;
  /** An earlier step's wait that has not passed yet. */
  waitsUntil: Moment | null;
  canWrite: boolean;
  onSaved: () => void;
}) {
  const { t, i18n } = useTranslation("maker");
  const step = (order.steps ?? [])[index];
  const done = Boolean(step.done_on);
  const [openedAt] = useState(() => new Date());
  const opened = useOrgNow(openedAt);
  const today = opened.day;
  const fields = useStepFields(step, today, opened.time ?? "");
  const tick = useSaveStep(order.id, index, onSaved);

  function markDone() {
    const kilograms = fields.kilograms.trim();
    tick.save({
      done_on: fields.day,
      done_time: fields.time || null,
      weight_g: kilograms ? String(Math.round(Number(kilograms) * 1000)) : null,
    });
  }

  useFormGuard(fields.weighed && !tick.isPending, t("making.guardName"));

  const sentence = useWaitSentence(step, waitsUntil, opened);
  const headingDay = step.done_on ?? waitsUntil?.day ?? today;

  return (
    <StepCard
      title={capitalized(
        dayWords(t, headingDay, today, i18n.language),
        i18n.language,
      )}
      lead={
        <>
          <div className="text-base font-medium text-on [overflow-wrap:anywhere]">
            <MarkdownView text={step.text ?? ""} />
          </div>
          {sentence && <p className="text-sm text-on-secondary">{sentence}</p>}
        </>
      }
      footer={
        canWrite && (
          <div className="ml-auto flex flex-wrap items-center justify-end gap-3 max-md:w-full">
            {done && (
              <Button
                variant="link"
                size="sm"
                disabled={tick.isPending}
                onClick={() => tick.save({ done_on: null })}
                data-testid={`maker-step-${index}-undo`}
              >
                {t("making.undo")}
              </Button>
            )}
            <ActionBar
              inline
              next={{
                label: done ? t("common:actions.save") : t("making.done"),
                onClick: markDone,
                disabled: !fields.day || fields.weightWrong || tick.isPending,
                isLoading: tick.isPending,
                testId: `maker-step-${index}-done`,
              }}
            />
          </div>
        )
      }
      data-testid="maker-step-card"
    >
      {canWrite && (
        <div className="field-row grid gap-4 sm:grid-cols-2">
          <div className="field-row flex gap-2">
            <DateInput
              label={t("making.when")}
              value={fields.day}
              max={today}
              onChange={fields.setDay}
              wrapperClassName="min-w-0 flex-1"
            />
            <Input
              type="time"
              aria-label={t("making.time")}
              value={fields.time}
              onChange={(e) => fields.setTime(e.target.value)}
              wrapperClassName="w-28 shrink-0"
            />
          </div>
          <Input
            label={t("making.weightNow")}
            suffix="kg"
            inputMode="decimal"
            value={fields.weightText}
            onChange={(e) => fields.setWeight(e.target.value)}
            error={
              fields.weightWrong
                ? t("detail.completeConfirm.actualQtyPositive")
                : undefined
            }
            data-testid={`maker-step-${index}-weight`}
          />
        </div>
      )}
    </StepCard>
  );
}

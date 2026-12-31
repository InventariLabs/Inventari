import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
} from "react";
import { useTranslation } from "react-i18next";
import { Check, Pencil } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useUoms } from "@/modules/shared/hooks/useUoms";
import { MarkdownView } from "@/modules/shared/components/MarkdownView";
import { FinishRunStep } from "@/modules/maker/components/FinishRunStep";
import { StepAtWork } from "@/modules/maker/components/StepAtWork";
import { StepItem, StepLine } from "@/modules/maker/components/StepLine";
import { RunSideCards } from "@/modules/maker/components/RunSideCards";
import { finishTitle } from "@/modules/maker/lib/finishTitle";
import { dayWords, momentWords } from "@/modules/maker/lib/momentWords";
import { formatDuration } from "@/modules/maker/lib/duration";
import { outputKind } from "@/modules/maker/lib/outputUnit";
import { WeightLeavesOut } from "@/modules/maker/components/WeightLeavesOut";
import { putInGrams } from "@/modules/maker/lib/putIn";
import {
  isAhead,
  runSchedule,
  waitEnd,
  type Moment,
} from "@/modules/maker/lib/runSchedule";
import { useOrgNow } from "@/modules/maker/hooks/useOrgNow";
import type { RunActionHandle } from "@/modules/maker/lib/runActionHandle";
import { weight } from "@/modules/maker/lib/weight";
import type { ProductionOrder } from "@/modules/maker/types/maker";

type Step = NonNullable<ProductionOrder["steps"]>[number];

/** The step open: a recipe's step by its place, or the weighing that ends. */
type Open = number | "finish";

/** What a step already done says under its words. */
function DoneNote({ step, now }: { step: Step; now: Moment }) {
  const { t, i18n } = useTranslation("maker");
  const end = waitEnd(step);
  const notes: string[] = [];
  if (end) {
    const words = {
      duration: formatDuration(t, Number(step.wait_minutes)),
      until: momentWords(t, end, now.day, i18n.language, true),
    };
    notes.push(
      isAhead(end, now)
        ? t("making.waiting", words)
        : t("making.waited", words),
    );
  }
  if (step.weight_g != null) {
    notes.push(t("making.weighedAt", { weight: weight(t, step.weight_g) }));
  }
  if (notes.length === 0) return null;
  return (
    <p className="text-xs text-on-secondary tabular-nums">
      {notes.join(" · ")}
    </p>
  );
}

/** A step that is not open: done, or still ahead on the day it falls on. */
function ShutStep({
  step,
  index,
  falls,
  now,
  onOpen,
}: {
  step: Step;
  index: number;
  /** When it falls, for a step still ahead. */
  falls: Moment | null;
  now: Moment;
  onOpen?: () => void;
}) {
  const { t, i18n } = useTranslation("maker");
  const done = Boolean(step.done_on);
  const takes = Number(step.wait_minutes ?? 0) || Number(step.minutes ?? 0);
  let day: string | undefined;
  if (step.done_on) {
    day = dayWords(t, step.done_on, now.day, i18n.language);
  } else if (falls) {
    day = momentWords(t, falls, now.day, i18n.language, true);
  }
  return (
    <StepItem
      state={done ? "done" : "ahead"}
      number={index + 2}
      day={day}
      data-testid={`maker-step-${index}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <MarkdownView text={step.text ?? ""} />
          {done && <DoneNote step={step} now={now} />}
          <p className="text-xs text-on-secondary">
            {day && <span className="md:hidden">{day}</span>}
            {!done && takes > 0 && (
              <>
                {day && <span className="md:hidden">, </span>}
                {formatDuration(t, takes)}
              </>
            )}
          </p>
        </div>
        {onOpen && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onOpen}
            aria-label={
              done
                ? t("making.correctStep", { step: step.text })
                : t("making.openStep", { step: step.text })
            }
            data-testid={`maker-step-${index}-open`}
          >
            {done ? <Pencil size={16} /> : <Check size={16} />}
          </Button>
        )}
      </div>
    </StepItem>
  );
}

/**
 * A run under way, as one line of steps: the ingredients weighed at its start,
 * the recipe's steps, and the weighing of what came out. The first step not yet
 * done is open; any other can be opened in its place.
 */
export function RunInProgress({
  order,
  canWrite,
  finishHandle,
  children,
}: {
  order: ProductionOrder;
  canWrite: boolean;
  /** Lets the page's header open the last step. */
  finishHandle?: Ref<RunActionHandle>;
  /** What stands under the steps: portions, records. */
  children?: React.ReactNode;
}) {
  const { t, i18n } = useTranslation("maker");
  const canMoveStock = useCanWrite("items");
  const { data: categories } = useUoms();
  const now = useOrgNow();
  const today = now.day;
  const steps = order.steps ?? [];
  const schedule = runSchedule(steps, now);
  const due = steps.findIndex((step) => !step.done_on);
  const dueStep: Open = due === -1 ? "finish" : due;
  const [picked, setPicked] = useState<Open | null>(null);
  const open = picked ?? dueStep;
  const canFinish = canWrite && canMoveStock;

  // Asked for from the header: opened, then brought into view once drawn.
  const finishCard = useRef<HTMLElement>(null);
  const [asked, setAsked] = useState(0);
  useImperativeHandle(finishHandle, () => ({
    open: () => {
      setPicked("finish");
      setAsked((count) => count + 1);
    },
  }));
  useEffect(() => {
    if (asked > 0) {
      finishCard.current?.scrollIntoView?.({
        behavior: "smooth",
        block: "start",
      });
    }
  }, [asked]);

  const putIn = putInGrams(order);
  const finishName = finishTitle(
    t,
    outputKind(categories, order.output_uom_symbol),
  );

  return (
    <div className="grid grid-cols-1 items-start gap-4 md:gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-4 md:space-y-6">
        <StepLine aria-label={t("start.steps")}>
          <StepItem
            state="done"
            day={
              order.started_on &&
              dayWords(t, order.started_on, today, i18n.language)
            }
            data-testid="maker-step-weigh"
          >
            <p>{t("making.weighStep")}</p>
            {putIn !== null && (
              <>
                <p className="text-xs text-on-secondary tabular-nums">
                  {t("making.wentInFigure", { weight: weight(t, putIn) })}
                </p>
                <WeightLeavesOut order={order} />
              </>
            )}
          </StepItem>
          {steps.map((step, index) =>
            open === index ? (
              <StepItem
                key={`${index}-${step.text}`}
                state="current"
                number={index + 2}
                data-testid={`maker-step-${index}`}
              >
                <StepAtWork
                  order={order}
                  index={index}
                  waitsUntil={index === due ? schedule.waitsUntil : null}
                  canWrite={canWrite}
                  onSaved={() => setPicked(null)}
                />
              </StepItem>
            ) : (
              <ShutStep
                key={`${index}-${step.text}`}
                step={step}
                index={index}
                falls={schedule.steps[index]}
                now={now}
                onOpen={canWrite ? () => setPicked(index) : undefined}
              />
            ),
          )}
          <FinishRunStep
            order={order}
            title={finishName}
            number={steps.length + 2}
            open={open === "finish" && canFinish}
            onOpen={canFinish ? () => setPicked("finish") : undefined}
            onClose={due === -1 ? undefined : () => setPicked(null)}
            anchorRef={finishCard}
          />
        </StepLine>
        {children}
      </div>
      <aside className="space-y-4">
        <RunSideCards order={order} />
      </aside>
    </div>
  );
}

/** "Since Wed, 30.12", or on a phone when the run should be ready. */
export function inProgressSubtitle(
  t: ReturnType<typeof useTranslation<"maker">>["t"],
  order: ProductionOrder,
  locale: string,
  phone: boolean,
  now: Moment,
): string {
  if (phone && (order.steps ?? []).some((step) => !step.done_on)) {
    const { finish } = runSchedule(order.steps ?? [], now);
    return t("making.readyOn", {
      when: momentWords(t, finish, now.day, locale, true),
    });
  }
  const started = order.started_on ?? now.day;
  return t("making.since", { day: dayWords(t, started, now.day, locale) });
}

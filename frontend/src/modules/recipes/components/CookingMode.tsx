import {
  Fragment,
  useState,
  useMemo,
  useEffect,
  useCallback,
  useRef,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  X,
  ChefHat,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ListChecks,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { apiErrorStatus } from "@/lib/errors";
import { formatQuantityLocale } from "@/utils/formatters";
import { useCreateCookingHistory } from "@/modules/recipes/hooks/useRecipes";
import { FinishedScreen } from "./FinishedScreen";
import { StepCard } from "./StepCard";
import type { RecipeIngredient } from "@/modules/recipes/types/core";
import type { CookingHistoryItem } from "@/modules/recipes/types/nutrition";
import {
  MarkdownView,
  hasMarkdown,
} from "@/modules/shared/components/MarkdownView";
import { parseInstructions } from "./InstructionsView";
import { markdownSteps, type CookingBlock } from "../markdownSteps";
import { unitLabel } from "@/lib/i18nHelpers";
import { groupBySection, SECTION_HEADING_CLASS } from "../utils";

export interface CookingModeProps {
  recipeId: string;
  recipeName: string;
  instructions: string;
  ingredients?: RecipeIngredient[];
  /** The product cooked with in a line's place, by ingredient id. */
  substitutes?: Record<string, string>;
  /** Stands above the list while the substitutes are not known. */
  substitutesNotice?: ReactNode;
  /** Servings this run cooks — the number its history entry carries. */
  servings?: number;
  /** The picking run this cook continues, when it follows one. Picking and then
   * cooking is one dinner; without this the cook would open a second history
   * entry and leave the picked one unrated. */
  pickingSessionId?: string;
  /** Called once the picked run above has been recorded as this dinner, and not
   * when the request failed, because then the dinner is still uncooked. One run
   * belongs to one meal: handed over again, a second rating would overwrite the
   * first evening's. */
  onSessionConsumed?: () => void;
  onClose: () => void;
}

function formatQty(value: number | string): string {
  // The shared formatter decides the places and the decimal mark, and takes the
  // wire's Decimal string as it is. Non-numeric input comes back unchanged.
  return formatQuantityLocale(value, 3);
}

// Time units in English and Polish with the common declined forms ("minucie",
// "minuty"). A negative lookahead ends the unit instead of \b, for which ę is a
// non-word char; declined forms also extend the bare stem ("minuty" ⊃ "minut").
const UNIT_ALTERNATION =
  "minutach|minuty|minutę|minucie|minuta|minutes|minute|minut|min" +
  "|sekundach|sekundy|sekundę|sekunda|seconds|second|sekund|sec" +
  "|godzinach|godziny|godzinę|godzina|hours|hour|godzin|godz|h";
const UNIT_TAIL = "(?![a-zA-Z])";

const TIME_RE = new RegExp(
  `(\\d+)\\s*(?:-\\s*\\d+\\s*)?(${UNIT_ALTERNATION})${UNIT_TAIL}`,
  "i",
);

// Inline numbered steps like "1. Boil water. 2. Fry onions." on a single line.
// A segment starts at the text's beginning or after ".", ";" or ":", and the
// numbers must run from 1.
const INLINE_STEP_SEP_RE = /(?:^|[.;:])\s*(\d+)[.)]\s+/g;

function splitInlineSteps(text: string): string[] | null {
  const matches = Array.from(text.matchAll(INLINE_STEP_SEP_RE));
  if (matches.length < 2) return null;
  const numbers = matches.map((m) => parseInt(m[1], 10));
  const sequentialFromOne =
    numbers[0] === 1 && numbers.every((n, i) => n === i + 1);
  if (!sequentialFromOne) return null;
  const steps: string[] = [];
  for (let i = 0; i < matches.length; i++) {
    const numPart = matches[i][0].match(/\d+[.)]\s+/)!;
    const start =
      (matches[i].index ?? 0) + (numPart.index ?? 0) + numPart[0].length;
    const end =
      i + 1 < matches.length ? (matches[i + 1].index ?? 0) : text.length;
    const body = text
      .slice(start, end)
      .replace(/^[.;:]\s*/, "")
      .trim();
    if (body) steps.push(body);
  }
  return steps.length >= 2 ? steps : null;
}

function extractTimerSeconds(text: string): number | null {
  const match = text.match(TIME_RE);
  if (!match) return null;
  const value = parseInt(match[1], 10);
  const unit = match[2].toLowerCase();
  if (/^(sekund|sec|second)/.test(unit)) return value;
  if (/^(godzin|hour|godz|h$)/.test(unit)) return value * 3600;
  return value * 60;
}

export function buildSteps(instructions: string): CookingBlock[] {
  const text = instructions.trim();
  const markdown = hasMarkdown(instructions);
  // Over more than one line, the numbers are Markdown's or the lines'.
  const inlineSteps = text.includes("\n") ? null : splitInlineSteps(text);
  if (inlineSteps) {
    return inlineSteps.map((body, i) => ({
      type: "step" as const,
      stepNumber: i + 1,
      body,
      title: "",
      markdown,
    }));
  }

  if (markdown) {
    const blocks = markdownSteps(instructions);
    return blocks.length > 0
      ? blocks
      : [{ type: "step", stepNumber: 1, body: text, title: "", markdown }];
  }

  const parsed = parseInstructions(instructions);
  const onlySteps = parsed.filter((b) => b.type === "step");
  if (onlySteps.length > 0) return onlySteps;

  // The recipe form promises "one step per line". A blank line anywhere means
  // the author groups lines into steps, and that grouping wins; without one,
  // every line is a step.
  const groupedByBlankLine = /\n\s*\n/.test(instructions);
  const chunks = instructions
    .split(groupedByBlankLine ? /\n\s*\n/ : /\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (chunks.length <= 1) {
    return [{ type: "step", stepNumber: 1, body: text, title: "" }];
  }
  return chunks.map((p, i) => ({
    type: "step" as const,
    stepNumber: i + 1,
    body: p,
    title: "",
  }));
}

/** The words of a step as read: emphasis marks and link targets would otherwise
 * part a number from its unit, or add one. */
function readableText(step: CookingBlock | undefined): string {
  const text = `${step?.title ?? ""} ${step?.body ?? ""}`;
  return step?.markdown ? text.replace(/\]\([^)]*\)|[*_[]/g, "") : text;
}

interface CookingStepCardProps {
  step: CookingBlock;
  index: number;
  isActive: boolean;
  timerForStep: number | null;
  timerSeconds: number | null;
  timerRunning: boolean;
  t: TFunction;
  onSelect: (index: number) => void;
  onRef: (el: HTMLDivElement | null) => void;
  onStartTimer: (seconds: number) => void;
  onToggleTimer: () => void;
  onResetTimer: () => void;
}

/** A step card in CookingMode, keyboard-reachable and labelled. */
/**
 * The jump-to-step strip. Each segment is a labelled button for the keyboard
 * and the screen reader; the 44px touch target is the button, the visible bar
 * inside is 6px.
 */
function StepProgressBar({
  steps,
  activeStep,
  onSelect,
  t,
}: {
  steps: number;
  activeStep: number;
  onSelect: (index: number) => void;
  t: TFunction;
}) {
  if (steps <= 1) return null;
  return (
    <div className="px-4 pt-3 pb-1 flex-shrink-0">
      <div className="flex items-center gap-1">
        {Array.from({ length: steps }, (_, i) => (
          <Button
            key={i}
            onClick={() => onSelect(i)}
            variant="ghost"
            size="sm"
            className="flex-1 px-0 py-0 rounded-full hover:bg-transparent active:bg-transparent"
            aria-label={t("cooking_mode.go_to_step", { step: i + 1 })}
            aria-current={i === activeStep ? "step" : undefined}
          >
            <span
              aria-hidden="true"
              className={`block w-full h-1.5 rounded-full ${
                i === activeStep
                  ? "bg-primary-500"
                  : i < activeStep
                    ? "bg-primary-200"
                    : "bg-border"
              }`}
            />
          </Button>
        ))}
      </div>
    </div>
  );
}

function CookingStepCard({
  step,
  index,
  isActive,
  timerForStep,
  timerSeconds,
  timerRunning,
  t,
  onSelect,
  onRef,
  onStartTimer,
  onToggleTimer,
  onResetTimer,
}: CookingStepCardProps) {
  return (
    <div
      ref={onRef}
      role="button"
      aria-label={t("cooking_mode.step_label", { step: index + 1 })}
      aria-current={isActive ? "step" : undefined}
      tabIndex={0}
      onClick={() => onSelect(index)}
      onKeyDown={(e) => {
        // A link or a button inside the card keeps its own keys.
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(index);
        }
      }}
      className={`rounded-xl border transition-all duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
        isActive
          ? "bg-surface-card border-primary-300 shadow-md ring-1 ring-primary-200 py-5 px-5"
          : "bg-surface border-transparent py-3 px-5"
      }`}
    >
      <StepCard
        step={step}
        isActive={isActive}
        timerForStep={timerForStep}
        timerSeconds={timerSeconds}
        timerRunning={timerRunning}
        t={t}
        onStartTimer={onStartTimer}
        onToggleTimer={onToggleTimer}
        onResetTimer={onResetTimer}
      />
    </div>
  );
}

/** One line of the list, under the name of what is cooked with. */
function IngredientLine({
  ingredient: { name, quantity, uom_symbol },
  substitute,
  t,
}: {
  ingredient: RecipeIngredient;
  substitute?: string;
  t: TFunction;
}) {
  return (
    <li className="flex items-baseline justify-between gap-3 text-sm">
      <span className="text-on min-w-0 break-words">
        {substitute ?? name}
        {substitute && (
          <span className="block text-xs text-on-muted">
            {t("substitutes.instead_of", { name })}
          </span>
        )}
      </span>
      <span className="text-on-secondary whitespace-nowrap">
        {formatQty(quantity)} {unitLabel(t, uom_symbol)}
      </span>
    </li>
  );
}

/**
 * The history entry this cook records, and the one request that writes it.
 *
 * A cook records its own entry, with its own date and servings. It is asked for
 * when the finished screen resolves, since only then is it known which run the
 * entry names: a confirmed deduction hands over its own session. The promise is
 * held, not its result, so a save waits for a slow answer instead of dropping
 * the note, and a failed request is asked again on save.
 */
function useCookingEntry(
  recipeId: string,
  servings: number | undefined,
  pickingSessionId: string | undefined,
  onSessionConsumed: (() => void) | undefined,
) {
  const createHistoryEntry = useCreateCookingHistory(recipeId);
  const entryRequest = useRef<Promise<CookingHistoryItem> | null>(null);
  const requestEntry = useCallback(() => {
    const pending = createHistoryEntry
      .mutateAsync({ servings, sessionId: pickingSessionId })
      .catch((error: unknown) => {
        // The run is closed to this cook: rated since, or another person's. The
        // dinner gets an entry of its own, or this screen could not be left.
        if (!pickingSessionId || apiErrorStatus(error) !== 404) throw error;
        return createHistoryEntry.mutateAsync({ servings });
      });
    entryRequest.current = pending;
    pending.then(
      () => {
        // The picked run is now this dinner's, and no later cook may name it.
        if (pickingSessionId) onSessionConsumed?.();
      },
      () => {
        // A failure must not stay latched onto the ref, or the save button's
        // new attempt would be refused forever. The run stays unspent: nothing
        // was written, so it is still this dinner's.
        if (entryRequest.current === pending) entryRequest.current = null;
      },
    );
    return pending;
  }, [createHistoryEntry, servings, pickingSessionId, onSessionConsumed]);
  const ensureEntry = useCallback(
    async () => (await (entryRequest.current ?? requestEntry())).session_id,
    [requestEntry],
  );
  return { requestEntry, ensureEntry };
}

export default function CookingMode({
  recipeId,
  recipeName,
  instructions,
  ingredients,
  substitutes,
  substitutesNotice,
  servings,
  pickingSessionId,
  onSessionConsumed,
  onClose,
}: CookingModeProps) {
  const { t } = useTranslation("recipes");
  // The run the dinner's entry names: one a picking sheet handed over, or the
  // deduction confirmed on the finished screen. They exclude each other,
  // because that question is asked only when no picking preceded.
  const [deductionSessionId, setDeductionSessionId] = useState<
    string | undefined
  >(undefined);
  const { ensureEntry } = useCookingEntry(
    recipeId,
    servings,
    pickingSessionId ?? deductionSessionId,
    onSessionConsumed,
  );
  const blocks = useMemo(() => buildSteps(instructions), [instructions]);
  const steps = useMemo(
    () => blocks.filter((b) => b.type === "step"),
    [blocks],
  );
  // What follows the last step is read, not cooked: no number, no card to pick.
  const notes = blocks.find((b) => b.type === "text");
  const stepRefs = useRef<(HTMLDivElement | null)[]>([]);

  // The overlay is a modal dialog: the trap starts focus inside it, keeps Tab
  // there and hands focus back to whatever opened it.
  const dialogRef = useFocusTrap<HTMLDivElement>(true);

  const [activeStep, setActiveStep] = useState(0);
  const [finished, setFinished] = useState(false);
  const [showIngredients, setShowIngredients] = useState(false);
  const [timerSeconds, setTimerSeconds] = useState<number | null>(null);
  const [timerRunning, setTimerRunning] = useState(false);
  const [timerInitial, setTimerInitial] = useState<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const isFirst = activeStep === 0;
  const isLast = activeStep === steps.length - 1;

  const detectedTimer = useMemo(
    () => extractTimerSeconds(readableText(steps[activeStep])),
    [steps, activeStep],
  );

  useEffect(() => {
    let wakeLock: WakeLockSentinel | null = null;
    async function acquire() {
      try {
        if ("wakeLock" in navigator) {
          wakeLock = await navigator.wakeLock.request("screen");
        }
      } catch {
        // Not supported or denied.
      }
    }
    acquire();
    return () => {
      wakeLock?.release();
    };
  }, []);

  useEffect(() => {
    if (timerRunning && timerSeconds !== null && timerSeconds > 0) {
      timerRef.current = setInterval(() => {
        setTimerSeconds((prev) => {
          if (prev === null || prev <= 1) {
            setTimerRunning(false);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [timerRunning, timerSeconds]);

  useEffect(() => {
    if (timerSeconds === 0 && timerInitial !== null) {
      if ("vibrate" in navigator) navigator.vibrate([200, 100, 200, 100, 200]);
    }
  }, [timerSeconds, timerInitial]);

  const startTimer = useCallback((seconds: number) => {
    setTimerSeconds(seconds);
    setTimerInitial(seconds);
    setTimerRunning(true);
  }, []);

  const resetTimer = useCallback(() => {
    setTimerRunning(false);
    setTimerSeconds(null);
    setTimerInitial(null);
  }, []);

  useEffect(() => {
    const el = stepRefs.current[activeStep];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [activeStep]);

  const selectStep = useCallback(
    (index: number) => {
      if (index !== activeStep) {
        resetTimer();
      }
      setActiveStep(index);
    },
    [activeStep, resetTimer],
  );

  useEffect(() => {
    if (finished) return;
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
      } else if (e.key === "ArrowDown" || e.key === "ArrowRight") {
        e.preventDefault();
        setActiveStep((s) => {
          const next = Math.min(s + 1, steps.length - 1);
          if (next !== s) resetTimer();
          return next;
        });
      } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
        e.preventDefault();
        setActiveStep((s) => {
          const prev = Math.max(s - 1, 0);
          if (prev !== s) resetTimer();
          return prev;
        });
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose, steps.length, resetTimer, finished]);

  const goNext = useCallback(() => {
    if (!isLast) {
      resetTimer();
      setActiveStep((s) => s + 1);
    }
  }, [isLast, resetTimer]);

  const goPrev = useCallback(() => {
    if (!isFirst) {
      resetTimer();
      setActiveStep((s) => s - 1);
    }
  }, [isFirst, resetTimer]);

  const handleFinish = useCallback(() => {
    resetTimer();
    // The entry is not asked for here: the finished screen first asks whether
    // the ingredients come off the shelf, and the answer decides which run the
    // entry names. Every way out of that screen records the dinner before it
    // closes.
    setFinished(true);
  }, [resetTimer]);

  if (finished) {
    return (
      <FinishedScreen
        recipeId={recipeId}
        recipeName={recipeName}
        ensureEntry={ensureEntry}
        onClose={onClose}
        canDeduct={!pickingSessionId && !!ingredients?.length}
        servings={servings}
        onDeducted={setDeductionSessionId}
      />
    );
  }

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={recipeName}
      tabIndex={-1}
      className="fixed inset-0 z-[var(--z-fullscreen)] bg-surface flex flex-col outline-none pt-[env(safe-area-inset-top,0px)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)]"
    >
      <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-surface-card flex-shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <ChefHat size={18} className="text-primary-500 flex-shrink-0" />
          <span className="text-base font-semibold text-on truncate">
            {recipeName}
          </span>
        </div>
        <Button
          onClick={onClose}
          variant="ghost"
          size="icon"
          className="hover:bg-surface"
          aria-label={t("cooking_mode.close")}
        >
          <X size={16} className="text-on-secondary" />
        </Button>
      </div>

      {ingredients && ingredients.length > 0 && (
        <div className="px-4 pt-3 flex-shrink-0">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setShowIngredients((v) => !v)}
            aria-expanded={showIngredients}
            className="w-full justify-between gap-2 border border-border bg-surface-card"
          >
            <span className="flex items-center gap-2 min-w-0">
              <ListChecks
                size={16}
                className="text-primary-500 flex-shrink-0"
              />
              <span className="text-sm font-semibold text-on truncate">
                {t("cooking_mode.ingredients")}
              </span>
              <span className="text-xs text-on-secondary">
                ({ingredients.length})
              </span>
            </span>
            <ChevronDown
              size={16}
              className={`text-on-secondary flex-shrink-0 transition-transform ${
                showIngredients ? "rotate-180" : ""
              }`}
            />
          </Button>
          {showIngredients && (
            <ul className="mt-2 rounded-xl border border-border bg-surface-card p-3 space-y-1.5">
              {substitutesNotice && <li>{substitutesNotice}</li>}
              {groupBySection(ingredients).map((section) => (
                <Fragment key={section.name ?? ""}>
                  {section.name && (
                    <li className="pt-1.5">
                      <h2 className={SECTION_HEADING_CLASS}>{section.name}</h2>
                    </li>
                  )}
                  {section.items.map((ing) => (
                    <IngredientLine
                      key={ing.id ?? ing.name}
                      ingredient={ing}
                      substitute={substitutes?.[ing.id]}
                      t={t}
                    />
                  ))}
                </Fragment>
              ))}
            </ul>
          )}
        </div>
      )}

      <StepProgressBar
        steps={steps.length}
        activeStep={activeStep}
        onSelect={selectStep}
        t={t}
      />

      {/* The steps, the active one magnified. */}
      <div
        className={`flex-1 overflow-y-auto px-4 py-4 space-y-3 ${
          steps.length === 1 && !notes ? "flex items-center justify-center" : ""
        }`}
      >
        {steps.map((step, i) => (
          <CookingStepCard
            key={i}
            step={step}
            index={i}
            isActive={i === activeStep}
            timerForStep={i === activeStep ? detectedTimer : null}
            timerSeconds={i === activeStep ? timerSeconds : null}
            timerRunning={timerRunning}
            t={t}
            onSelect={selectStep}
            onRef={(el) => {
              stepRefs.current[i] = el;
            }}
            onStartTimer={startTimer}
            onToggleTimer={() => setTimerRunning((r) => !r)}
            onResetTimer={resetTimer}
          />
        ))}
        {notes && (
          <div className="rounded-xl border border-border bg-surface-card px-5 py-4 break-words">
            <MarkdownView
              markdown
              text={notes.body}
              className="text-base text-on-secondary"
            />
          </div>
        )}
      </div>

      {/* 48px touch targets, clear of the home indicator and the Safari bottom
          bar. */}
      <div className="px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-border bg-surface-card flex items-center gap-2 flex-shrink-0">
        <Button
          size="content"
          variant="ghost"
          onClick={goPrev}
          disabled={isFirst}
          className="gap-1 h-control-lg px-5 text-sm md:text-base"
        >
          <ChevronLeft size={16} />
          {t("cooking_mode.prev")}
        </Button>
        <div className="flex-1" />
        {isLast ? (
          <Button
            size="content"
            onClick={handleFinish}
            className="gap-1.5 h-control-lg px-5 text-sm md:text-base"
          >
            <ChefHat size={16} />
            {t("cooking_mode.finish")}
          </Button>
        ) : (
          <Button
            size="content"
            variant="ghost"
            onClick={goNext}
            className="gap-1 h-control-lg px-5 text-sm md:text-base"
          >
            {t("cooking_mode.next")}
            <ChevronRight size={16} />
          </Button>
        )}
      </div>
    </div>,
    document.body,
  );
}

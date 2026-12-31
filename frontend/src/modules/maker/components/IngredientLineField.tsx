import { useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { queryKeys } from "@/hooks/queries/keys";
import { newUuid, useDebounce } from "@/module-sdk";
import { unitLabel } from "@/lib/i18nHelpers";
import { formatQuantityLocale } from "@/utils/formatters";
import { PRODUCT_NAME_MAX_LENGTH } from "@/modules/shared/components/ProductQuickCreateSearch";
import {
  makerProductsApi,
  type ProductOption,
} from "@/modules/maker/api/products";
import { sameName, stagedProduct } from "@/modules/maker/lib/draftIngredient";
import {
  readIngredientLine,
  type LineProblem,
  type LineReading,
  type UnitWords,
} from "@/modules/maker/lib/ingredientLine";
import type { Uom } from "@/types";

/** How many existing products are offered under the line. */
const OFFERED = 5;
/** The search endpoint's own limit, so the very name typed is not cut off. */
const SEARCH_MOST = 50;

export interface WrittenIngredient {
  product: ProductOption;
  qty: string;
  uomId: string;
}

export interface IngredientLineFieldProps {
  text: string;
  onText: (text: string) => void;
  words: UnitWords;
  uoms: Uom[];
  /** The product of the line being changed, kept while its name is. */
  known?: ProductOption;
  /** The recipe's own output, never offered as its ingredient. */
  excludeTemplateId: string | null;
  /** Why this product in this unit cannot go into the recipe. */
  refusal: (product: ProductOption, uomId: string) => string | undefined;
  onWritten: (line: WrittenIngredient) => void;
  /** Enter on an emptied field. */
  onEmpty?: () => void;
  onCancel?: () => void;
  label: string;
  /** What the last save said of a line still standing here. */
  error?: string;
  takesFocus?: boolean;
  testId: string;
}

/** One entry under the line: an existing product, or the name as a new one. */
interface Choice {
  product: ProductOption;
  isNew: boolean;
}

function lineSearch(name: string) {
  return {
    queryKey: queryKeys.maker.lineProducts(name),
    queryFn: () => makerProductsApi.search(name, SEARCH_MOST),
    staleTime: 30_000,
  };
}

/** The search wants two characters; a shorter name matches nothing. */
const searchable = (name: string) => name.length >= 2;

function capitalised(name: string): string {
  return name.charAt(0).toLocaleUpperCase() + name.slice(1);
}

/**
 * The products a read line may mean. The very name comes first; a name nobody
 * has is offered as a new product, after the ones that only look like it.
 */
function choicesFor(
  name: string,
  uomId: string,
  found: ProductOption[],
  excluded: string | null,
): Choice[] {
  const exact = (p: ProductOption) => sameName(p.name, name);
  const matches = found
    .filter((p) => p.product_template_id !== excluded)
    .sort((a, b) => Number(exact(b)) - Number(exact(a)))
    .slice(0, OFFERED)
    .map((product) => ({ product, isNew: false }));
  if (matches.some((choice) => exact(choice.product))) return matches;
  const added = stagedProduct("", capitalised(name), uomId);
  return [...matches, { product: added, isNew: true }];
}

/**
 * What Enter takes unless the reader moves: the very name, else the new one.
 * A longer name that merely contains it is never taken by itself.
 */
function defaultChoice(name: string, choices: Choice[]): number {
  const exact = choices.findIndex((c) => sameName(c.product.name, name));
  return exact >= 0 ? exact : choices.length - 1;
}

/** The sentence asking for what the line does not say. */
function useProblemSentence() {
  const { t } = useTranslation("maker");
  return (problem: LineProblem, word?: string) =>
    ({
      amountAndUnit: t("newRecipe.problems.amountAndUnit"),
      amount: t("newRecipe.problems.amount"),
      unit: t("newRecipe.problems.unit"),
      name: t("newRecipe.problems.name"),
      oneNumber: t("newRecipe.problems.oneNumber"),
      twoAmounts: t("newRecipe.problems.twoAmounts"),
      unknownUnit: t("newRecipe.problems.unknownUnit", { word }),
    })[problem];
}

type Read = Extract<LineReading, { ok: true }>;

/** The products offered for the line as it reads now. */
function useLineChoices(
  read: Read | null,
  known: ProductOption | undefined,
  excluded: string | null,
) {
  const queryClient = useQueryClient();
  const keeps = known && read && sameName(known.name, read.name);
  const wanted = read && !keeps ? read.name : "";
  const debounced = useDebounce(wanted, 200);
  const search = useQuery({
    ...lineSearch(debounced),
    enabled: searchable(debounced),
  });
  // Undefined until the search for this very name has answered.
  const answered = wanted === debounced ? search.data : undefined;
  const found = searchable(wanted) ? answered : [];

  function build(line: Read, found: ProductOption[]): Choice[] {
    if (keeps) return [{ product: known, isNew: false }];
    return choicesFor(line.name, line.uomId, found, excluded);
  }

  return {
    search,
    choices: read && found ? build(read, found) : [],
    /** The choices, asked for at once when the list has not caught up. */
    ask: async (line: Read) => {
      if (keeps || !searchable(line.name)) return build(line, []);
      return build(line, await queryClient.fetchQuery(lineSearch(line.name)));
    },
  };
}

/**
 * The line one ingredient is typed on, "3 g ziele angielskie", with what Enter
 * will add listed under it. The field keeps the focus, and a line it cannot
 * read stays in it with what is missing.
 */
export function IngredientLineField({
  text,
  onText,
  words,
  uoms,
  known,
  excludeTemplateId,
  refusal,
  onWritten,
  onEmpty,
  onCancel,
  label,
  error,
  takesFocus,
  testId,
}: IngredientLineFieldProps) {
  const { t } = useTranslation("maker");
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  // Before paint, within the press that opened the field: a phone opens its
  // keyboard only then.
  useLayoutEffect(() => {
    if (takesFocus) input.current?.focus();
  }, [takesFocus]);
  const sentence = useProblemSentence();
  // Asked about only after Enter: a half-typed line is not a mistake.
  const [asked, setAsked] = useState(false);
  const [moved, setMoved] = useState<number | null>(null);
  const reading = text.trim()
    ? readIngredientLine(text, words, known?.name)
    : null;
  const read = reading?.ok ? reading : null;
  const { search, choices, ask } = useLineChoices(
    read,
    known,
    excludeTemplateId,
  );
  const marked = read ? (moved ?? defaultChoice(read.name, choices)) : 0;
  const chosen = choices[marked];
  const refused =
    read && chosen ? refusal(chosen.product, read.uomId) : undefined;
  const problem =
    asked && reading && !reading.ok
      ? sentence(reading.problem, reading.word)
      : undefined;

  // The text as it stands, for an answer that arrives after it was changed.
  const latest = useRef(text);
  latest.current = text;
  const asking = useRef(false);

  function type(next: string) {
    onText(next);
    setMoved(null);
    if (!next.trim()) setAsked(false);
  }

  async function write(index: number | null) {
    if (!text.trim()) return onEmpty?.();
    if (!read) return setAsked(true);
    if (asking.current) return;
    let offered = choices;
    if (offered.length === 0) {
      asking.current = true;
      try {
        offered = await ask(read);
      } catch {
        // The query keeps the failure, which is shown under the field. Nothing
        // is added: the product may well exist.
        return;
      } finally {
        asking.current = false;
      }
      if (latest.current !== text) return;
    }
    const choice = offered[index ?? defaultChoice(read.name, offered)];
    if (!choice || refusal(choice.product, read.uomId)) return;
    const product = choice.isNew
      ? stagedProduct(newUuid(), choice.product.name, read.uomId)
      : choice.product;
    setAsked(false);
    setMoved(null);
    onWritten({ product, qty: read.amount, uomId: read.uomId });
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && choices.length > 0) {
      event.preventDefault();
      setMoved((marked + step + choices.length) % choices.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      void write(moved);
    } else if (event.key === "Escape" && (onCancel || text)) {
      event.preventDefault();
      if (onCancel) onCancel();
      else type("");
    }
  }

  const symbol = uoms.find((uom) => uom.id === read?.uomId)?.symbol;
  // How much, as each offer under the field says it.
  const figure =
    read &&
    `${formatQuantityLocale(read.amount)} ${unitLabel(t, symbol, Number(read.amount))}`;
  return (
    <div className="min-w-0 flex-1 space-y-1.5">
      <Input
        ref={input}
        value={text}
        onChange={(e) => type(e.target.value)}
        onKeyDown={onKeyDown}
        maxLength={PRODUCT_NAME_MAX_LENGTH}
        autoComplete="off"
        enterKeyHint="enter"
        role="combobox"
        aria-label={label}
        aria-autocomplete="list"
        aria-expanded={choices.length > 0}
        aria-controls={listId}
        aria-activedescendant={chosen ? `${listId}-${marked}` : undefined}
        placeholder={t("newRecipe.linePlaceholder")}
        error={refused ?? problem ?? error}
        data-testid={testId}
      />
      {choices.length > 0 && read && (
        <ul
          id={listId}
          role="listbox"
          aria-label={label}
          className="rounded-lg border border-border bg-surface-card shadow-md"
        >
          {choices.map((choice, index) => (
            <li
              key={choice.product.product_template_id}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === marked}
            >
              <Button
                variant={index === marked ? "secondary" : "ghost"}
                size="row"
                tabIndex={-1}
                // The field keeps the focus, and a phone its keyboard.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void write(index)}
                data-testid={`${testId}-choice`}
              >
                <Plus size={16} aria-hidden="true" className="shrink-0" />
                <span className="shrink-0 font-semibold tabular-nums">
                  {figure}
                </span>
                <span className="min-w-0 flex-1 break-words font-normal">
                  {choice.product.name}
                  {choice.product.brand && (
                    <span className="text-on-muted">
                      {" "}
                      · {choice.product.brand}
                    </span>
                  )}
                </span>
                {choice.isNew && (
                  <Badge variant="outline">
                    {t("newRecipe.newIngredient")}
                  </Badge>
                )}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {search.isError && (
        <InlineQueryError
          error={search.error}
          onRetry={() => void search.refetch()}
        />
      )}
    </div>
  );
}

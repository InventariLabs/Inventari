import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { awayLines, heldQuestion } from "@/modules/stock_takes/awayText";
import type { StockTakeItem } from "@/modules/stock_takes/types/stock-takes";

interface Props {
  line: StockTakeItem | undefined;
  productName: string;
  /** Says whether the held goods were among those counted. Left out where
   * the count can only be read. */
  onAnswer?: (heldCounted: boolean) => void;
}

/** What of a row is away from its shelf, and the question a short count of
 * goods held for a document waits on. */
export default function StockTakeAway({ line, productName, onAnswer }: Props) {
  const { t } = useTranslation(["stock_takes", "common"]);
  const questionId = useId();
  if (!line?.away) return null;
  const lines = awayLines(t, line);
  const question = heldQuestion(t, line);
  const answered = line.away.held_counted;
  return (
    <>
      {lines.map((text) => (
        <p
          key={text}
          className="mt-1 break-words text-xs font-medium text-on-secondary"
        >
          {text}
        </p>
      ))}
      {question && (
        <div
          role="group"
          aria-label={t("away.questionFor", { name: productName })}
          className="mt-2 rounded-lg bg-amber-50 p-3"
        >
          <p id={questionId} className="break-words text-sm text-on-warning">
            {question}
          </p>
          {onAnswer && (
            // Above the phone row's own button, which covers the whole row.
            <div className="relative z-10 mt-2 flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-describedby={questionId}
                aria-label={t("away.yesFor", { name: productName })}
                onClick={() => onAnswer(true)}
              >
                {t("away.yes")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-describedby={questionId}
                aria-label={t("away.noFor", { name: productName })}
                onClick={() => onAnswer(false)}
              >
                {t("away.no")}
              </Button>
            </div>
          )}
        </div>
      )}
      {!question && answered != null && onAnswer && (
        <Button
          type="button"
          variant="ghost"
          size="content"
          className="relative z-10 min-h-touch px-0 text-sm text-on-primary hover:bg-transparent md:min-h-8"
          onClick={() => onAnswer(!answered)}
          aria-label={t("away.changeFor", { name: productName })}
        >
          {t("away.change")}
        </Button>
      )}
    </>
  );
}

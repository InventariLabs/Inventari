import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ActionBar } from "@/module-sdk";
import { formatQuantityLocale } from "@/utils/formatters";
import { unitLabel } from "@/lib/i18nHelpers";

interface Props {
  lineCount: number;
  quantity: { value: string; unit: string } | null;
  shortCount: number;
  fromOrder: boolean;
  /** Nothing on the sheet is the person's own: it is empty, or it holds only
   *  what its order brought. */
  untouched: boolean;
  problemText: string | null;
  /**
   * What the press does for this source: receive a delivery, a return, or add
   * goods nobody delivered.
   */
  postLabel: string;
  postError: string | null;
  /** Where the refusal can be put right, when it can: a link beside it. */
  postErrorFix?: { to: string; label: string } | null;
  canWrite: boolean;
  savingDraft: boolean;
  posting: boolean;
  onFinishLater: () => void;
  onPost: () => void;
}

export function ReceiveFooter({
  lineCount,
  quantity,
  shortCount,
  fromOrder,
  untouched,
  problemText,
  postLabel,
  postError,
  postErrorFix,
  canWrite,
  savingDraft,
  posting,
  onFinishLater,
  onPost,
}: Props) {
  const { t } = useTranslation("warehouse");

  const note = (() => {
    if (shortCount > 0) return t("receive.shortSummary", { count: shortCount });
    if (fromOrder) return t("receive.fullOrder");
    return t("receive.keyboardHint");
  })();

  const busy = !canWrite || savingDraft || posting;

  return (
    <ActionBar
      className="bottom-0 px-4 py-3"
      nothingEntered={lineCount === 0 || untouched}
      second={{
        label: savingDraft
          ? t("receive.savingDraft")
          : t("receive.finishLater"),
        variant: "ghost",
        disabled: busy,
        isLoading: savingDraft,
        saves: true,
        onClick: onFinishLater,
      }}
      next={{
        label: posting ? t("receive.posting") : postLabel,
        disabled: busy,
        isLoading: posting,
        onClick: onPost,
      }}
    >
      <div className="min-w-0">
        <p className="text-sm font-semibold text-on">
          {t("receive.footerLines", { count: lineCount })}
          {quantity
            ? `, ${formatQuantityLocale(quantity.value)} ${unitLabel(t, quantity.unit)}`
            : ""}
        </p>
        <p className="text-xs text-on-secondary">{note}</p>
      </div>
      <span className="hidden flex-1 md:block" />
      {problemText && (
        <p role="alert" className="text-sm text-on-danger">
          {problemText}
        </p>
      )}
      {postError && (
        <p role="alert" className="whitespace-pre-line text-sm text-on-danger">
          {postError}
          {postErrorFix && (
            <>
              {" "}
              <Link to={postErrorFix.to} className="font-medium underline">
                {postErrorFix.label}
              </Link>
            </>
          )}
        </p>
      )}
    </ActionBar>
  );
}

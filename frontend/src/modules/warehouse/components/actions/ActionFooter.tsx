import type { RefObject } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ActionBar } from "@/module-sdk";
import type { LineEntryHandle } from "./PhoneLineByLine";

interface ActionFooterProps {
  count: number;
  /** Why the last press did not post, in the server's words or the check's. */
  error: string | null;
  /** A link to where the refusal can be put right, when it can. */
  errorFix?: { to: string; label: string } | null;
  pending: boolean;
  /** The one verb of the screen: "Issue", "Move". */
  label: string;
  onPost: () => void;
  /**
   * A phone's way into the goods, held by the bar where the thumb is. Left out
   * on a wider screen, whose line editor carries its own.
   */
  entry?: RefObject<LineEntryHandle>;
}

/**
 * The bottom of a one-screen action: the line count, why posting stopped, and
 * the one button that posts. Pinned, so on a phone the button stays in reach
 * under a long list; there the camera shares the bar, and until a line is
 * listed it stands where posting will.
 */
export function ActionFooter({
  count,
  error,
  errorFix,
  pending,
  label,
  onPost,
  entry,
}: ActionFooterProps) {
  const { t } = useTranslation("warehouse");

  const post = { label, disabled: pending, onClick: onPost };
  const scan = {
    // By this id the camera gives the focus back, wherever in the bar the
    // button is by then.
    id: "scan",
    label: t("scan.open"),
    onClick: () => entry?.current?.scan(),
  };
  const typeName = {
    label: t("receive.phone.typeName"),
    onClick: () => entry?.current?.typeName(),
  };
  const buttons = !entry
    ? { next: post }
    : count > 0
      ? { second: scan, next: post }
      : { second: typeName, next: scan };

  return (
    // A phone's way into the goods stays in reach; a lone post button with
    // nothing to post need not.
    <ActionBar {...buttons} nothingEntered={!entry && count === 0}>
      {(count > 0 || error) && (
        <div className="min-w-0 space-y-1">
          {/* Nothing entered has no count: "0 lines" would read as a count of
              the desktop's opening blank row. */}
          {count > 0 && (
            <p className="text-sm text-on-secondary">
              {/* "Lines", the word the posted answer ("Issued 2 lines") and
                  the receive footer use for the same count. */}
              {t("receive.footerLines", { count })}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-on-danger">
              {error}
              {errorFix && (
                <>
                  {" "}
                  <Link to={errorFix.to} className="font-medium underline">
                    {errorFix.label}
                  </Link>
                </>
              )}
            </p>
          )}
        </div>
      )}
    </ActionBar>
  );
}

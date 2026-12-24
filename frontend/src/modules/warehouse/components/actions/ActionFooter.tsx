import type { RefObject } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ActionBar } from "@/module-sdk";
import type { LineEntryHandle } from "./PhoneLineByLine";

interface ActionFooterProps {
  /** Lines on the list. */
  count: number;
  /** Why the last press did not post, in the server's words or the check's. */
  error: string | null;
  /** Where the refusal can be put right, when it can: a link beside it. */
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
 * The bottom of a one-screen action: how many lines once there are any, why
 * posting stopped, and the one button that posts. Pinned to the bottom, so on
 * a phone the button stays in reach under a long list. There the camera
 * shares the bar, and until a line is listed it stands where posting will.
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
    // The camera gives the focus back to it, wherever in the bar it is by then.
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
    <ActionBar {...buttons}>
      {(count > 0 || error) && (
        <div className="min-w-0 space-y-1">
          {/* Nothing entered has no count: the desktop's opening blank row
              stands above, and "0 lines" would read as a count of it. */}
          {count > 0 && (
            <p className="text-sm text-on-secondary">
              {/* Lines, the word the posted answer uses for the same count
                  ("Issued 2 lines") and the receive footer beside it. */}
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

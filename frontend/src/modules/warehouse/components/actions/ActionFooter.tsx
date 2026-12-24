import type { RefObject } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import {
  PHONE_BAR_BUTTON,
  PhoneBarRow,
  PhoneScanButton,
  TypeNameButton,
} from "./PhoneBar";
import type { LineEntryHandle } from "./PhoneLineByLine";
import { StickyActionBar } from "./StickyActionBar";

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

  const summary = (count > 0 || error) && (
    <div className={cn("min-w-0 space-y-1", entry && "w-full px-2 pt-1")}>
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
  );

  if (entry) {
    return (
      <StickyActionBar className="gap-2 p-2">
        {summary}
        <PhoneBarRow listed={count > 0}>
          {count === 0 && (
            <TypeNameButton
              key="name"
              variant="outline"
              onClick={() => entry.current?.typeName()}
            />
          )}
          <PhoneScanButton
            // The same button in both bars: the camera gives the focus back.
            key="scan"
            variant={count > 0 ? "outline" : "default"}
            onClick={() => entry.current?.scan()}
          />
          {count > 0 && (
            <Button
              key="post"
              size="lg"
              className={PHONE_BAR_BUTTON}
              disabled={pending}
              onClick={onPost}
            >
              {label}
            </Button>
          )}
        </PhoneBarRow>
      </StickyActionBar>
    );
  }

  return (
    <StickyActionBar>
      {summary}
      <Button
        className="w-full sm:ml-auto sm:w-auto"
        disabled={pending}
        onClick={onPost}
      >
        {label}
      </Button>
    </StickyActionBar>
  );
}

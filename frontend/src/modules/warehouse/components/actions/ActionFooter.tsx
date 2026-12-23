import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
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
}

/**
 * The bottom of a one-screen action: how many lines once there are any, why
 * posting stopped, and the one button that posts. Pinned to the bottom, so on
 * a phone the button stays in reach under a long list.
 */
export function ActionFooter({
  count,
  error,
  errorFix,
  pending,
  label,
  onPost,
}: ActionFooterProps) {
  const { t } = useTranslation("warehouse");

  return (
    // An empty list has nothing to post yet: pinning the bar on a phone
    // would cover the search field a fresh form opens on.
    <StickyActionBar pinnedOnPhone={count > 0}>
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

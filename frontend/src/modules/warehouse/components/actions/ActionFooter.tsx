import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";

interface ActionFooterProps {
  /** Lines entered so far. */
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
 * The bottom of a one-screen action: how many lines, why posting stopped,
 * and the one button that posts. Pinned to the bottom, so on a phone the
 * button stays in reach under a long list.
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
  const footerRef = useRef<HTMLDivElement>(null);

  // The bar floats over the page, so a field the browser scrolls into view
  // would land beneath it unless the scroll padding knows its height. Publish
  // the box plus the half-rem gap it keeps above the bar below it; the shell's
  // scroll padding reads this on the root element. On a wide screen the same
  // gap sits above the bottom edge.
  useEffect(() => {
    const footer = footerRef.current;
    if (!footer || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement;
    const publish = () => {
      root.style.setProperty(
        "--sticky-action-clearance",
        `${Math.ceil(footer.getBoundingClientRect().height) + 8}px`,
      );
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(footer);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--sticky-action-clearance");
    };
  }, []);

  return (
    <Card
      ref={footerRef}
      className="sticky bottom-[calc(var(--mobile-nav-height)+env(safe-area-inset-bottom,0px)+0.5rem)] z-[var(--z-sticky)] flex flex-wrap items-center justify-between gap-3 p-4 shadow-lg md:bottom-2"
    >
      <div className="min-w-0 space-y-1">
        <p className="text-sm text-on-secondary">
          {/* Lines, the word the posted answer uses for the same count
              ("Issued 2 lines") and the receive footer beside it. */}
          {t("receive.footerLines", { count })}
        </p>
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
      <Button className="w-full sm:w-auto" disabled={pending} onClick={onPost}>
        {label}
      </Button>
    </Card>
  );
}

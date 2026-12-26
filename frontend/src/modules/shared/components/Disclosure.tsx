import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

interface DisclosureProps {
  title: string;
  /** One line under the title that says what is inside. */
  hint?: string;
  /** Open on arrival, for a section that already holds something. */
  defaultOpen?: boolean;
  children: ReactNode;
  /** The body's own spacing, where the default does not fit. */
  bodyClassName?: string;
  "data-testid"?: string;
}

/**
 * A section that stays closed until it is wanted: settings written once,
 * records read now and then. A native `<details>`, so the keyboard and a
 * screen reader get it without a line of script, and its content stays
 * mounted while closed.
 */
export function Disclosure({
  title,
  hint,
  defaultOpen,
  children,
  bodyClassName,
  "data-testid": testId,
}: DisclosureProps) {
  return (
    <details
      className="group rounded-xl border border-border"
      open={defaultOpen || undefined}
      data-testid={testId}
    >
      <summary
        className="flex min-h-touch cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 [&::-webkit-details-marker]:hidden"
        data-testid={testId && `${testId}-toggle`}
      >
        <span className="flex flex-col gap-0.5">
          <span className="text-sm font-semibold text-on">{title}</span>
          {hint && <span className="text-xs text-on-secondary">{hint}</span>}
        </span>
        <ChevronDown
          size={18}
          aria-hidden="true"
          className="shrink-0 text-on-muted transition-transform group-open:rotate-180"
        />
      </summary>
      <div
        className={cn(
          "space-y-4 md:space-y-6 border-t border-border p-4",
          bodyClassName,
        )}
      >
        {children}
      </div>
    </details>
  );
}

import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";

interface CardLinkProps {
  to: string;
  children: ReactNode;
  /** The trailing arrow, for a link that leads out of the card. */
  arrow?: boolean;
  className?: string;
}

/**
 * A small text link in a card. `text-on-primary` as the brand text colour:
 * `primary-600` and the raw dark step fail contrast on the amber card, in dark
 * mode or under the blue palette (`statusTokenContrast.test.ts`).
 */
export function CardLink({
  to,
  children,
  arrow = false,
  className,
}: CardLinkProps) {
  return (
    <Link
      to={to}
      className={cn(
        // min-h-touch for a finger: a 16px-high text link is a miss.
        "inline-flex min-h-touch shrink-0 items-center gap-1 font-medium text-on-primary hover:underline md:min-h-0",
        className,
      )}
    >
      {children}
      {arrow && <ArrowRight size={14} aria-hidden="true" />}
    </Link>
  );
}

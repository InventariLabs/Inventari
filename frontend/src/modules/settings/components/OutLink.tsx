import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";

/** A link that leaves the application, in a tab of its own. */
export function OutLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 text-sm font-medium text-primary-700 hover:underline dark:text-primary-500"
    >
      {children}
      <ExternalLink size={14} aria-hidden="true" />
    </a>
  );
}

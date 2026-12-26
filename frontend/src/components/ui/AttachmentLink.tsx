import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Download } from "lucide-react";
import { cn } from "@/lib/utils";

/** The attachment types a browser opens in a tab; it saves the others. */
const SHOWN_IN_A_TAB = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "application/pdf",
  "text/plain",
]);

/** The same split for an address stored without its type. */
const SAVED_BY_EXTENSION = /\.(docx?|xlsx?|zip)([?#]|$)/i;

interface AttachmentLinkProps {
  /** An address the caller has already checked is safe to open. */
  href: string;
  name: string;
  /** Left out where only the address is stored: its extension decides. */
  contentType?: string;
  icon?: ReactNode;
  /** A long name runs onto more lines instead of being cut short. */
  wrap?: boolean;
  className?: string;
}

/**
 * An attached file's name as the link that opens it in a new tab. A file the
 * browser cannot show says "Download" after its name.
 */
export function AttachmentLink({
  href,
  name,
  contentType,
  icon,
  wrap = false,
  className,
}: AttachmentLinkProps) {
  const { t } = useTranslation("common");
  const downloads = contentType
    ? !SHOWN_IN_A_TAB.has(contentType)
    : SAVED_BY_EXTENSION.test(href);

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={name}
      className={cn(
        "inline-flex min-h-touch min-w-0 max-w-full items-center gap-2 text-sm font-medium text-on-primary hover:underline md:min-h-0",
        className,
      )}
    >
      {icon}
      <span className={wrap ? "min-w-0 break-words" : "truncate"}>{name}</span>
      {downloads && (
        <>
          {" "}
          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-normal text-on-muted print:hidden">
            <Download size={14} aria-hidden="true" />
            {t("actions.download")}
          </span>
        </>
      )}
    </a>
  );
}

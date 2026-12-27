import { PackageSearch } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

interface BrandLogoProps {
  /**
   * i18n key of the profile's subtitle; absent for a plain wordmark (auth pages,
   * unbranded profiles).
   */
  subtitleKey?: string | null;
  className?: string;
}

/**
 * The wordmark: icon, "Inventari" and an optional muted subtitle. The shell
 * resolves the profile.
 */
export function BrandLogo({ subtitleKey, className }: BrandLogoProps) {
  const { t } = useTranslation("common");
  return (
    <span
      className={cn(
        // `text-on-primary` is the brand text token for both themes; raw steps
        // fail contrast.
        "flex min-w-0 items-center gap-2 text-base font-semibold text-on-primary",
        className,
      )}
    >
      <PackageSearch size={20} strokeWidth={1.5} className="shrink-0" />
      <span className="flex items-baseline gap-1.5 min-w-0">
        <span className="shrink-0">Inventari</span>
        {/* The space keeps "Inventari" and the subtitle two words in the
            accessible name. */}
        {subtitleKey && " "}
        {subtitleKey && (
          <span className="text-xs font-medium text-on-muted truncate">
            {t(subtitleKey)}
          </span>
        )}
      </span>
    </span>
  );
}
